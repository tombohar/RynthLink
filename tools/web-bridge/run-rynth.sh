#!/usr/bin/env bash
# The "real Rynth" script that DreamWeave Web's live check (tools/rynthlink-real.ts --real <this script>) asks for.
# It starts a real rynth-host and this folder's WebSocket bridge, prints one READY line, stays in the foreground, and
# stops everything on SIGTERM, SIGINT, or when its parent dies.
#
#   bash run-rynth.sh --origin http://localhost:3000 [--origin ...]
#
# What it needs, from the environment (nothing is guessed):
#   RYNTH_HOST_CMD   the command that runs rynth-host, e.g. "dotnet /opt/rynthcore/rynth-host.dll"
#   RYNTH_PLUGINS    the plugin dlls to load, separated by ":", e.g. "/opt/rynth/RynthNav/RynthCore.Plugin.RynthNav.dll:/opt/rynth/RynthAi/RynthCore.Plugin.RynthAi.dll"
# Optional:
#   RYNTH_PORT       the bridge's port (default 9191: the page dials ws://127.0.0.1:9191)
#   RYNTH_DAT_DIR    the game's dat folder, filled into HELLO's datDir when the page sends none
#   RYNTH_HOST_ARGS  extra arguments for rynth-host
#   RYNTH_RECORD     a file for the bridge's --record (the live check never sets it: a recording holds chat and account names)
# RYNTH_HOST_CMD and RYNTH_PLUGINS must use absolute paths: the host starts inside suite/.
# Needs Node 22+ and `npm install` once in this folder.
#
# `suite/` beside this script is emptied at every start; rynth-host is told to use it, so RynthAi reads its profiles there.
set -u
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
origins=()
while [ $# -gt 0 ]; do
  case "$1" in
    --origin) origins+=("--origin" "${2:?--origin needs a value}"); shift 2 ;;
    *) echo "run-rynth: unknown argument $1" >&2; exit 2 ;;
  esac
done
[ ${#origins[@]} -gt 0 ] || { echo "run-rynth: give at least one --origin" >&2; exit 2; }
: "${RYNTH_HOST_CMD:?run-rynth: set RYNTH_HOST_CMD (how to run rynth-host)}"
: "${RYNTH_PLUGINS:?run-rynth: set RYNTH_PLUGINS (plugin dlls, separated by :)}"
[ -d "$here/node_modules/ws" ] || { echo "run-rynth: run npm install in $here first" >&2; exit 2; }
port="${RYNTH_PORT:-9191}"

suite="$here/suite"; rm -rf "$suite"; mkdir -p "$suite"
link="$here/suite/link.json"; hostlog="$suite/rynth-host.log.out"; bridgelog="$suite/bridge.log.out"

plugins=(); IFS=: read -ra dlls <<<"$RYNTH_PLUGINS"
for d in "${dlls[@]}"; do [ -f "$d" ] || { echo "run-rynth: plugin not found: $d" >&2; exit 2; }; plugins+=(--plugin "$d"); done

pids=()
# Children die with this script even when it is killed outright (SIGKILL), where the kernel offers pdeathsig.
die_with_me=(); command -v setpriv >/dev/null 2>&1 && die_with_me=(setpriv --pdeathsig KILL)
stop() { trap - EXIT INT TERM; for p in "${pids[@]}"; do kill -TERM "$p" 2>/dev/null; done; sleep 1; for p in "${pids[@]}"; do kill -KILL "$p" 2>/dev/null; done; wait 2>/dev/null; exit "${1:-0}"; }
trap 'stop 143' TERM; trap 'stop 130' INT; trap 'stop 0' EXIT

# The host runs inside suite/: RynthNav makes a folder named after a Windows path in its working directory.
# shellcheck disable=SC2086
(cd "$suite" && exec "${die_with_me[@]}" $RYNTH_HOST_CMD "${plugins[@]}" --discovery "$link" --suite-dir "$suite" ${RYNTH_HOST_ARGS:-}) >"$hostlog" 2>&1 &
pids+=($!)
for _ in $(seq 1 200); do [ -s "$link" ] && break; kill -0 "${pids[0]}" 2>/dev/null || { echo "run-rynth: rynth-host exited: $(tail -n 3 "$hostlog" | tr '\n' ' ')" >&2; exit 1; }; sleep 0.2; done
[ -s "$link" ] || { echo "run-rynth: rynth-host wrote no link.json in 40 s" >&2; exit 1; }

datargs=(); [ -n "${RYNTH_DAT_DIR:-}" ] && datargs=(--dat-dir "$RYNTH_DAT_DIR")
[ -n "${RYNTH_RECORD:-}" ] && datargs+=(--record "$RYNTH_RECORD")
"${die_with_me[@]}" node "$here/bridge.mjs" "${origins[@]}" --port "$port" --link-json "$link" "${datargs[@]}" >"$bridgelog" 2>&1 &
pids+=($!)
for _ in $(seq 1 100); do
  (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null && break
  kill -0 "${pids[1]}" 2>/dev/null || { echo "run-rynth: bridge exited: $(tail -n 3 "$bridgelog" | tr '\n' ' ')" >&2; exit 1; }
  sleep 0.2
done
echo "READY ws://127.0.0.1:$port"

parent=$PPID
while kill -0 "${pids[0]}" 2>/dev/null && kill -0 "${pids[1]}" 2>/dev/null && kill -0 "$parent" 2>/dev/null; do sleep 1; done
echo "run-rynth: stopping (host, bridge or parent ended)" >&2
