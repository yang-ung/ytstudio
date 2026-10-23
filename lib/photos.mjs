// 사진 샷의 이미지를 채운다: 직접 올린 그림 → AI 이미지(ChatGPT 로그인) → 위키미디어 공용 → 단색 배경 순서.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { FORMATS } from './templates.mjs';
import { searchCommons, downloadTo } from './commons.mjs';
import { imageProvider, textCard } from '../providers/image.mjs';
import { getLLM } from '../providers/llm.mjs';
import { run } from './proc.mjs';
import { FFMPEG } from './paths.mjs';

/** 사진 평균 밝기(0~255). 너무 어두운 사진은 렌더할 때 밝게 보정한다. */
export async function lumaOf(file) {
  try {
    const out = await run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-i', file, '-vf', 'scale=64:-1,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-', '-f', 'null', '-']);
    const v = Number(out.match(/YAVG=([\d.]+)/)?.[1]);
    return Number.isFinite(v) ? Math.round(v) : null;
  } catch { return null; }
}

export const photoSources = () => (process.env.YTS_PHOTO_SOURCE || 'ai,commons').split(',').map(s => s.trim()).filter(Boolean);

/** 후보 사진 중 장면에 맞는 것을 고른다(제목·설명만 보고). 맞는 게 없으면 -1. */
async function pickCandidate(shot, scene, candidates) {
  if (candidates.length === 1) return 0;
  const raw = await getLLM().generateJSON({
    task: 'pickImage', context: { candidates },
    instructions: '너는 영상 편집자다. 장면에 쓸 사진을 후보 목록(파일 제목과 설명)에서 고른다. 장면과 관계없는 사진(다른 사물, 인물 초상, 문서 스캔, 지도)은 고르지 않는다. 출력: {"index": 번호 또는 -1}',
    prompt: `나레이션: ${scene.narration}\n원하는 화면: ${shot.image.prompt || shot.image.query}\n후보:\n${candidates.map((c, i) => `${i}. ${c.title} — ${c.description}`).join('\n')}`,
  });
  const i = Number(raw?.index);
  return Number.isInteger(i) && i >= -1 && i < candidates.length ? i : 0;
}

/**
 * @returns {{path, source, credit?}} credit은 위키미디어일 때 {title, artist, license, page}
 */
/** 이야기 설계도에서 그림 일관성 정보를 뽑는다: 배경 묘사는 모든 샷에, 인물 묘사와 기준 그림은 주인공이 나오는 샷에. */
export function lookFor(project, shot, t = null) {
  // 여러 캐릭터가 고정된 템플릿(연속극): 이 샷에 나오는 캐릭터의 묘사와 기준 그림만 붙인다
  if (Array.isArray(t?.cast)) {
    const want = shot.image?.cast;
    const chars = want === true ? t.cast : Array.isArray(want) ? t.cast.filter(c => want.includes(c.name)) : [];
    return {
      text: [...chars.map(c => `${c.name}(${c.role}): ${c.look}`), chars.length && `등장 캐릭터는 이 ${chars.length}명뿐(다른 동물·사람을 추가하지 않는다). 얼굴은 화면 위에서 30~60% 높이에 둔다(맨 위는 제목 띠가 가린다).`].filter(Boolean).join('\n'),
      refs: chars.map(c => project.data.castRefs?.[c.name]).filter(Boolean),
    };
  }
  // 조사로 만든 이야기 설계도가 없으면 템플릿의 고정 캐릭터(키즈 등)를 쓴다
  const st = project.data?.research?.story || (t?.cast ? { protagonist: { role: t.cast.role, look: t.cast.look }, setting: {} } : null);
  if (!st) return null;
  const cast = shot.image?.cast && st.protagonist.look;
  return {
    text: [st.setting.look && `배경 고증: ${st.setting.place}, ${st.setting.era} — ${st.setting.look}`, cast && `주인공(${st.protagonist.role}): ${st.protagonist.look}`, cast && '구도: 인물의 얼굴 전체가 보이게(머리가 잘리지 않게), 얼굴은 화면 위에서 30~45% 높이에 둔다(맨 위는 제목 띠가 가린다).'].filter(Boolean).join('\n'),
    refs: cast && project.data.castRef ? [project.data.castRef] : [],
  };
}

export async function resolvePhoto(shot, scene, t, format, dir, used = new Set(), look = null) {
  const photo = await findPhoto(shot, scene, t, format, dir, used, look);
  photo.luma = await lumaOf(photo.path);
  const { imageSize } = await import('./locate.mjs');
  Object.assign(photo, await imageSize(photo.path) || {});
  return photo;
}

async function findPhoto(shot, scene, t, format, dir, used, look) {
  const { width, height } = FORMATS[format];
  const warnings = [];
  if (scene.visual?.kind === 'upload' && scene.visual.assetPath && existsSync(scene.visual.assetPath)) return { path: scene.visual.assetPath, source: 'upload', warnings };
  // 공식 기관 페이지 주소가 있으면 실제 화면을 찍어 쓴다(혜택·지원금의 신청처 등). 막히면 그림으로 대신한다.
  if (shot.image?.url) {
    const { allowedScreenUrl, captureScreen } = await import('./screens.mjs');
    if (allowedScreenUrl(shot.image.url)) {
      try { return { path: await captureScreen(shot.image.url, dir, shot.id), source: 'screen', credit: { page: shot.image.url }, warnings }; }
      catch (e) { warnings.push(`공식 화면 캡처 실패: ${e.message}`); }
    } else warnings.push(`공식 기관 주소가 아니라 화면을 찍지 않았습니다: ${shot.image.url}`);
  }
  for (const source of photoSources()) {
    if (source === 'ai') {
      const generate = imageProvider();
      if (!generate || !shot.image.prompt) continue;
      const out = join(dir, `${shot.id}-ai-${Date.now()}.png`);
      try {
        await generate(out, { prompt: [shot.image.prompt, look?.text].filter(Boolean).join('\n'), style: t.visual?.default?.style || '다큐멘터리 사진, 자연광, 글자 없음', width, height, refs: look?.refs || [] });
        return { path: out, source: 'ai', warnings, ...(look?.refs?.length ? { cast: true } : {}) };
      } catch (e) { warnings.push(`AI 이미지 실패: ${e.message}`); }
    }
    if (source === 'commons' && shot.image.query) {
      try {
        const found = await searchCommons(shot.image.query);
        // 같은 영상에서 안 쓴 사진을 먼저, 다 썼으면 이미 쓴 사진이라도 단색 배경보다는 낫다
        const fresh = found.filter(c => !used.has(c.page));
        const candidates = (fresh.length ? fresh : found).slice(0, 8);
        if (!candidates.length) { warnings.push(`'${shot.image.query}' 사진을 찾지 못했습니다.`); continue; }
        if (!fresh.length) warnings.push(`'${shot.image.query}' 새 사진이 없어 앞에서 쓴 사진을 다시 씁니다.`);
        const i = await pickCandidate(shot, scene, candidates);
        if (i < 0) { warnings.push(`'${shot.image.query}' 검색 결과가 장면과 맞지 않습니다.`); continue; }
        const c = candidates[i];
        const out = join(dir, `${shot.id}-commons-${Date.now()}.jpg`);
        await downloadTo(c.url, out);
        used.add(c.page);
        return { path: out, source: 'commons', credit: { title: c.title, artist: c.artist, license: c.license, page: c.page }, warnings };
      } catch (e) { warnings.push(`사진 검색 실패: ${e.message}`); }
    }
  }
  const out = join(dir, `${shot.id}-plain-${Date.now()}.png`);
  await textCard(out, { width, height, palette: t.palette });
  warnings.push('사진을 구하지 못해 단색 배경을 씁니다.');
  return { path: out, source: 'plain', warnings };
}
