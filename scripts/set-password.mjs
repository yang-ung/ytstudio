// 사용법: node scripts/set-password.mjs            (무작위 비밀번호를 만들어 출력)
//        node scripts/set-password.mjs '새 비밀번호'
import { randomBytes } from 'node:crypto';
import { authFile, setPassword } from '../lib/auth.mjs';

const given = process.argv[2];
const password = given || randomBytes(12).toString('base64url');
setPassword(password);
console.log(`비밀번호를 저장했습니다: ${authFile()}`);
if (!given) console.log(`새 비밀번호: ${password}`);
console.log('기존 로그인은 모두 풀렸습니다.');
