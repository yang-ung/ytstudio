// 유튜브 업로드: 본인 Google Cloud OAuth 클라이언트로 채널을 연결하고(YouTube Data API v3),
// 완성된 영상을 이어 올리기(resumable) 방식으로 올린다. 토큰은 서버의 data/youtube.json(본인만 읽기)에만 둔다.
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, rmSync, statSync, writeFileSync, createReadStream } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { dataDir } from './paths.mjs';
import { getSettings } from './settings.mjs';

const AUTH_BASE = () => process.env.YTS_GOOGLE_AUTH_BASE || 'https://accounts.google.com';
const TOKEN_BASE = () => process.env.YTS_GOOGLE_TOKEN_BASE || 'https://oauth2.googleapis.com';
const API_BASE = () => process.env.YTS_YOUTUBE_BASE || 'https://www.googleapis.com';
// 업로드 + 채널 확인 + (다음 단계) 시청 유지율 분석
export const SCOPES = ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly', 'https://www.googleapis.com/auth/yt-analytics.readonly'];
export const PRIVACY = ['private', 'unlisted', 'public'];

const tokenFile = () => join(dataDir(), 'youtube.json');
function readTokens() {
  try { return existsSync(tokenFile()) ? JSON.parse(readFileSync(tokenFile(), 'utf8')) : null; } catch { return null; }
}
function writeTokens(t) {
  writeFileSync(tokenFile(), JSON.stringify(t, null, 2));
  chmodSync(tokenFile(), 0o600);
}

function client() {
  const s = getSettings();
  if (!s.youtubeClientId || !s.youtubeClientSecret) throw new Error('설정에서 Google OAuth 클라이언트 ID와 보안 비밀을 먼저 저장하세요.');
  return { id: s.youtubeClientId, secret: s.youtubeClientSecret };
}

export function youtubeStatus() {
  const s = getSettings(), t = readTokens();
  return { configured: Boolean(s.youtubeClientId && s.youtubeClientSecret), connected: Boolean(t?.refresh_token), channel: t?.channel || null, connectedAt: t?.connectedAt || null };
}

// 로그인 요청마다 한 번 쓰는 state(가로채기 방지), 10분 유효
const pending = new Map();
export function authUrl(redirectUri) {
  const { id } = client();
  const state = randomBytes(18).toString('base64url');
  for (const [k, v] of pending) if (v.exp < Date.now()) pending.delete(k);
  pending.set(state, { redirectUri, exp: Date.now() + 10 * 60_000 });
  const q = new URLSearchParams({ client_id: id, redirect_uri: redirectUri, response_type: 'code', scope: SCOPES.join(' '), access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state });
  return `${AUTH_BASE()}/o/oauth2/v2/auth?${q}`;
}

async function tokenRequest(params) {
  const r = await fetch(`${TOKEN_BASE()}/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Google 토큰 오류: ${j.error_description || j.error || r.status}`);
  return j;
}

export async function finishAuth(code, state) {
  const p = pending.get(state);
  pending.delete(state);
  if (!p || p.exp < Date.now()) throw new Error('연결 요청이 만료됐거나 올바르지 않습니다. 설정에서 다시 연결하세요.');
  const { id, secret } = client();
  const j = await tokenRequest({ code, client_id: id, client_secret: secret, redirect_uri: p.redirectUri, grant_type: 'authorization_code' });
  const old = readTokens();
  const t = { refresh_token: j.refresh_token || old?.refresh_token, access_token: j.access_token, expires_at: Date.now() + (j.expires_in || 3600) * 1000, scope: j.scope, connectedAt: new Date().toISOString() };
  if (!t.refresh_token) throw new Error('Google이 갱신 토큰을 주지 않았습니다. 다시 연결하세요.');
  writeTokens(t);
  try { t.channel = await myChannel(); writeTokens(t); } catch (e) { t.channelError = e.message; writeTokens(t); }
  return youtubeStatus();
}

async function accessToken() {
  const t = readTokens();
  if (!t?.refresh_token) throw new Error('유튜브 채널이 연결되지 않았습니다. 설정에서 연결하세요.');
  if (t.access_token && t.expires_at > Date.now() + 60_000) return t.access_token;
  const { id, secret } = client();
  let j;
  try { j = await tokenRequest({ refresh_token: t.refresh_token, client_id: id, client_secret: secret, grant_type: 'refresh_token' }); }
  catch (e) { throw new Error(`${e.message} — 연결이 만료됐을 수 있습니다(테스트 모드 앱은 7일). 설정에서 다시 연결하세요.`); }
  writeTokens({ ...t, access_token: j.access_token, expires_at: Date.now() + (j.expires_in || 3600) * 1000 });
  return j.access_token;
}

async function apiJson(path, init = {}) {
  const r = await fetch(`${API_BASE()}${path}`, { ...init, headers: { Authorization: `Bearer ${await accessToken()}`, ...(init.headers || {}) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`YouTube API 오류(${r.status}): ${j.error?.message || '알 수 없음'}`);
  return j;
}

export async function myChannel() {
  const j = await apiJson('/youtube/v3/channels?part=snippet&mine=true');
  const c = j.items?.[0];
  if (!c) throw new Error('이 Google 계정에 유튜브 채널이 없습니다.');
  return { id: c.id, title: c.snippet?.title || '' };
}

export async function disconnect() {
  const t = readTokens();
  if (t?.refresh_token) await fetch(`${TOKEN_BASE()}/revoke?token=${encodeURIComponent(t.refresh_token)}`, { method: 'POST' }).catch(() => {});
  rmSync(tokenFile(), { force: true });
  return youtubeStatus();
}

/** 유튜브 규칙에 맞게 메타데이터를 다듬는다: 제목 100자, 설명 5000바이트, 꺾쇠 금지, 태그 합계 500자. */
export function cleanMeta({ title, description, tags, privacy }) {
  const noAngle = s => String(s || '').replace(/[<>]/g, '');
  let desc = noAngle(description);
  while (Buffer.byteLength(desc) > 5000) desc = desc.slice(0, -50);
  const outTags = [];
  let total = 0;
  for (const tag of (Array.isArray(tags) ? tags : []).map(x => noAngle(x).replace(/,/g, ' ').trim()).filter(Boolean)) {
    const cost = tag.length + (tag.includes(' ') ? 2 : 0) + 1;
    if (total + cost > 500) break;
    outTags.push(tag.slice(0, 100)); total += cost;
  }
  return { title: noAngle(title).trim().slice(0, 100) || '제목 없음', description: desc, tags: outTags, privacy: PRIVACY.includes(privacy) ? privacy : 'private' };
}

/**
 * 이어 올리기: 메타데이터로 세션을 연 뒤 파일을 한 번에 보낸다.
 * containsSyntheticMedia: AI로 만든 사실적인 장면이 들어 있으므로 유튜브의 "변경·합성 콘텐츠" 표시를 켠다.
 * @returns {{videoId:string, url:string, privacy:string}}
 */
export async function uploadVideo({ path, title, description, tags, privacy, categoryId = '27', thumbnailPath = null, madeForKids = false, onProgress = () => {} }) {
  const meta = cleanMeta({ title, description, tags, privacy });
  const size = statSync(path).size;
  const token = await accessToken();
  const body = {
    snippet: { title: meta.title, description: meta.description, tags: meta.tags, categoryId, defaultLanguage: 'ko', defaultAudioLanguage: 'ko' },
    status: { privacyStatus: meta.privacy, selfDeclaredMadeForKids: Boolean(madeForKids), containsSyntheticMedia: true, embeddable: true },
  };
  const init = await fetch(`${API_BASE()}/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': 'video/mp4', 'X-Upload-Content-Length': String(size) },
    body: JSON.stringify(body),
  });
  if (!init.ok) { const j = await init.json().catch(() => ({})); throw new Error(`업로드 시작 실패(${init.status}): ${j.error?.message || ''}`); }
  const location = init.headers.get('location');
  if (!location) throw new Error('업로드 주소를 받지 못했습니다.');
  onProgress(0);
  let sent = 0;
  const stream = createReadStream(path);
  stream.on('data', c => { sent += c.length; onProgress(Math.round(sent / size * 100)); });
  const put = await fetch(location, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'video/mp4', 'Content-Length': String(size) }, body: Readable.toWeb(stream), duplex: 'half' });
  const j = await put.json().catch(() => ({}));
  if (!put.ok || !j.id) throw new Error(`업로드 실패(${put.status}): ${j.error?.message || ''}`);
  const out = { videoId: j.id, url: `https://youtu.be/${j.id}`, privacy: j.status?.privacyStatus || meta.privacy, title: meta.title };
  // 맞춤 썸네일은 인증된 채널만 가능하다. 실패해도 업로드는 성공으로 둔다.
  if (thumbnailPath && existsSync(thumbnailPath)) {
    try {
      const r = await fetch(`${API_BASE()}/upload/youtube/v3/thumbnails/set?videoId=${j.id}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': thumbnailPath.endsWith('.png') ? 'image/png' : 'image/jpeg' }, body: readFileSync(thumbnailPath) });
      if (!r.ok) { const e = await r.json().catch(() => ({})); out.thumbnailError = e.error?.message || String(r.status); }
    } catch (e) { out.thumbnailError = e.message; }
  }
  return out;
}
