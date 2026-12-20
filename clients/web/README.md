# RynthLink for a browser client (proof of concept)

Can Rynth run inside a web client? This folder, with [tools/web-bridge](../../tools/web-bridge), is the answer
so far: the pieces exist, they pass tests in a container, and **nobody has yet run it against a real
`rynth-host` and a live game**. The container the tests ran in has no Windows and no .NET, so
`rynth-host` was stood in for by [mock-host.mjs](../../tools/web-bridge/mock-host.mjs), which speaks the real
frames.

```
 browser tab (web client)          your PC                           ACE server
 ┌──────────────────────┐   ws    ┌──────────────┐  tcp   ┌───────────┐
 │ rynth_link.ts        │ ◀─────▶ │ web-bridge   │ ◀────▶ │ rynth-host│
 └─────────┬────────────┘ 127.0.0.1│ (adds token, │        └───────────┘
           │ wss (the game's own)   │ checks Origin)│
        game bridge ───udp──▶ ACE   └──────────────┘
```

## What's here

| File | What |
|---|---|
| [rynth_link.ts](rynth_link.ts) | The link client for a page, a Web Worker or Node 22+. One file, no dependencies, a global `WebSocket`. Same frames as SPEC.md. |
| [../../tools/web-bridge](../../tools/web-bridge) | `bridge.mjs`: WebSocket to TCP, so a browser can reach `rynth-host` unchanged. Adds the token from `link.json` and refuses pages not on its origin list. Also `--record`, `replay.mjs` (replay a recorded session into `rynth-host` and compare its answers), `mock-host.mjs` and the tests. |
| [dreamweave-web-poc.patch](dreamweave-web-poc.patch) | The hooks for webAC / DreamWeave Web (`Awful-Waffle-Rofl/dreamweave-web`): about 55 lines in `main.ts`, 3 in `MovementSync.ts`, a glue module and a test. Nothing in `@ac/network` changes. |

## Run it

1. Start `rynth-host` (Windows; see the top-level README). It writes `link.json`.
2. Start the bridge, naming the page that may connect:
   ```bash
   cd tools/web-bridge && npm install
   node bridge.mjs --origin http://localhost:3000
   ```
3. Apply the patch to the web client, run it, and open it with the bridge's address:
   ```bash
   git apply /path/to/RynthLink/clients/web/dreamweave-web-poc.patch
   npm run dev     # then http://localhost:3000/?rynth=ws://127.0.0.1:9191
   ```
4. Log in. The game's chat should answer `/ra help`, and `[Rynth] link ready` appears in the console.

The patch only turns on when `?rynth=` names a loopback address **and** the build's automation switch allows it
(`automationAllowed() || agentTestApiAllowed()`). In the DreamWeave edition both are off by design
(its CLAUDE.md), so this is a proof of concept for the webAC edition or an agent test build, not something
DreamWeave's owner has agreed to ship. The DreamWeave CSP's `connect-src` would also block `ws://127.0.0.1`.

## Tested

- `cd tools/web-bridge && npm test`: 10 tests. The link client talks over a real WebSocket to the real bridge,
  which talks over TCP to the stand-in host. Covers the token being filled in by the bridge (and not taken from
  the page), messages queued before the socket opens arriving in order and after HELLO, pose, clock,
  commands, a wrong or missing `Origin` being refused, no Rynth running, action results answered at once or later, a recorded session replaying into a fresh host (and a changed host being caught), and the 0.7 frames being sent only when offered and listed.
- In the web client: `tests/verify-rynthlink-tap.ts` (16 tests) checks the rebuilt wire bytes against the real
  serializer, that an action Rynth asks for goes out with the client's own sequence number and queue, and that
  `/ra` lines go to Rynth. `tsc --noEmit` over the whole client is clean with the patch.

## Not done, and not known

- **Run live once, for about a minute, on a local ACE** (`live-drive.cjs`, results in `tools/web-bridge/README.md`):
  login, character creation, `/ra help`, `/rynth`, `/ra start`, and a buff cast that the server carried out. No live
  public server, no jump, no long session. Movement was added after that run and checked live separately (below).
- **Movement: `KEY`, `AUTORUN`, `STOP`, `FACE` and `JUMP` work** (the client offers `move` and `jump`). The glue presses the client's own keys through `simulateKeyDown` (Shift when the pace differs from the client's run default), toggles autorun, stops, and sets the heading (`headingToYaw`: 0 = north, clockwise). `JUMP` is done the way SPEC.md says: hold the keys its velocity names (Shift when its pace differs from the client's run default), hold Space for `extent` of the client's own full charge time, release, and let go of the keys 400 ms later. The client's own speeds and height are what happens; the velocity only picks the keys. Closing the link, or a `STOP`, ends a jump at once and releases everything. It was run live: a four-point route in RynthAi's Nav (`live-move.cjs`) was walked to its end through the page, heading frames included, see `tools/web-bridge/README.md`. A teleport does not release Rynth's keys yet.
- No `ui` windows, no `replay`. The link client can answer actions with `action_results` (including answering later), but the web client's glue doesn't use it yet. Rynth is told movement fails.
  Buffing, vitals, fighting and looting in reach are the "required frames only" tier of SPEC.md.
- POSE reports `onGround = 1` always, and sends the position the client sends the server (about once a second
  while standing still), under the spec's 10 a second while moving.
- The link lives on the page's main thread. A hidden tab throttles timers, but the socket and the game's own
  network worker are not timer driven, so the effect has not been measured.
- The server's clock: `SERVER_TIME` carries the `TimeSync` value (the Derethian calendar seconds). Whether
  that is what Rynth's enchantment timers expect is unchecked.
- Connecting is before login (on the game socket's `connected` event). Reloading the tab mid-session is a late
  attach, which needs `replay`.
- Where the dats are: the web client reads them through a folder handle, not a path, so `datDir` is not sent.
  Rynth needs it for spells, terrain and walls.
