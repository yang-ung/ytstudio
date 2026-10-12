// 1인용 비밀번호 로그인. 비밀번호는 scrypt 해시로만 저장하고, 세션은 서명한 쿠키로 확인한다.
import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { dataDir } from './paths.mjs';

export const COOKIE = 'yts_session';
const SESSION_DAYS = 30;

export const authFile = () => process.env.YTS_AUTH_FILE || join(dataDir(), 'auth.json');
export const authEnabled = () => existsSync(authFile());

function readAuth() {
  return JSON.parse(readFileSync(authFile(), 'utf8'));
}

export function setPassword(password) {
  if (String(password).length < 10) throw new Error('비밀번호는 10자 이상이어야 합니다.');
  const salt = randomBytes(16).toString('base64url');
  const hash = scryptSync(password, salt, 32).toString('base64url');
  const secret = randomBytes(32).toString('base64url'); // 바꾸면 기존 로그인이 모두 풀린다
  mkdirSync(dirname(authFile()), { recursive: true });
  writeFileSync(authFile(), JSON.stringify({ salt, hash, secret, updatedAt: new Date().toISOString() }, null, 2)); // 개인 링크도 함께 무효
  chmodSync(authFile(), 0o600);
}

const sha = v => createHash('sha256').update(String(v)).digest();

/** 비밀번호 없이 들어가는 개인 링크용 토큰. 새로 만들면 이전 링크는 바로 무효가 된다. 해시만 저장한다. */
export function createInviteToken() {
  const token = randomBytes(32).toString('base64url');
  const data = readAuth();
  data.inviteHash = sha(token).toString('base64url');
  data.inviteCreatedAt = new Date().toISOString();
  writeFileSync(authFile(), JSON.stringify(data, null, 2));
  chmodSync(authFile(), 0o600);
  return token;
}

export function checkInvite(token) {
  const { inviteHash } = readAuth();
  if (!inviteHash || !/^[A-Za-z0-9_-]{43}$/.test(String(token))) return false;
  const want = Buffer.from(inviteHash, 'base64url');
  const got = sha(token);
  return got.length === want.length && timingSafeEqual(got, want);
}

export function checkPassword(password) {
  const { salt, hash } = readAuth();
  const got = scryptSync(String(password), salt, 32);
  const want = Buffer.from(hash, 'base64url');
  return got.length === want.length && timingSafeEqual(got, want);
}

const sign = (value, secret) => createHmac('sha256', secret).update(value).digest('base64url');

export function issueSession(now = Date.now()) {
  const expires = now + SESSION_DAYS * 86400_000;
  const nonce = randomBytes(9).toString('base64url');
  const value = `${expires}.${nonce}`;
  return { token: `${value}.${sign(value, readAuth().secret)}`, maxAge: SESSION_DAYS * 86400 };
}

export function validSession(token, now = Date.now()) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return false;
  const [expires, nonce, mac] = parts;
  if (!(Number(expires) > now)) return false;
  const want = Buffer.from(sign(`${expires}.${nonce}`, readAuth().secret));
  const got = Buffer.from(mac);
  return got.length === want.length && timingSafeEqual(got, want);
}

export function cookieValue(req, name = COOKIE) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}

/** 로그인 시도 제한: 같은 IP에서 15분에 10번. */
const attempts = new Map();
export function allowLoginAttempt(ip, now = Date.now()) {
  const list = (attempts.get(ip) || []).filter(t => now - t < 15 * 60_000);
  if (list.length >= 10) { attempts.set(ip, list); return false; }
  list.push(now);
  attempts.set(ip, list);
  return true;
}
export const clearLoginAttempts = ip => attempts.delete(ip);
