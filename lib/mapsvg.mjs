// 지도 블록: Natural Earth 국경 데이터(world-atlas)로 위도·경도 주변 지도를 SVG로 그린다.
// 화면의 핀 위치를 확대 중심으로 삼아, 넓은 지도에서 그 나라로 다가가는 연출을 만든다.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { geoMercator, geoPath, geoContains, geoBounds, geoGraticule10 } from 'd3-geo';
import { feature, mesh } from 'topojson-client';

const require = createRequire(import.meta.url);
let world = null;
function loadWorld() {
  if (world) return world;
  const topo = JSON.parse(readFileSync(require.resolve('world-atlas/countries-50m.json'), 'utf8'));
  world = { countries: feature(topo, topo.objects.countries).features, borders: mesh(topo, topo.objects.countries, (a, b) => a !== b), topo };
  return world;
}

const escXml = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** 기준 지명(주변 나라·섬·도시): 작은 점과 이름. 핀과 너무 가깝거나 화면 밖이면 뺀다. 확대 전 지도에 그려져 함께 커진다. */
function refMarks(refs, projection, { width, height, pin, ink, zoom = 1, topSafe = 0, card = null }) {
  return refs.map(r => {
    const p = projection([r.lon, r.lat]);
    if (!p || !Number.isFinite(p[0]) || Math.hypot(p[0] - pin.x, p[1] - pin.y) < 30) return '';
    // 핀을 중심으로 확대된 뒤의 위치로 판단한다: 화면 밖이거나 상단 고정 제목 아래로 숨으면 뺀다
    const fx = pin.x + (p[0] - pin.x) * zoom, fy = pin.y + (p[1] - pin.y) * zoom;
    if (fx < 20 || fx > width - 20 || fy < topSafe + 30 || fy > height - 40) return '';
    if (card && Math.abs(fx - pin.x) < card.w / 2 + 40 && fy > pin.y + 20 && fy < pin.y + 40 + card.h + 30) return ''; // 지명 카드 밑에 숨으면 뺀다
    const left = p[0] > width * 0.62;
    return `<g class="ref"><circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="7" fill="${ink}"/>` +
      `<text x="${(p[0] + (left ? -14 : 14)).toFixed(1)}" y="${(p[1] + 10).toFixed(1)}" text-anchor="${left ? 'end' : 'start'}" font-size="30" font-weight="800" fill="${ink}" stroke="#ece0c2" stroke-width="6" paint-order="stroke" font-family="Apple SD Gothic Neo, sans-serif">${escXml(r.name)}</text></g>`;
  }).join('');
}

export function validLatLon(lat, lon) {
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 80 && Math.abs(lon) <= 180;
}

/**
 * @returns {{ svg: string, pin: {x:number,y:number}, zoom: number, country: string|null }}
 * pin은 화면 좌표(px). 확대(zoom)는 pin을 중심으로 CSS로 한다.
 */
export function mapSvg({ lat, lon, width, height, palette = {}, pinY = 0.42, refs = [], topSafe = 0, card = null }) {
  const { countries, borders } = loadWorld();
  const portrait = height > width;
  const spanLon = portrait ? 46 : 72; // 넓은 화면에 담을 경도 폭
  const scale = width / (spanLon * Math.PI / 180);
  const pin = { x: width / 2, y: Math.round(height * pinY) };
  // 경도는 회전으로 가운데에 둔다. center만 쓰면 날짜변경선 근처(통가·케르마데크)에서 이웃 육지가 지구 반대편으로 밀린다.
  const projection = geoMercator().rotate([-lon, 0]).center([0, lat]).scale(scale).translate([pin.x, pin.y]);
  const path = geoPath(projection);
  // 화면 근처 나라만 그린다(투영된 범위로 판단해서 날짜변경선에도 안전)
  const near = countries.filter(f => {
    const [[bx0, by0], [bx1, by1]] = path.bounds(f);
    return Number.isFinite(bx0) && !(bx1 < -width * 0.5 || bx0 > width * 1.5 || by1 < -height * 0.5 || by0 > height * 1.5);
  });
  const target = countries.find(f => geoContains(f, [lon, lat])) || null;
  let zoom = 3;
  if (target) {
    const [[bx0, by0], [bx1, by1]] = path.bounds(target);
    const bw = Math.max(1, bx1 - bx0), bh = Math.max(1, by1 - by0);
    zoom = Math.min(width * 0.75 / bw, height * 0.45 / bh);
  }
  // 바다 한가운데(해구 등)는 나라가 없으니 덜 확대해서 주변 육지가 보이게 한다
  zoom = target ? Math.max(1.6, Math.min(6, zoom)) : 1.25;
  const ink = palette.mapInk || '#3b2a14', land = palette.mapLand || '#ece0c2', sea = palette.mapSea || '#5f7f86', accent = palette.accent || '#ff4d4f';
  const d = f => path(f) || '';
  const svg = `<svg class="mapsvg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
<rect width="${width}" height="${height}" fill="${sea}"/>
<path d="${path(geoGraticule10())}" fill="none" stroke="${ink}" stroke-opacity=".18" stroke-width="1.2"/>
<g fill="${land}" stroke="none">${near.map(f => `<path d="${d(f)}"/>`).join('')}</g>
${target ? `<path class="hl" d="${d(target)}" fill="${accent}" fill-opacity=".0" stroke="${accent}" stroke-width="3" stroke-opacity=".0"/>` : ''}
<path d="${path(borders)}" fill="none" stroke="${ink}" stroke-opacity=".55" stroke-width="1.4"/>
${refMarks(refs, projection, { width, height, pin, ink, zoom, topSafe, card })}
</svg>`;
  return { svg, pin, zoom: +zoom.toFixed(2), country: target?.properties?.name || null };
}
