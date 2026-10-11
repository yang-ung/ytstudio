import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FONT_FILE } from './paths.mjs';
import { ffmpeg } from './proc.mjs';
import { getLLM } from '../providers/llm.mjs';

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
    prompt: `형식: ${project.format === 'short' ? '숏폼' : '롱폼'}\n장르: ${t.name}\n주제: ${project.topic}\n대본:\n${script.slice(0, 8000)}`,
  });
  return {
    titles: (Array.isArray(raw.titles) ? raw.titles : []).map(String).slice(0, count),
    description: String(raw.description || ''),
    tags: (Array.isArray(raw.tags) ? raw.tags : []).map(String).slice(0, 15),
    thumbnailText: String(raw.thumbnailText || '').slice(0, 16),
  };
}

/** 첫 장면 그림 위에 큰 글자를 얹은 1280x720 썸네일. */
export async function makeThumbnail(project, t, dir, text) {
  const image = project.data.scenes.find(s => s.visual?.assetPath)?.visual.assetPath;
  if (!image) throw new Error('썸네일에 쓸 장면 그림이 없습니다.');
  const textFile = join(dir, 'thumb.txt');
  writeFileSync(textFile, text || project.data.title || project.topic);
  const accent = (t.palette?.accent || '#ffd23f').replace('#', '0x');
  const out = join(dir, 'thumbnail.jpg');
  await ffmpeg(['-i', image, '-frames:v', '1', '-vf',
    `scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,eq=brightness=-0.08,` +
    `drawtext=fontfile=${FONT_FILE}:textfile=${textFile}:fontsize=128:fontcolor=${accent}:borderw=10:bordercolor=black:x=60:y=h-th-70`,
    '-q:v', '3', out]);
  return out;
}
