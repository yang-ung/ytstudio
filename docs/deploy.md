# 배포 (yt.rsquared.kr)

이 Mac에서 다른 rsquared 서비스와 같은 방식으로 운영합니다.

| 항목 | 위치 |
| --- | --- |
| 실행 폴더(배포 전용 복제본) | `~/Projects/ytstudio-runtime` |
| 데이터(DB·영상·비밀번호 해시) | `~/.local/share/ytstudio` |
| 로그 | `~/.local/state/ytstudio/{server,tunnel}.{out,err}.log` |
| 앱 | LaunchAgent `com.rsquared.ytstudio`, `127.0.0.1:5310` |
| 터널 | LaunchAgent `com.cloudflare.ytstudio`, 설정 `~/.cloudflared/ytstudio.yml` |

## 갱신
```bash
git push origin main
~/Projects/ytStudio/scripts/deploy-macos.sh
```
처음 실행하면 터널·DNS·LaunchAgent를 만들고 무작위 비밀번호를 한 번 출력합니다.

## 비밀번호 없이 들어가는 개인 링크
```bash
YTS_DATA_DIR=~/.local/share/ytstudio ~/.local/node/bin/node ~/Projects/ytstudio-runtime/scripts/invite-link.mjs
```
링크를 열면 그 브라우저는 30일 동안 로그인 상태입니다. 링크는 비밀번호와 같으니 공유에 주의하세요. 다시 만들거나 비밀번호를 바꾸면 이전 링크는 무효입니다.

## 비밀번호 바꾸기
```bash
YTS_DATA_DIR=~/.local/share/ytstudio ~/.local/node/bin/node ~/Projects/ytstudio-runtime/scripts/set-password.mjs '새 비밀번호'
```
바꾸면 모든 기기의 로그인이 풀립니다.

## 보안
- 공개 주소로 열 때(`YTS_PUBLIC_ORIGIN`)는 비밀번호 파일이 없으면 서버가 시작을 거부합니다.
- 로그인 전에는 API·미디어가 401, 화면은 로그인 페이지로 이동합니다.
- 쿠키: HttpOnly, Secure, SameSite=Lax, 30일. 다른 사이트에서 온 쓰기 요청(Origin 불일치)은 403.
- 로그인 시도: 같은 IP에서 15분에 10번.
