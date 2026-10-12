import { FONT_NAME } from './paths.mjs';
import { FORMATS, overlaysFor, captionStyleFor } from './templates.mjs';
import { plannedShots } from './shots.mjs';
import { FPS } from './voice.mjs';

// ASS 색은 &HAABBGGRR
const color = (hex, alpha = 0) => {
  const h = hex.replace('#', '');
  return `&H${alpha.toString(16).padStart(2, '0')}${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}`.toUpperCase();
};
const time = s => {
  const cs = Math.max(0, Math.round(s * 100));
  const h = Math.floor(cs / 360000), m = Math.floor(cs / 6000) % 60, sec = Math.floor(cs / 100) % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
};
export const escapeAss = text => String(text).replace(/\\/g, '＼').replace(/[{}]/g, m => (m === '{' ? '（' : '）')).replace(/\r?\n/g, '\\N');

export function buildAss(project, t) {
  const { width: W, height: H } = FORMATS[project.format];
  const short = project.format === 'short';
  const fg = t.palette?.fg || '#ffffff', accent = t.palette?.accent || '#ffd23f', bg = t.palette?.bg || '#111111';
  const unit = H / 1080 * (short ? 0.62 : 1); // 세로 영상은 폭 기준으로 줄인다
  const px = n => Math.round(n * unit);
  const capStyle = captionStyleFor(t, project.format);
  const style = (name, size, primary, outline, back, borderStyle, outlineW, align, marginV, bold = -1) =>
    `Style: ${name},${FONT_NAME},${size},${primary},${primary},${outline},${back},${bold},0,0,0,100,100,0,0,${borderStyle},${outlineW},0,${align},${px(60)},${px(60)},${marginV},1`;
  const styles = [
    capStyle === 'bold-center'
      ? style('Caption', px(short ? 124 : 92), color('#ffffff'), color('#000000'), color('#000000', 0x80), 1, px(7), 2, Math.round(H * 0.28))
      : style('Caption', px(52), color('#ffffff'), color('#000000', 0x40), color('#000000', 0x60), 3, px(10), 2, px(60)),
    style('Title', px(short ? 120 : 64), color(fg), color('#000000'), color('#000000', 0x80), 1, px(6), 8, Math.round(H * (short ? 0.12 : 0.07))),
    style('Label', px(short ? 60 : 40), color(bg), color(accent), color(accent), 3, px(14), 7, Math.round(H * (short ? 0.07 : 0.06))),
    style('Count', px(short ? 320 : 150), color(accent), color('#000000'), color('#000000', 0x80), 1, px(8), 9, Math.round(H * (short ? 0.18 : 0.06))),
    style('Card', px(short ? 150 : 96), color(fg), color('#000000', 0x60), color('#000000', 0x80), 1, px(4), 5, 0),
  ];
  const events = [];
  const add = (layer, start, end, styleName, text) =>
    events.push(`Dialogue: ${layer},${time(start)},${time(end)},${styleName},,0,0,0,,${text}`);
  let offset = 0;
  for (const scene of project.data.scenes) {
    const d = scene.voice?.durationSec || 0;
    const start = offset, end = offset + d;
    const overlays = overlaysFor(t, scene.role);
    const shots = scene.voice ? plannedShots(scene) : [];
    let shotStart = start, titled = false;
    for (const shot of shots.length ? shots : [{ frames: Math.round(d * FPS), kind: scene.visual?.kind }]) {
      const shotEnd = shotStart + shot.frames / FPS;
      if (shot.kind === 'motion') { /* 모션그래픽은 화면 글자를 스스로 그린다 */ } else if (shot.kind === 'text-card') {
        const text = shot.text || scene.overlayText;
        if (text) add(1, shotStart, shotEnd, 'Card', `{\\fad(150,0)}${escapeAss(text)}`);
      } else if (overlays.includes('title') && scene.overlayText) {
        add(1, shotStart, shotEnd, 'Title', `${titled ? '' : '{\\fad(150,0)}'}${escapeAss(scene.overlayText)}`);
        titled = true;
      }
      shotStart = shotEnd;
    }
    if (overlays.includes('label')) {
      const label = t.labels?.[scene.role] || scene.role.toUpperCase();
      add(2, start, end, 'Label', escapeAss(scene.count > 1 && /^[A-Z]$/.test(label) ? `${label}${scene.index}` : label));
    }
    if (overlays.includes('countdown')) add(2, start, end, 'Count', `{\\fad(120,0)}${scene.chapter ? scene.chapterCount - scene.chapter + 1 : scene.count - scene.index + 1}`);
    if (overlays.includes('number')) add(2, start, end, 'Count', `${scene.index}`);
    for (const cue of scene.voice?.cues || []) add(3, start + cue.start, start + cue.end, 'Caption', escapeAss(cue.text));
    offset = end;
  }
  return [
    '[Script Info]', 'ScriptType: v4.00+', `PlayResX: ${W}`, `PlayResY: ${H}`, 'WrapStyle: 0', 'ScaledBorderAndShadow: yes', '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    ...styles, '',
    '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events, '',
  ].join('\n');
}
