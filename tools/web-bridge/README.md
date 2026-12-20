# web-bridge

Four small tools for a RynthLink client that runs in a browser, or for testing any link client without a game.
MIT. Needs Node 22+; `npm install` once for the `ws` package.

| File | What |
|---|---|
| `bridge.mjs` | WebSocket to TCP, in front of an unmodified `rynth-host`. Adds the token from `link.json`, so the page never sees it, and refuses pages not on its `--origin` list. `--record FILE` writes every frame to a file. |
| `replay.mjs` | Plays a recording's client side into a running `rynth-host` and checks that Rynth answers with the same frames. |
| `real-host-run.mjs` | Drives a real `rynth-host` through the bridge with the web link client and a hand-built player (no game, no server), and prints what Rynth says and asks for. Run `npm test` once first (it builds `.build/`). |
| `mock-host.mjs` | A stand-in for `rynth-host` that speaks the real frames, for the tests (`npm test`, 10 tests). It is not Rynth. |

```bash
node bridge.mjs --origin http://localhost:3000 --record session.jsonl   # play once with the real client
node replay.mjs session.jsonl                                           # later, with rynth-host running
```

`replay.mjs` exits 0 when Rynth answered the same, 1 when it did not (it says which frame differs), 2 when it
could not run. A recording holds the whole session, chat and account name included: keep it private. The HELLO is
recorded as the page sent it, with no token, and the replay puts in the current one.

## Run against a real `rynth-host`

Tried once, on Linux, with RynthCore branch `rynthhost` (commit 4a4c79a) and the RynthAi and RynthNav plugins
(x64 managed builds):

```bash
sudo apt-get install -y dotnet-sdk-10.0
dotnet build RynthCore/src/RynthCore.Adapter.Cli -c Release -p:EnableWindowsTargeting=true
# publish RynthAi and RynthNav with the x64 switches from RynthSuite's README, then:
dotnet rynth-host.dll --plugin RynthNav.dll --plugin RynthAi.dll --discovery host/link.json --suite-dir host/suite
node real-host-run.mjs --link-json host/link.json --record session.jsonl
node replay.mjs session.jsonl --link-json host/link.json      # against a fresh host: same
```

What that showed: the real HELLO_ACK (prefixes `/ra /vt /mt /ub /rynth`, features `replay` and `action_results`)
came through the bridge to the browser client; RynthAi loaded and, once given a CharacterList, PlayerCreate,
CreateObject and PlayerDescription, logged in and answered `/ra help`, `/rynth` and `/ra start` as chat; `/ra start`
made Rynth ask for `QueryHealth` (0x01BF) and `Talk` (0x0015) as tracked actions. A 135-frame recording replayed
into two fresh hosts, 123 answers each time, the same as recorded.

What it did not show: a live game or server (the server messages are hand-built and are not real ACE traffic),
movement, window pictures, anything Rynth does over time, or the replay catching a real regression (only the
stand-in host was changed on purpose, in `npm test`).
