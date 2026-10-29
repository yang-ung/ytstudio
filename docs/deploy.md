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

기존 설치에서 의존성·plist·터널 설정이 그대로인 서버/템플릿 수정은 앱만 중지한 뒤 깨끗한 runtime main을 검증된 origin/main으로 fast-forward하고 기존 plist로 앱만 bootstrap할 수 있습니다. 중지 상태에서 SQLite DB·WAL/SHM·auth/settings와 수정 대상 프로젝트 폴더를 운영 폴더 밖의 소유자 전용 백업에 복사하고 SQLite integrity와 파일 해시를 확인합니다. 모델·venv·기존 타 프로젝트 미디어는 변경하지 않으며 배포 전후 대조합니다. 비밀번호·비밀키를 출력하지 않습니다.

앱이 정상적으로 포트를 확보해 시작하면 이전 프로세스의 `running` 작업은 저장된 단계·대본·음성·이미지를 보존한 `error`로 표시됩니다. 해당 단계부터 정상 `/run` API로 재개할 수 있으며 자동 성공이나 자동 중복 실행으로 처리하지 않습니다. 로컬 LTX 호출은 CRF 재압축을 생략하고 원본 이미지를 전달하며 개별 호출 20분 뒤 직접 자식 프로세스를 종료합니다. 정보 설명 템플릿은 숫자·도식의 정확성을 위해 확산 영상화를 생략하고 기존 카메라 이동·자막·음성 합성으로 렌더합니다.

화면 검수는 사진 교체 외에 기존 안전한 overlay 형식으로 금액·계산식·비교 카드의 배치를 고칠 수 있습니다. 나레이션·음성은 보존하며 업로드 원본은 교체하지 않습니다. 수정 후 다시 렌더한 마지막 화면까지 검수하고, 누락·중복된 판정이나 프레임 추출 실패는 미검수 문제로 남깁니다. 기본 두 번의 수정 후에도 문제가 남으면 `qa.status=needs_changes`로 실패하며, 패키징만 재개해도 완료로 바뀌지 않습니다. 이때 저장된 문제를 확인하고 정상 `/run` API의 `from=qa`로 다시 검수·수정합니다.

제작 담당자는 인증된 프로젝트 PATCH의 `layoutEdits`로 실제 샷의 canonical overlay와 단순 배경을 수정할 수 있습니다. 각 항목은 기존 `sceneId`/`shotId`, `overlay`, 선택적 `at`/`neutralBackground`를 받으며 중복·없는 샷·지원하지 않는 연출은 거부합니다. 음성·원고·업로드 원본은 보존하고 렌더를 무효화합니다. 이후 `from=qa`는 기존 음성·사진으로 먼저 다시 렌더하므로 장면 수정 후 검수를 건너뛰지 않습니다. Muninn의 `video_edit.layout_edits`는 숫자·제목·비교 카드만 제공하며 현재 버전을 확인한 뒤 실행합니다. 계산 비율의 카운트 중간값은 잘못된 답으로 보일 수 있어 퍼센트는 최종 수치를 바로 표시합니다.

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

## MeloTTS(무료 음성) 설치
```bash
cd ~/.local/share/ytstudio && /usr/bin/python3 -m venv melotts-venv
./melotts-venv/bin/pip install "git+https://github.com/myshell-ai/MeloTTS.git" "setuptools<70"
./melotts-venv/bin/python -m unidic download
```
`python-mecab-ko`는 설치하지 않는다. macOS는 파일 이름 대소문자를 구분하지 않아 `mecab`과 `MeCab` 패키지가 같은 폴더를 덮어쓴다. 대신 `scripts/melo_worker.py`가 mecab-python3에 한국어 사전(python-mecab-ko-dic, MeloTTS 설치 시 함께 들어옴)을 붙여 쓴다.

## 샘플 비교 페이지
`~/.local/share/ytstudio/samples/`에 영상과 `samples.json`을 두면 사이트의 "샘플 비교"에 나온다. 꿀 샘플 다시 만들기:
```bash
node experiments/honey-sample/build.mjs --tts melo --out ~/.local/share/ytstudio/samples/honey-melo.mp4
```

## 레퍼런스 분석 도구

[고정 분석 API와 설치](reference-trials.md)를 따른다. Node 의존성·기존 TTS 환경은 그대로이며 세 개 분리 연구 venv만 추가한다. 서버/worker 변경은 위 앱 단독 중지·백업·ff-only 절차로 반영한다. 인증과 기존 프로젝트/미디어 해시를 보존하고, 배포 후 인증된 trial API/PNG를 실제 호출하여 후보별 상태·버전·해시와 임시 파일 제거를 확인한다. mock 테스트 통과를 실제 모델 실행이나 내용 품질 입증으로 보고하지 않는다.
