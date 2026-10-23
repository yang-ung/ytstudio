// 공식 사이트 화면 캡처: 혜택·지원금처럼 "어디서 신청하나"를 보여 줄 때 AI 그림 대신 실제 공식 페이지를 휴대폰 화면 크기로 찍는다.
// 공공기관 주소만 연다(아무 사이트나 열지 않게).
import { join } from 'node:path';
import { withChromePage } from './compose.mjs';

const ALLOWED = /(^|\.)(go\.kr|or\.kr|korea\.kr|gov\.kr|bokjiro\.go\.kr|nts\.go\.kr|nhis\.or\.kr|nps\.or\.kr|lh\.or\.kr|kosaf\.go\.kr|work24\.go\.kr)$/i;
export const allowedScreenUrl = url => { try { const u = new URL(url); return u.protocol === 'https:' && ALLOWED.test(u.hostname); } catch { return false; } };

/** 세로 화면(휴대폰) 크기로 페이지를 찍는다. 팝업은 가능한 한 닫고, 맨 위부터 한 화면 분량. */
export async function captureScreen(url, dir, id) {
  if (!allowedScreenUrl(url)) throw new Error(`공식 기관 주소가 아닙니다: ${url}`);
  const out = join(dir, `${id}-screen-${Date.now()}.png`);
  await withChromePage(async page => {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25_000 });
    await page.waitForTimeout(2500);
    for (const sel of ['button:has-text("닫기")', 'a:has-text("닫기")', 'button:has-text("오늘 하루")', '[aria-label="닫기"]']) {
      const el = page.locator(sel).first();
      if (await el.isVisible().catch(() => false)) await el.click({ timeout: 1500 }).catch(() => {});
    }
    // 자동 접속을 막는 사이트는 차단 안내만 찍힌다: 실패로 보고 다른 화면(정보 카드·그림)으로 대신한다. 우회하지 않는다.
    const text = (await page.locator('body').innerText({ timeout: 3000 }).catch(() => '')).slice(0, 3000);
    if (/접속이 차단|접근이 (제한|차단)|비정상적인 접근|임시운영|서비스 점검|점검 중|Access Denied|Forbidden/i.test(text) || text.trim().length < 40) throw new Error('사이트가 자동 접속을 막았습니다');
    await page.screenshot({ path: out });
  });
  return out;
}
