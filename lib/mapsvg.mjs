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

export function validLatLon(lat, lon) {
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 80 && Math.abs(lon) <= 180;
}

/**
 * @returns {{ svg: string, pin: {x:number,y:number}, zoom: number, country: string|null }}
 * pin은 화면 좌표(px). 확대(zoom)는 pin을 중심으로 CSS로 한다.
 */
export function mapSvg({ lat, lon, width, height, palette = {}, pinY = 0.42 }) {
  const { countries, borders } = loadWorld();
  const portrait = height > width;
  const spanLon = portrait ? 46 : 72; // 넓은 화면에 담을 경도 폭
  const scale = width / (spanLon * Math.PI / 180);
  const pin = { x: width / 2, y: Math.round(height * pinY) };
  const projection = geoMercator().center([lon, lat]).scale(scale).translate([pin.x, pin.y]);
  const path = geoPath(projection);
  // 화면 근처 나라만 그린다(파일 크기·그리기 비용 절약)
  const [[x0, y0], [x1, y1]] = [projection.invert([-width * 0.5, -height * 0.5]), projection.invert([width * 1.5, height * 1.5])];
  const minLon = Math.min(x0, x1), maxLon = Math.max(x0, x1), minLat = Math.min(y0, y1), maxLat = Math.max(y0, y1);
  const near = countries.filter(f => {
    const [[a, b], [c, d]] = geoBounds(f);
    if (c < a) return true; // 날짜변경선을 걸친 나라
    return !(c < minLon || a > maxLon || d < minLat || b > maxLat);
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
</svg>`;
  return { svg, pin, zoom: +zoom.toFixed(2), country: target?.properties?.name || null };
}
