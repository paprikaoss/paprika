#!/usr/bin/env bash
set -euo pipefail

# usage: docker-smoke.sh IMAGE
#   SCREENSHOT=0  skip render_screenshot (drawn by paprika-render: the image has no Chrome, ADR 0012)
#   TEAM=0        skip team mode (default 1: the image carries /app/paprika-sync)
#   HARDEN=0      run without --read-only, --cap-drop=ALL and no-new-privileges (default: hardened,
#                 which is how docs/en-US/docker.md says to run it)
#   PORT          host port (default 4777: the server only accepts Host/Origin localhost:4777)
#   SLOW=N        wait N times longer for the server and the health check (an image run under QEMU)
image="${1:?usage: docker-smoke.sh IMAGE}"
port="${PORT:-4777}"
screenshot="${SCREENSHOT:-1}"
team="${TEAM:-1}"
harden="${HARDEN:-1}"
slow="${SLOW:-1}"
name="paprika-smoke-$$"
volume="paprika-smoke-$$"
base="http://127.0.0.1:${port}"

cleanup() {
  docker rm -f "$name" >/dev/null 2>&1 || true
  docker volume rm -f "$volume" >/dev/null 2>&1 || true
}
trap cleanup EXIT

fail() {
  echo "FAIL: $*" >&2
  docker logs "$name" >&2 || true
  exit 1
}

run_flags=(--health-interval 2s --health-start-period 1s --health-timeout 3s)
if [[ "$harden" = "1" ]]; then
  # /data is the volume; /tmp holds the private socket of paprika-render. Nothing else is writable.
  run_flags+=(--read-only --tmpfs /tmp:rw,size=256m,mode=1777 --cap-drop=ALL --security-opt no-new-privileges
              --pids-limit 512 --memory 1g)
fi

extra_env=()
start() {
  docker rm -f "$name" >/dev/null 2>&1 || true
  docker run -d --name "$name" "${run_flags[@]}" ${extra_env[@]+"${extra_env[@]}"} -p "127.0.0.1:${port}:4777" -v "${volume}:/data" "$image" "$@" >/dev/null
  for _ in $(seq 1 $((50 * slow))); do
    curl -fsS -o /dev/null "$base/api/health" 2>/dev/null && return 0
    sleep 0.2
  done
  fail "server did not answer on $base"
}

json() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s);const v=('"$1"');process.stdout.write(typeof v==="string"?v:JSON.stringify(v))})'; }

session=""
agent_token=""
owner_cookie=""
owner_pass="docker-smoke-owner-password-2026"
mcp() {
  local headers
  headers=$(mktemp)
  local body
  body=$(curl -fsS -D "$headers" "$base/mcp" \
    -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
    ${agent_token:+-H "Authorization: Bearer $agent_token"} \
    ${session:+-H "Mcp-Session-Id: $session"} -d "$1") || fail "POST /mcp: $1"
  local sid
  sid=$(tr -d '\r' <"$headers" | awk -F': ' 'tolower($1)=="mcp-session-id"{print $2}')
  rm -f "$headers"
  [[ -n "$sid" ]] && session="$sid"
  printf '%s' "$body"
}

unlock_owner() {
  local hdr
  hdr=$(mktemp)
  curl -fsS -D "$hdr" -o /dev/null "$base/api/auth/unlock" \
    -H 'Content-Type: application/json' -d "{\"password\":\"$owner_pass\"}" || fail "POST /api/auth/unlock"
  owner_cookie=$(tr -d '\r' <"$hdr" | awk -F'[=;]' 'tolower($1)=="set-cookie: paprika_session"{print $2}')
  rm -f "$hdr"
  [[ -n "$owner_cookie" ]] || fail "unlock did not set paprika_session"
}

tool() { mcp "{\"jsonrpc\":\"2.0\",\"id\":$1,\"method\":\"tools/call\",\"params\":{\"name\":\"$2\",\"arguments\":$3}}"; }

init() {
  session=""
  mcp '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"docker-smoke","version":"1"}}}' >/dev/null
  mcp '{"jsonrpc":"2.0","method":"notifications/initialized"}' >/dev/null || true
}

# --- image properties that need no running container
user=$(docker image inspect -f '{{.Config.User}}' "$image")
[[ "$user" =~ ^[1-9][0-9]*(:[1-9][0-9]*)?$ ]] || fail "image user is '$user', expected a numeric non-root uid"
echo "ok   image user is $user (numeric, not root)"
for sh in /bin/sh /bin/bash /usr/bin/sh /busybox/sh; do
  if docker run --rm --entrypoint "$sh" "$image" -c true >/dev/null 2>&1; then fail "the image has a shell ($sh)"; fi
done
echo "ok   no shell in the image"
[[ -n "$(docker image inspect -f '{{if .Config.Healthcheck}}x{{end}}' "$image")" ]] || fail "image has no HEALTHCHECK"
echo "ok   image declares a HEALTHCHECK"
# Both images carry the sidecar next to the binary, where the server looks for it. There is no shell
# to `ls` with, so read the mode from a tar stream of the file (docker cp works on a created container).
cid=$(docker create "$image")
sync_mode=$(docker cp "$cid:/app/paprika-sync" - 2>/dev/null | tar -tvf - 2>/dev/null | awk 'NR==1{print $1}') || true
render_mode=$(docker cp "$cid:/app/paprika-render" - 2>/dev/null | tar -tvf - 2>/dev/null | awk 'NR==1{print $1}') || true
docker rm -f "$cid" >/dev/null 2>&1 || true
[[ "$sync_mode" =~ ^-r-xr-xr-x ]] || fail "/app/paprika-sync is missing or not 0555 in the image (mode '$sync_mode')"
echo "ok   /app/paprika-sync present, 0555 (team mode)"
[[ "$render_mode" =~ ^-r-xr-xr-x ]] || fail "/app/paprika-render is missing or not 0555 in the image (mode '$render_mode')"
render_version=$(docker run --rm --entrypoint /app/paprika-render "$image" --version 2>&1) || fail "paprika-render does not run in the image: $render_version"
echo "ok   /app/paprika-render present, 0555, runs ($render_version)"

start

# --- the container as it runs
health=""
for _ in $(seq 1 $((40 * slow))); do
  health=$(docker inspect -f '{{.State.Health.Status}}' "$name")
  [[ "$health" = healthy ]] && break
  sleep 0.5
done
[[ "$health" = healthy ]] || fail "HEALTHCHECK says '$health'"
echo "ok   HEALTHCHECK: healthy"
pid=$(docker inspect -f '{{.State.Pid}}' "$name")
if [[ -r "/proc/$pid/status" ]]; then
  uid=$(awk '/^Uid:/{print $3}' "/proc/$pid/status")
  [[ "$uid" != 0 ]] || fail "the server runs as uid 0"
  echo "ok   server process runs as uid $uid"
  if [[ "$harden" = "1" ]]; then
    capeff=$(awk '/^CapEff:/{print $2}' "/proc/$pid/status")
    capbnd=$(awk '/^CapBnd:/{print $2}' "/proc/$pid/status")
    [[ "$capeff$capbnd" =~ ^0+$ ]] || fail "capabilities left: CapEff=$capeff CapBnd=$capbnd"
    nnp=$(awk '/^NoNewPrivs:/{print $2}' "/proc/$pid/status")
    [[ "$nnp" = 1 ]] || fail "no-new-privileges is off"
    [[ "$(docker inspect -f '{{.HostConfig.ReadonlyRootfs}}' "$name")" = true ]] || fail "root file system is writable"
    echo "ok   read-only root, no capabilities, no-new-privileges"
  fi
fi

html=$(curl -fsS "$base/") || fail "GET /"
grep -q '<title>Paprika</title>' <<<"$html" || fail "GET / is not the canvas"
echo "ok   GET / (canvas)"
js=$(grep -o '/assets/index-[^"]*\.js' <<<"$html" | head -1)
[[ -n "$js" ]] || fail "no script in the app shell"
chunk=""
# not `name`: that is the container's
for asset in "${js#/assets/}" $(curl -fsS "$base$js" | grep -ao '[A-Za-z0-9_.-]*\.js' | sort -u); do
  chunk=$(curl -fsS "$base/assets/$asset" 2>/dev/null | grep -ao 'paprika_render-[A-Za-z0-9_-]*\.js' | head -1) || true
  [[ -n "$chunk" ]] && break
done
[[ -n "$chunk" ]] || fail "WASM renderer chunk not in the canvas build"
wasm=$(curl -fsS "$base/assets/$chunk" | grep -ao 'paprika_render_bg-[A-Za-z0-9_-]*\.wasm' | head -1)
[[ -n "$wasm" ]] || fail "WASM file not referenced by $chunk"
wasm_type=$(curl -fsS -o /dev/null -w '%{content_type}' "$base/assets/$wasm") || fail "GET /assets/$wasm"
[[ "$wasm_type" = "application/wasm" ]] || fail "WASM served as $wasm_type"
echo "ok   GET /assets/$wasm ($wasm_type)"

code=$(curl -s -o /dev/null -w '%{http_code}' -H 'Host: evil.example:4777' "$base/")
[[ "$code" = "403" ]] || fail "foreign Host answered $code, expected 403"
echo "ok   foreign Host -> 403"

code=$(curl -s -o /dev/null -w '%{http_code}' "$base/api/document")
[[ "$code" = "423" ]] || fail "fresh container before setup: /api/document answered $code, expected 423"
setup_url=$(docker exec "$name" /app/paprika setup-link | grep -o 'http://[^ ]*' | head -1)
[[ -n "$setup_url" ]] || fail "paprika setup-link did not print a setup URL"
setup_query="${setup_url#*\?}"
setup_cookie=$(curl -s -o /dev/null -D - "$base/?$setup_query" | tr -d '\r' | awk -F'[=;]' 'tolower($1)=="set-cookie: paprika_setup"{print $2}')
[[ -n "$setup_cookie" ]] || fail "setup link did not set paprika_setup cookie"
setup_resp=$(curl -fsS "$base/api/auth/setup" -H 'Content-Type: application/json' -H "Cookie: paprika_setup=$setup_cookie" \
  -d "{\"name\":\"Docker Owner\",\"password\":\"$owner_pass\"}") || fail "POST /api/auth/setup"
recovery_code=$(json 'r.codes[0]' <<<"$setup_resp")
confirm_hdr=$(mktemp)
curl -fsS -D "$confirm_hdr" -o /dev/null "$base/api/auth/setup/confirm" -H 'Content-Type: application/json' \
  -H "Cookie: paprika_setup=$setup_cookie" -d "{\"code\":\"$recovery_code\"}" || fail "POST /api/auth/setup/confirm"
owner_cookie=$(tr -d '\r' <"$confirm_hdr" | awk -F'[=;]' 'tolower($1)=="set-cookie: paprika_session"{print $2}')
rm -f "$confirm_hdr"
[[ -n "$owner_cookie" ]] || fail "setup confirm did not set paprika_session"
agent_resp=$(curl -fsS "$base/api/auth/agents" -H 'Content-Type: application/json' -H "Cookie: paprika_session=$owner_cookie" \
  -d '{"name":"docker-smoke","scope":"editor"}') || fail "POST /api/auth/agents"
agent_token=$(json 'r.token' <<<"$agent_resp")
[[ -n "$agent_token" ]] || fail "POST /api/auth/agents did not return token"
echo "ok   first setup via setup-link + encrypted SQLite + per-agent token"

init
tools=$(mcp '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' | json 'r.result.tools.length')
[[ "$tools" -ge 17 ]] || fail "tools/list returned $tools tools"
echo "ok   /mcp initialize + tools/list ($tools tools)"

created=$(tool 3 create_nodes '{"nodes":[{"type":"frame","name":"Docker smoke","x":0,"y":0,"width":320,"height":200,"fill":"#e4572e","children":[{"type":"text","name":"Hello","text":"Hello from Docker","x":24,"y":24,"fontSize":24,"color":"#ffffff"}]}]}')
[[ "$(json 'r.result.isError ? "error" : "ok"' <<<"$created")" = ok ]] || fail "create_nodes: $created"
root=$(json 'r.result.structuredContent.ids?.[0] ?? r.result.structuredContent.created?.[0] ?? ""' <<<"$created")
echo "ok   /mcp create_nodes ($root)"

if [[ "$screenshot" != "0" ]]; then
  shot=$(tool 4 render_screenshot "{\"rootId\":\"$root\"}")
  kind=$(json '(r.result.content||[]).map(c=>c.type+":"+(c.mimeType||"")).join(",")' <<<"$shot")
  grep -q 'image:image/png' <<<"$kind" || fail "render_screenshot returned $kind: $(head -c 400 <<<"$shot")"
  bytes=$(json 'Buffer.from(r.result.content.find(c=>c.type==="image").data,"base64").length' <<<"$shot")
  echo "ok   /mcp render_screenshot (PNG, $bytes bytes)"
  painter=$(json 'r.result.structuredContent.painter ?? ""' <<<"$shot")
  [[ "$painter" = "paprika-render" ]] || fail "render_screenshot was not drawn by paprika-render: $(head -c 400 <<<"$shot")"
  warnings=$(json '(r.result.structuredContent.warnings||[]).join("; ")' <<<"$shot")
  [[ -z "$warnings" ]] || fail "render_screenshot of a frame with Inter text warned: $warnings"
  echo "ok   render_screenshot drawn by paprika-render, nothing skipped"
  exported=$(tool 6 export_image "{\"rootId\":\"$root\",\"format\":\"webp\"}")
  [[ "$(json 'r.result.isError ? "error" : "ok"' <<<"$exported")" = ok ]] || fail "export_image webp: $(head -c 400 <<<"$exported")"
  echo "ok   /mcp export_image (WebP)"
fi

start
code=$(curl -s -o /dev/null -w '%{http_code}' "$base/api/document")
[[ "$code" = "423" ]] || fail "restarted container before unlock: /api/document answered $code, expected 423"
unlock_owner
init
outline=$(tool 5 get_document_outline '{}')
grep -q 'Docker smoke' <<<"$outline" || fail "node lost after restart: $(head -c 400 <<<"$outline")"
echo "ok   encrypted SQLite on the volume survives a restart and unlocks cleanly"

backup_err=$(mktemp)
archive=$(printf '%s\n' "$owner_pass" | docker exec -i "$name" /app/paprika backup --to /data/backups 2>"$backup_err") || fail "paprika backup: $(cat "$backup_err")"
rm -f "$backup_err"
[[ "$archive" == /data/backups/paprika-*.paprika-backup ]] || fail "paprika backup printed '$archive'"
printf '%s\n' "$owner_pass" | docker exec -i "$name" /app/paprika restore "$archive" --db /data/restored/paprika.db >/dev/null 2>&1 || fail "paprika restore of $archive"
printf '%s\n' "$owner_pass" | docker exec -i "$name" /app/paprika export --db /data/restored/paprika.db 2>/dev/null | grep -q 'Docker smoke' || fail "the restored database lost the node"
echo "ok   paprika backup + restore inside the running container ($(basename "$archive"))"

code=$(curl -s -o /dev/null -w '%{http_code}' "$base/api/document")
[[ "$code" = "401" ]] || fail "unlocked container: /api/document without session answered $code, expected 401"
code=$(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $agent_token" "$base/api/document")
[[ "$code" = "401" ]] || fail "unlocked container: /api/document with agent token answered $code, expected 401"
code=$(curl -s -o /dev/null -w '%{http_code}' -H "Cookie: paprika_session=$owner_cookie" "$base/api/document")
[[ "$code" = "200" ]] || fail "unlocked container: /api/document with owner session answered $code"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' "$base/mcp" -d '{}')
[[ "$code" = "401" ]] || fail "unlocked container: /mcp without agent token answered $code, expected 401"
echo "ok   owner session guards /api and per-agent token guards /mcp"

if [[ "$team" = "1" ]]; then
  team_args=(serve --host 0.0.0.0 --port 4777 --team --team-name smoke --team-no-relay --team-bind 0.0.0.0:4778)
  team_id() {
    for _ in $(seq 1 $((50 * slow))); do
      local body
      body=$(curl -fsS -H "Cookie: paprika_session=$owner_cookie" "$base/api/team" 2>/dev/null) && grep -q '"fingerprint"' <<<"$body" && { json 'r.id' <<<"$body"; return 0; }
      sleep 0.2
    done
    fail "GET /api/team did not answer with the team status"
  }
  start "${team_args[@]}"
  unlock_owner
  key1=$(team_id)
  [[ -n "$key1" ]] || fail "team status without a key id"
  start "${team_args[@]}"
  unlock_owner
  key2=$(team_id)
  [[ "$key1" = "$key2" ]] || fail "team key changed after a restart ($key1 -> $key2)"
  echo "ok   team mode: paprika-sync up, key kept in keystore ($key1)"
fi

# SIGTERM must stop the server on its own (PID 1 forwards it), well before Docker's 10 s kill.
start
t0=$SECONDS
docker stop -t 10 "$name" >/dev/null
elapsed=$((SECONDS - t0))
code=$(docker inspect -f '{{.State.ExitCode}}' "$name")
[[ "$code" = 0 && "$elapsed" -lt 8 ]] || fail "docker stop took ${elapsed}s and the exit code was $code (expected a clean exit well under 10 s)"
echo "ok   docker stop: clean exit in ${elapsed}s"

echo "docker smoke: all checks passed for $image"
