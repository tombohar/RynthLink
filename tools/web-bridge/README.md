# web-bridge

Small tools for a RynthLink client that runs in a browser, or for testing any link client without a game.
MIT. Needs Node 22+; `npm install` once for the `ws` package.

| File | What |
|---|---|
| `bridge.mjs` | WebSocket to TCP, in front of an unmodified `rynth-host`. Adds the token from `link.json`, so the page never sees it, and refuses pages not on its `--origin` list. `--record FILE` writes every frame to a file. `--dat-dir PATH` fills in HELLO's `datDir` when the page sent none (a page can't know where the dats are; Rynth reads spells, terrain and walls from there). |
| `replay.mjs` | Plays a recording's client side into a running `rynth-host` and checks that Rynth answers with the same frames. |
| `real-host-run.mjs` | Drives a real `rynth-host` through the bridge with the web link client and a hand-built player (no game, no server), and prints what Rynth says and asks for. Run `npm test` once first (it builds `.build/`). |
| `run-rynth.sh` | The "real Rynth" script DreamWeave Web's own live check (`tools/rynthlink-real.ts --real <script>`) asks for: starts a real `rynth-host` and `bridge.mjs`, prints `READY`, stops both on SIGTERM. Configured by `RYNTH_HOST_CMD`, `RYNTH_PLUGINS` (and optionally `RYNTH_PORT`, `RYNTH_DAT_DIR`). See the header of the script. |
| `mock-host.mjs` | A stand-in for `rynth-host` that speaks the real frames, for the tests (`npm test`, 24 tests). It is not Rynth. |
| `panels-demo.mjs` | A page with Rynth's windows over a stand-in game, to try [rynth_panels.ts](../../clients/web/rynth_panels.ts) against a real `rynth-host`. How to run it is at the top of the file. Rynth draws its windows once a character is in the world, so give it a `--recording`. |

```bash
node bridge.mjs --origin http://localhost:3000 --record session.jsonl   # play once with the real client
node replay.mjs session.jsonl                                           # later, with rynth-host running
```

## With DreamWeave Web

DreamWeave's own client dials `ws://127.0.0.1:9191` with an empty token, which is this bridge's default port and what
it fills in. Run `node bridge.mjs --origin <the page's origin>` (for a local dev page, `http://localhost:3000`) next to a
running `rynth-host`. Give the browser's "local network access" permission to the page's origin (a player clicks Allow).
Tick **Connect Rynth** in Settings, or set `localStorage['dw.rynthLink'] = '1'` before the page loads.

**Run for real, 2026-12-23** (DreamWeave Web `6580323`, unmodified, DreamWeave edition, test build; a real `rynth-host`
with RynthAi and RynthNav behind this bridge; a local ACEmulator server):

- The page linked at character select; the host log read `DreamWeave Web, account ..., can: move jump select own_actions action_results`.
- `/ra help` and `/rynth` typed into the chat box reached Rynth and its replies came back as `[Rynth...]` lines (117 lines for `/ra help`).
- RynthAi built its profile from the real pack and `/ra start` began its macro.
- **A four-point Nav route ran to its end**: the host log says `Once route complete (4 pts)`, and the position the client
  sent changed by about 2.5 m on the way.
- `/ra jump` and `/ra jumpw 0 700` were accepted (`Start jump`), and the character moved 2 m north.

**DreamWeave's own checker, 2026-12-23.** `run-rynth.sh` is the script its `tools/rynthlink-real.ts --real` asks for. Run with
that script against the local ACE, with `AC_DW_FILES_DIR` pointing at the dat files and a persistent
`AC_BROWSER_PROFILE_DIR`, `--only R1` passed R1 (the page links itself to the real Rynth), L (RynthAi locked down before it
starts), S, C (cleanup) and P (Rynth stopped, port free): "exit 0, 1 step(s) skipped, 0 failed". The skipped step was
"B, the server build that answers", which a local ACE cannot. The fight, loot, route and switch steps (R2 to R11, W) were
not completed in this session.

**What it needed from the server.** DreamWeave's client keeps Rynth paused until the server answers its own
"AutoPlayZone" question (`0x44570005` subscribe, `0x44570006` update: `u32 version 1, u32 flags`, bit 0 = in a Thread).
**Stock ACEmulator does not answer, and then nothing moves**: Rynth's keys arrive and are dropped, and the page prints
"Rynth is waiting for the server to say whether you are in a Thread." Chat commands still work in that state. The
server in the run above had a 20-line handler that answers "version 1, flags 0" (not in a Thread), added only for the
test and not committed. Anyone who runs DreamWeave's client against a plain ACE needs the same.

**Not shown:** more than a few seconds of walking, a fight or loot, a cast chosen by Rynth beyond the buff above,
movement across a teleport, Thread handling, the Settings icon and the browser permission prompt (the test grants the
permission), a public server, Firefox or Edge.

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

## Run against a live server (a local ACE)

Done once, in this container, with the real pieces end to end: ACE (built from ACEmulator/ACE, .NET 10) on MariaDB
with the ACE-World-16PY database v0.9.296; the web client (webAC edition, `?ace&agent&rynth=ws://127.0.0.1:7777`) in
headless Chromium on its own Vite server and its own `ws-tcp-bridge` to ACE; `bridge.mjs` with `--record`; and the
real `rynth-host` with RynthAi and RynthNav. A script drove the page: it created a character, entered the world and
typed `/ra help`, `/rynth` and `/ra start` into the chat box. (The page was a web client with a small patch of mine, since
removed: DreamWeave Web has its own RynthLink client now, and that one has not had this run.)

What came back, all through the page's own chat window:

- the link reached "ready" before login, and the host saw `webAC Web, account ..., can: nothing extra`, then
  `state: CharacterSelect`, then `state: InWorld`;
- RynthAi logged in from real server traffic and said `Magic System Online: 5343 spells loaded` and
  `New Default profile ...: added 3 weapon(s) ... from your pack`, which it can only know from the real inventory;
- `/ra help` printed the full list (128 chat lines), `/rynth` listed RynthNav and RynthAi, and `/ra start` printed
  `Macro STARTED.`; a moment later the server answered `You cast Blackmoor's Favor on yourself`, so an action
  Rynth asked for went out through the web client and ACE carried it out.

Needs, none of them in this repo: the game's three dat files (the web client's own pinned archive route fetches them;
check each against `pins.ts`, and never read past the archive's game-client entry), a MariaDB, the ACE world database,
and `ln -s <dats> dat` in the web client. Do not commit screenshots from the run: they show the game's art.

Not shown in that first run: movement (added afterwards, next section), the `ui` windows, a second player, a long session (the longest was
about a minute), and the recording replaying against a live-derived session (the recording here spans several link
sessions, and `replay.mjs` plays one).

### Movement, live

With the movement glue in (the client offers `move`) and the bridge started with `--dat-dir`, Rynth walked the
character: a four-point `Once` route (a 2-yard square, written by hand as `NavProfiles/walk.nav` in RynthAi's suite
folder) was loaded with `/ra nav load walk`, then `/ra start` and `/ra nav restart` (navigation is off until the
route is restarted). The host's own log shows RynthAi's Nav turning to headings and holding autorun, then
`arrived at [0] ... advance [0]->[1]` through `[3]` and `Once route complete (4 pts)`; the page's position moved a
few metres while it ran (driven by the same kind of script).

Two things that look like faults and are not: `/ra dunnav*` (dungeon navigation) answers `Cell dat not loaded -
raycast system must be initialized first` under `rynth-host` today, so the route was hand-made; and the
`/ra nav` route stays off until `/ra nav restart` (the host's log says `enableNav=False` until then).

The heading convention is checked by that run: RynthAi's Nav turns with `TurnToHeading`, which `rynth-host` sends as
`FACE` (read in RynthCore's `RemoteSession.cs`; the run's own recording was lost, so the frames were not counted), and
the character then autoran to each point and arrived within 0.6 to 1.4 yd, which it could not do facing the wrong way.

Still not shown: movement across a teleport, and a route longer than a few seconds.

### Jump, live

The client now also offers `jump` (the host's log: `can: move jump`). `/ra jump` (in place) and `/ra jumpw 0 700`
(a 700 ms forward charge facing north) both ran through RynthAi's `Jumper`, which reported `LaunchJumpWithMotion
ok=True`. The page's position showed the hop: the height rose 0.7 m on the standing jump, and on the forward jump it
rose 1.7 m and the body landed 2.7 m north of where it started. No Rynth code was changed or copied for this; the
client only holds keys and Space the way a player would.

## Rynth's windows, in a browser

On 2026-12-26 the demo page showed the windows of a real `rynth-host` (RynthCore `rynthhost` 5feaa1c, a real RynthAi, on
Windows) in Chromium, through the bridge built into `rynth-host`, with a recorded login replayed into it. The Rynth bar, the dashboard and
Settings were drawn; clicking, dragging a window, typing in Settings' search box and handing the keyboard back to the page
worked; the stand-in game got no press, key or wheel turn meant for Rynth. Turning the windows off and on, and a lost WebGL
context, were tried too. Not tried: a live game under the windows, DreamWeave Web, Firefox, Safari, or a touch screen.
