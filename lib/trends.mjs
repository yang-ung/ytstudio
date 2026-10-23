// 주제 찾기: 지금 뜨는 것(Google 트렌드, 선택적으로 YouTube 인기 동영상)을 모으고, 템플릿에 맞는 주제를 추천한다.
import { getLLM } from '../providers/llm.mjs';
import { loadTemplates } from './templates.mjs';

const TTL = 30 * 60_000;
const cache = new Map();
async function cached(key, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.value;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  return value;
}
export const clearTrendCache = () => cache.clear();

const decode = s => String(s ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim();
const tag = (xml, name) => decode(xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1]);

export function parseGoogleTrends(xml) {
  return [...String(xml).matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, item]) => ({
    title: tag(item, 'title'),
    traffic: tag(item, 'ht:approx_traffic'),
    publishedAt: tag(item, 'pubDate') ? new Date(tag(item, 'pubDate')).toISOString() : null,
    news: [...item.matchAll(/<ht:news_item>([\s\S]*?)<\/ht:news_item>/g)].map(([, n]) => ({
      title: tag(n, 'ht:news_item_title'), url: tag(n, 'ht:news_item_url'), source: tag(n, 'ht:news_item_source'),
    })).filter(n => n.title && /^https?:\/\//.test(n.url)).slice(0, 3),
  })).filter(x => x.title);
}

export async function googleTrends(geo = 'KR') {
  return cached(`google:${geo}`, async () => {
    const url = process.env.YTS_TRENDS_RSS_URL || `https://trends.google.com/trending/rss?geo=${encodeURIComponent(geo)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`Google 트렌드를 읽지 못했습니다(${res.status}).`);
    return parseGoogleTrends(await res.text());
  });
}

export const YT_CATEGORIES = { '': '전체', 1: '영화·애니', 10: '음악', 17: '스포츠', 20: '게임', 22: '인물·블로그', 23: '코미디', 24: '엔터테인먼트', 25: '뉴스·정치', 26: '노하우·스타일', 27: '교육', 28: '과학기술' };

const isoSec = d => { const m = String(d).match(/P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/); return m ? (+(m[1] || 0)) * 86400 + (+(m[2] || 0)) * 3600 + (+(m[3] || 0)) * 60 + (+(m[4] || 0)) : 0; };

/** YouTube 인기 동영상. YTS_YOUTUBE_API_KEY가 있을 때만 쓴다. */
export async function youtubePopular({ region = 'KR', categoryId = '' } = {}) {
  const key = process.env.YTS_YOUTUBE_API_KEY;
  if (!key) return { enabled: false, items: [] };
  return cached(`yt:${region}:${categoryId}`, async () => {
    const q = new URLSearchParams({ part: 'snippet,statistics,contentDetails', chart: 'mostPopular', regionCode: region, maxResults: '30', key });
    if (categoryId) q.set('videoCategoryId', String(categoryId));
    const res = await fetch(`${process.env.YTS_YOUTUBE_API_BASE || 'https://www.googleapis.com/youtube/v3'}/videos?${q}`, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`YouTube 인기 동영상을 읽지 못했습니다(${res.status}).`);
    const data = await res.json();
    return {
      enabled: true,
      items: (data.items || []).map(v => ({
        id: v.id, title: v.snippet?.title || '', channel: v.snippet?.channelTitle || '', publishedAt: v.snippet?.publishedAt || null,
        views: Number(v.statistics?.viewCount || 0), durationSec: isoSec(v.contentDetails?.duration),
        thumbnail: v.snippet?.thumbnails?.medium?.url || '', url: `https://www.youtube.com/watch?v=${v.id}`,
        tags: (v.snippet?.tags || []).slice(0, 8), categoryId: v.snippet?.categoryId || '',
      })),
    };
  });
}

const arr = v => (Array.isArray(v) ? v : []);
const str = (v, n) => String(v ?? '').trim().slice(0, n);

/** 고른 트렌드(없으면 전체 상위)에서 얼굴 없는 채널이 만들 만한 주제를 추천한다. */
export async function suggestTopics({ templateId = '', format = 'short', focus = '', trends = [], videos = [] }) {
  const templates = [...loadTemplates().values()];
  const allowed = templateId ? templates.filter(t => t.id === templateId) : templates;
  if (!allowed.length) throw new Error('없는 템플릿입니다.');
  // 정보형 템플릿(혜택·지원금 등)은 트렌드 대신 웹 검색으로 오늘 기준 실제 항목을 찾는다
  if (allowed.length === 1 && allowed[0].topicSearch) return searchTopics(allowed[0], format, focus);
  const raw = await getLLM().generateJSON({
    task: 'topics', context: { trends, videos, templates: allowed.map(t => t.id), format },
    instructions: [
      '너는 한국어 유튜브 채널의 기획자다. 지금 뜨는 관심사를 바탕으로, 얼굴 없이(나레이션 + 화면) 만들 수 있는 영상 주제를 추천한다.',
      '원칙: 트렌드 단어를 그대로 쓰지 말고 시청자가 궁금해할 질문으로 바꾼다. 사고·참사·특정 개인의 사생활·확인 안 된 의혹·의료 효능 단정은 피한다.',
      '자료가 필요한 시사 주제는 news-brief 템플릿으로, 그 외에는 장르에 맞는 템플릿을 고른다.',
      `템플릿: ${allowed.map(t => `${t.id}(${t.name}: ${t.description})`).join(' / ')}`,
      '쇼츠는 이야기 적합도가 높은 주제를 우선한다: 사람이 등장하고, 실제로 벌어진 사건이며, 무언가가 걸려 있고(생사·돈·명예), 결말이나 반전이 확인됐고, 화면으로 보여 줄 행동이 있는 것. 교과서식 설명(지형·현상 자체)이나 결말이 없는 미스터리는 낮게 매긴다.',
      '출력: {"topics":[{"topic":"영상 주제(30자 이내)","templateId":"템플릿 id","hook":"영상 첫 문장","whyNow":"지금 만들 이유","basedOn":"근거가 된 트렌드나 영상 제목","notes":"작가에게 줄 요청 사항","storyFit":1~10,"storyWhy":"사람·사건·판돈·결말을 한 줄로"}]} 8개.',
    ].join('\n'),
    prompt: [
      `형식: ${format === 'long' ? '롱폼(약 10분)' : '숏폼(1분 이내)'}`,
      focus ? `관심 분야/채널 방향: ${focus}` : '',
      trends.length ? `검색 트렌드:\n${trends.map(t => `- ${t.title}${t.traffic ? ` (${t.traffic})` : ''}${t.news?.length ? ` · 기사: ${t.news.map(n => n.title).join(' / ')}` : ''}`).join('\n')}` : '',
      videos.length ? `인기 동영상:\n${videos.map(v => `- ${v.title} (${v.channel}, 조회 ${v.views})`).join('\n')}` : '',
    ].filter(Boolean).join('\n\n'),
  });
  const ids = new Set(allowed.map(t => t.id));
  return arr(raw.topics).map(x => ({
    topic: str(x.topic, 60), templateId: ids.has(x.templateId) ? x.templateId : allowed[0].id, format,
    hook: str(x.hook, 200), whyNow: str(x.whyNow, 200), basedOn: str(x.basedOn, 120), notes: str(x.notes, 300),
    storyFit: Math.max(1, Math.min(10, Math.round(Number(x.storyFit)) || 5)), storyWhy: str(x.storyWhy, 200),
  })).filter(x => x.topic).sort((a, b) => b.storyFit - a.storyFit).slice(0, 8);
}

/** 웹 검색으로 지금 유효한 주제(예: 신청 가능한 지원금)를 찾는다. 공식 출처 주소와 마감일을 함께 돌려준다. */
async function searchTopics(t, format, focus) {
  const today = new Date().toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'long', day: 'numeric' });
  const raw = await getLLM().generateJSON({
    task: 'topicSearch', context: { templateId: t.id },
    tools: [{ type: 'web_search' }],
    instructions: [
      `오늘은 ${today}이다. ${t.topicSearch}`,
      '각 항목은 공식 누리집 주소로 확인한다. 이미 끝났거나 확인이 안 되는 것은 뺀다.',
      '출력: {"topics":[{"topic":"영상 주제(30자 이내, 예: 청년 월세 지원 20만 원, 11월 15일 마감)","hook":"영상 첫 문장","whyNow":"지금 만들 이유(마감·새로 시작 등)","deadline":"마감일 또는 상시","officialUrl":"https://공식 주소","notes":"대상·금액 한 줄"}]} 8개, 마감이 가까운 순.',
    ].join('\n'),
    prompt: `형식: ${format === 'long' ? '롱폼' : '숏폼'}${focus ? `\n관심 분야: ${focus}` : ''}`,
  });
  // 검색 도구가 붙이는 출처 표시("([사이트](주소?utm_source=…))")는 화면에 어지럽다: 지우고 공식 주소는 따로 남긴다
  const clean = v => str(v, 400).replace(/\s*\(\[[^\]]*\]\([^)]*\)\)/g, '').replace(/[?&]utm_source=[^&\s)]*/g, '').trim();
  return arr(raw.topics).map(x => ({
    topic: clean(x.topic).slice(0, 60), templateId: t.id, format, hook: clean(x.hook).slice(0, 200), whyNow: clean(x.whyNow).slice(0, 200),
    basedOn: str(x.officialUrl, 300).replace(/[?&]utm_source=[^&]*/, ''), notes: [clean(x.notes).slice(0, 200), x.deadline && `마감: ${str(x.deadline, 40)}`, x.officialUrl && `공식 안내: ${str(x.officialUrl, 300)}`].filter(Boolean).join(' · '),
  })).filter(x => x.topic).slice(0, 8);
}
