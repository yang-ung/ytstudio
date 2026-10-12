// 비밀번호 없이 들어가는 개인 링크를 새로 만든다. 이전 링크는 바로 무효가 된다.
// 사용법: YTS_DATA_DIR=~/.local/share/ytstudio node scripts/invite-link.mjs [https://yt.rsquared.kr]
import { authEnabled, createInviteToken } from '../lib/auth.mjs';

if (!authEnabled()) { console.error('먼저 비밀번호를 설정하세요: node scripts/set-password.mjs'); process.exit(1); }
const origin = (process.argv[2] || process.env.YTS_PUBLIC_ORIGIN || 'https://yt.rsquared.kr').replace(/\/$/, '');
console.log(`${origin}/enter/${createInviteToken()}`);
console.log('이 링크는 비밀번호와 같습니다. 새로 만들면 이전 링크는 더 이상 열리지 않습니다.');
