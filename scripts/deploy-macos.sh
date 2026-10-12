#!/bin/zsh
# yt.rsquared.kr 배포(이 Mac). 처음 실행하면 터널·DNS·LaunchAgent까지 만들고, 이후에는 최신 main으로 갱신 후 재시작한다.
set -euo pipefail

HOSTNAME_PUBLIC="${YTS_HOSTNAME:-yt.rsquared.kr}"
PORT="${YTS_PORT:-5310}"
REPO="https://github.com/yang-ung/ytstudio.git"
RUNTIME="$HOME/Projects/ytstudio-runtime"
DATA="$HOME/.local/share/ytstudio"
STATE="$HOME/.local/state/ytstudio"
NODE="$HOME/.local/node/bin/node"
NPM="$HOME/.local/node/bin/npm"
CLOUDFLARED="$HOME/.local/bin/cloudflared"
AGENTS="$HOME/Library/LaunchAgents"
APP_LABEL="com.rsquared.ytstudio"
TUNNEL_LABEL="com.cloudflare.ytstudio"
TUNNEL_NAME="ytstudio"
TUNNEL_CONFIG="$HOME/.cloudflared/ytstudio.yml"
UID_NUM=$(id -u)

mkdir -p "$DATA" "$STATE"

# 내리고(bootout) 완전히 사라진 뒤 올린다. 바로 올리면 "Bootstrap failed: 5"가 난다.
restart_agent() {
  local label="$1"
  launchctl bootout "gui/$UID_NUM/$label" 2>/dev/null || true
  for _ in {1..20}; do launchctl print "gui/$UID_NUM/$label" >/dev/null 2>&1 || break; sleep 0.5; done
  for attempt in 1 2 3; do
    launchctl bootstrap "gui/$UID_NUM" "$AGENTS/$label.plist" && return 0
    sleep 2
  done
  echo "   $label 시작 실패"; return 1
}

echo "1) 실행 폴더 갱신: $RUNTIME"
if [[ ! -d "$RUNTIME/.git" ]]; then
  git clone -q "$REPO" "$RUNTIME"
else
  git -C "$RUNTIME" fetch -q origin main
  git -C "$RUNTIME" merge -q --ff-only origin/main
fi
(cd "$RUNTIME" && PATH="$HOME/.local/node/bin:$PATH" "$NPM" ci --omit=dev --silent)

echo "2) 비밀번호"
if [[ ! -f "$DATA/auth.json" ]]; then
  YTS_DATA_DIR="$DATA" "$NODE" "$RUNTIME/scripts/set-password.mjs"
  echo "   ↑ 이 비밀번호로 로그인하세요(다시 볼 수 없습니다)."
else
  echo "   기존 비밀번호 유지"
fi

echo "3) 앱 LaunchAgent: $APP_LABEL"
cat > "$AGENTS/$APP_LABEL.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$APP_LABEL</string>
  <key>ProgramArguments</key><array><string>$NODE</string><string>$RUNTIME/server.mjs</string></array>
  <key>WorkingDirectory</key><string>$RUNTIME</string>
  <key>EnvironmentVariables</key><dict>
    <key>PORT</key><string>$PORT</string>
    <key>HOST</key><string>127.0.0.1</string>
    <key>YTS_DATA_DIR</key><string>$DATA</string>
    <key>YTS_PUBLIC_ORIGIN</key><string>https://$HOSTNAME_PUBLIC</string>
    <key>PATH</key><string>$HOME/.local/node/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>$STATE/server.out.log</string>
  <key>StandardErrorPath</key><string>$STATE/server.err.log</string>
</dict></plist>
PLIST
restart_agent "$APP_LABEL"

echo "4) Cloudflare 터널: $HOSTNAME_PUBLIC"
if [[ ! -f "$TUNNEL_CONFIG" ]]; then
  # 'tunnel info'는 기본 config.yml의 다른 터널을 돌려줄 수 있어 이름으로 목록에서 직접 찾는다.
  find_tunnel() { "$CLOUDFLARED" tunnel list -o json | "$NODE" -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const t=(JSON.parse(s)||[]).find(x=>x.name==='$TUNNEL_NAME'&&!x.deleted_at?.startsWith('2'));process.stdout.write(t?t.id:'')})"; }
  TUNNEL_ID=$(find_tunnel)
  if [[ -z "$TUNNEL_ID" ]]; then "$CLOUDFLARED" tunnel create "$TUNNEL_NAME"; TUNNEL_ID=$(find_tunnel); fi
  [[ -n "$TUNNEL_ID" ]] || { echo "   터널을 만들지 못했습니다"; exit 1; }
  "$CLOUDFLARED" tunnel route dns "$TUNNEL_ID" "$HOSTNAME_PUBLIC"
  cat > "$TUNNEL_CONFIG" <<YML
tunnel: $TUNNEL_ID
credentials-file: $HOME/.cloudflared/$TUNNEL_ID.json
ingress:
  - hostname: $HOSTNAME_PUBLIC
    service: http://127.0.0.1:$PORT
  - service: http_status:404
YML
  cat > "$AGENTS/$TUNNEL_LABEL.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$TUNNEL_LABEL</string>
  <key>ProgramArguments</key><array>
    <string>$CLOUDFLARED</string><string>tunnel</string><string>--config</string><string>$TUNNEL_CONFIG</string>
    <string>--no-autoupdate</string><string>--metrics</string><string>127.0.0.1:0</string><string>run</string><string>$TUNNEL_ID</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>$STATE/tunnel.out.log</string>
  <key>StandardErrorPath</key><string>$STATE/tunnel.err.log</string>
</dict></plist>
PLIST
  restart_agent "$TUNNEL_LABEL"
else
  echo "   기존 터널 유지"
fi

echo "5) 확인"
for i in {1..20}; do
  if curl -fsS -o /dev/null "http://127.0.0.1:$PORT/login.html"; then echo "   로컬 OK"; break; fi
  sleep 1
done
curl -fsS -o /dev/null "http://127.0.0.1:$PORT/login.html" || { echo "   로컬 응답 없음: $STATE/server.err.log 확인"; exit 1; }
