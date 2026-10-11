import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import ffmpegPath from 'ffmpeg-static';

export const ROOT = resolve(import.meta.dirname, '..');
export const FFMPEG = process.env.YTS_FFMPEG || ffmpegPath;
export const FONTS_DIR = process.env.YTS_FONTS_DIR || '/System/Library/Fonts';
export const FONT_FILE = process.env.YTS_FONT_FILE || '/System/Library/Fonts/AppleSDGothicNeo.ttc';
export const FONT_NAME = process.env.YTS_FONT_NAME || 'Apple SD Gothic Neo';

export function dataDir() {
  return resolve(process.env.YTS_DATA_DIR || join(ROOT, 'data'));
}

export function projectDir(id, ...parts) {
  const dir = join(dataDir(), 'projects', String(id), ...parts);
  mkdirSync(dir, { recursive: true });
  return dir;
}
