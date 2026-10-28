import { musicCredit } from './render.mjs';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FONT_FILE } from './paths.mjs';
import { ffmpeg } from './proc.mjs';
import { getLLM } from '../providers/llm.mjs';

const stamp = sec => {
  const s = Math.floor(sec), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, r = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
};

/** 유튜브 챕터: 0:00에서 시작, 3개 이상, 각 10초 이상일 때만 만든다. */
export function chapterList(scenes) {
  const marks = [{ sec: 0, title: '시작' }];
  let t = 0;
  scenes.forEach((s, i) => {
    if (s.chapter && (i === 0 || scenes[i - 1].chapter !== s.chapter)) marks.push({ sec: t, title: s.beat?.chapterTitle || `${s.chapter}장` });
    t += s.voice?.durationSec || 0;
  });
  if (marks[1]?.sec === 0) marks.shift();
  const ok = marks.length >= 3 && marks.every((m, i) => i === marks.length - 1 ? t - m.sec >= 10 : marks[i + 1].sec - m.sec >= 10);
  return ok ? marks.map(m => `${stamp(m.sec)} ${m.title}`) : [];
}

/** 위키미디어 사진을 썼으면 출처를 설명란에 남긴다(CC BY 계열은 표기 의무). */
export function creditLines(scenes) {
  const seen = new Map();
  for (const s of scenes) for (const sh of s.shots || []) { const c = sh.photo?.credit; if (c?.page && !seen.has(c.page)) seen.set(c.page, c); }
  if (!seen.size) return '';
  return ['이미지 출처(위키미디어 공용):', ...[...seen.values()].map(c => `- ${c.title}${c.artist ? ` — ${c.artist}` : ''} (${c.license}) ${c.page}`)].join('\n');
}

export function sourceLines(research) {
  const urls = [...new Map((research?.facts || []).filter(f => f.url).map(f => [f.url, f])).values()].slice(0, 6);
  return urls.length ? ['참고 자료:', ...urls.map(f => `- ${f.source || '출처'} ${f.url}`)].join('\n') : '';
}

export async function generatePackage(project, t) {
  const count = t.package?.titleCount || 5;
  const script = project.data.scenes.map(s => s.narration).join('\n');
  const raw = await getLLM().generateJSON({
    task: 'package',
    context: { title: project.data.title || project.topic, count },
    instructions: [
      '너는 유튜브 패키징 담당이다. 클릭을 부르되 낚시성 과장이나 거짓 약속은 쓰지 않는다.',
      `출력: {"titles": [${count}개, 각 40자 이내], "description": string(3~5줄, 해시태그 3개 포함), "tags": [string 10개 이내], "thumbnailText": string(${t.package?.thumbnailText || '8자 이내'})}`,
    ].join('\n'),
    prompt: `형식: ${project.format === 'short' ? '숏폼' : '롱폼'}\n장르: ${t.name}\n주제: ${project.topic}\n요청 사항: ${(project.notes || '').slice(0, 4000)}\n검증된 제공 자료(조건·한계를 설명에 보존):\n${(project.source || '').slice(0, 12000)}\n대본:\n${script.slice(0, 8000)}`,
  });
  const chapters = project.format === 'long' ? chapterList(project.data.scenes) : [];
  const description = String(raw.description || '');
  return {
    titles: (Array.isArray(raw.titles) ? raw.titles : []).map(String).slice(0, count),
    description: [description, chapters.join('\n'), sourceLines(project.data.research), creditLines(project.data.scenes), musicCredit(project.data.render?.musicFile) && `음악: ${musicCredit(project.data.render?.musicFile)}`].filter(Boolean).join('\n\n'),
    chapters,
    tags: (Array.isArray(raw.tags) ? raw.tags : []).map(String).slice(0, 15),
    thumbnailText: String(raw.thumbnailText || '').slice(0, 16),
  };
}

/** 첫 장면 그림 위에 큰 글자를 얹은 1280x720 썸네일. */
export async function makeThumbnail(project, t, dir, text) {
  // 실제 사진을 먼저, 없으면 단색 배경이라도 쓴다
  const shotPhotos = project.data.scenes.flatMap(s => (s.shots || []).map(sh => sh.photo)).filter(p => p?.path && existsSync(p.path));
  const photos = [...shotPhotos.filter(p => p.source !== 'plain'), ...shotPhotos.filter(p => p.source === 'plain')].map(p => ({ kind: p.source === 'plain' ? 'text-card' : 'ai-image', assetPath: p.path }));
  const visuals = [...photos, ...project.data.scenes.flatMap(s => [s.visual, ...(s.shots || []).map(sh => sh.visual)]).filter(v => v?.assetPath)];
  const pick = visuals.find(v => v.kind === 'ai-image' || v.kind === 'upload') || visuals.find(v => v.kind === 'motion' && v.posterPath) || visuals[0];
  const image = pick?.kind === 'motion' ? pick.posterPath : pick?.assetPath;
  if (!image) throw new Error('썸네일에 쓸 장면 그림이 없습니다.');
  const textFile = join(dir, 'thumb.txt');
  writeFileSync(textFile, text || project.data.title || project.topic);
  const accent = (t.palette?.accent || '#ffd23f').replace('#', '0x');
  const out = join(dir, 'thumbnail.jpg');
  await ffmpeg(['-i', image, '-frames:v', '1', '-vf',
    `scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,eq=brightness=-0.08,` +
    `drawtext=fontfile=${FONT_FILE}:textfile=${textFile}:expansion=none:fontsize=128:fontcolor=${accent}:borderw=10:bordercolor=black:x=60:y=h-th-70`,
    '-q:v', '3', out]);
  return out;
}
