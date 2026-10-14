// 위키미디어 공용에서 자유 이용 사진을 찾는다. 출처·라이선스를 함께 돌려준다(설명란 표기용).
const API = () => process.env.YTS_COMMONS_API || 'https://commons.wikimedia.org/w/api.php';
const UA = 'ytStudio/0.3 (personal video tool)';
const LICENSE_OK = /^(public domain|pd|cc0|cc by(-sa)? \d(\.\d)?)/i;
const SKIP_TITLE = /\.(pdf|djvu|tiff?|svg|gif|webm|ogv)$|logo|icon|flag of|coat of arms|diagram|chart|signature/i;
const strip = html => String(html || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();

export async function searchCommons(query, { limit = 12 } = {}) {
  const q = new URLSearchParams({
    action: 'query', format: 'json', generator: 'search', gsrsearch: `${query} filetype:bitmap`, gsrnamespace: '6', gsrlimit: String(limit),
    prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata', iiurlwidth: '1920', origin: '*',
  });
  const res = await fetch(`${API()}?${q}`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`위키미디어 검색 실패(${res.status})`);
  const data = await res.json();
  return Object.values(data.query?.pages || {})
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .map(p => {
      const ii = p.imageinfo?.[0] || {}, m = ii.extmetadata || {};
      return {
        title: p.title.replace(/^File:/, ''),
        description: strip(m.ImageDescription?.value).slice(0, 200),
        license: strip(m.LicenseShortName?.value),
        artist: strip(m.Artist?.value).slice(0, 80),
        page: ii.descriptionurl || '',
        url: ii.thumburl || ii.url,
        width: ii.width || 0, height: ii.height || 0, mime: ii.mime || '',
      };
    })
    .filter(c => /image\/(jpeg|png)/.test(c.mime) && !SKIP_TITLE.test(c.title) && LICENSE_OK.test(c.license) && Math.min(c.width, c.height) >= 700 && c.url);
}

export async function downloadTo(url, file) {
  const { writeFileSync } = await import('node:fs');
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`이미지 내려받기 실패(${res.status})`);
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  return file;
}
