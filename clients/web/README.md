# RynthLink and a browser client

**DreamWeave Web already has its own RynthLink client** (Awful-Waffle-Rofl/dreamweave-web, AGPL): a Connect Rynth
row in Settings, an icon in the status strip, and everything in `packages/renderer/src/dreamweave/rynthlink/`. Its
own notes are in that repo's `docs/rynthlink.md`. This repo does not patch it, and an earlier proof-of-concept patch
for it was removed once the owner's version landed.

What the page does, from that client: it dials `ws://127.0.0.1:9191` with an empty token in HELLO and expects the
bridge on that port to fill the token in; it sends one whole frame per WebSocket message and takes the stream back in
chunks cut anywhere; it connects at character select; and it treats whatever listens on the port as hostile (a
short list of chat prefixes, rate limits, `[Rynth` on printed lines).

## What's here

| File | What |
|---|---|
| [rynth_link.ts](rynth_link.ts) | A small, dependency-free link client for a page, a Web Worker or Node 22+. It is not what DreamWeave runs: it is the page stand-in that [tools/web-bridge](../../tools/web-bridge)'s tests use, and a starting point for another web client. MIT. |
| [rynth_panels.ts](rynth_panels.ts) | Rynth's own windows (capability `ui`) over the game: draws them with WebGL on a see-through canvas and sends the player's mouse and keys back. No dependencies, and it doesn't need `rynth_link.ts`. MIT. |
| [rynth_shapes.ts](rynth_shapes.ts) | Rynth's shapes in the world (capability `draw3d`: route lines and rings): turns them into triangles for the game's own renderer, and the game's camera into the CAMERA Rynth's labels need. No dependencies, and it draws nothing itself. MIT. |

## Rynth's windows in a client that has its own link

DreamWeave Web is that case: its client offers no `ui`, so Rynth sends no windows. `rynth_panels.ts` is one file to
copy in. It needs five connections:

```ts
import { RynthPanels, UiFrameType } from './rynth_panels';

const panels = new RynthPanels({ parent: elementAroundTheGameCanvas });   // the element must be positioned

// 1. offer 'ui' in HELLO's capabilities
// 2. on HELLO_ACK:
panels.connected((type, body) => sendFrame(type, body));                  // it sends UI_VIEW 0x08 and UI_INPUT 0x09
// 3. on UI_TEXTURE (0xB0) and UI_FRAME (0xB1):
panels.receive(type, body);
// 4. when the link closes, for whatever reason:
panels.disconnected();
// 5. from a setting or a button:
panels.show(on);
```

Things to know:

- **Frame size and rate limits.** The font arrives as one `UI_TEXTURE` of about 15 MB at scale 1.25 (less at 1), so a
  client that caps incoming frames must allow the protocol's 16 MiB for that type. Pictures come at most about 30
  times a second, and only when something changed; mouse moves go out as they happen. Neither should count against a
  limit meant for game actions.
- **Sharp displays.** `maxScale` is 1.25 because a `rynth-host` without RynthCore PR 7 drops the link when the font passes 16 MiB
  (seen at 1.35, 1.5 and 2.4). The picture is stretched to fit, so text is a little soft there. A larger text size
  chosen in Rynth's own settings makes the font bigger too, and may reach the same limit. With PR 7 the host fits the
  font to the limit itself, and `maxScale` can go up.
- **A crash in `rynth-host` without RynthCore PR 7** (`rynthhost` 5feaa1c): when a page with windows on reconnects, the host
  sometimes doesn't load its fonts for the new connection and stops. Seen once in 12 connections. PR 7
  fixes it; keep the windows off for players until they have a host with it.
- **Input.** It listens on `window` in the capture phase and stops an event only while a Rynth window wants it, so
  create it before the game adds capture handlers of its own there. A press and its release go to the same side. While
  the page holds the pointer (pointer lock) the game has everything. `accepts` lets the page keep events for its
  own dialogs.
- **A hostile peer.** Pictures that are cut short or point outside their data are ignored, and textures are capped at
  128 MB in all. Rynth can draw anything over the game, so show the windows only while the player has them on.
- **Not covered:** text typed through an input method editor or an on-screen keyboard.

To see it without a game: `tools/web-bridge/panels-demo.mjs`.

## Rynth's route in the world

The game's own renderer has to draw these, because hills and walls must hide them. `rynth_shapes.ts` does the rest:

```ts
import { cameraBody, ShapeFrameType, shapeSet } from './rynth_shapes';

// 1. offer 'draw3d' in HELLO's capabilities
// 2. on DRAW3D (0xC0): the triangles to draw until the next one, grouped by opacity
const set = shapeSet(body);              // null: malformed, keep the last one
// 3. when the camera or the view's size changed, up to about 30 times a second:
sendFrame(ShapeFrameType.Camera, cameraBody(landblock, viewProjection, corner, width, height));
// 4. when the link closes: draw nothing
```

- **Place.** Points are relative to the south-west corner of `set.landblock`. Outdoors that corner is at
  `(XX * 192, 0, YY * 192)`; in a dungeon it is wherever the client puts that dungeon. Skip a set whose landblock the
  client isn't showing.
- **Drawing.** Both faces, alpha blended, depth test on, depth write off, with a small depth offset towards the camera.
  Colours are sRGB.
- **Camera.** `viewProjection` is WebGL's (by column, depth -w to w). `width` and `height` are in the pixels UI_VIEW
  counts in, since the labels are drawn in Rynth's windows' picture. Send it outdoors too: a client whose cell id is 0
  in the open has to take the landblock from the player's position, or the labels stay where they last were.

Tried on 2026-12-28 in a local copy of DreamWeave Web (from `770177f`): RynthAi's route outdoors and a dungeon patrol.

## The bridge

A browser can't open TCP, so something on the player's PC has to listen on `127.0.0.1:9191` for WebSocket, add the
token, check the page's `Origin`, and pass frames to `rynth-host`. [tools/web-bridge](../../tools/web-bridge) is that
bridge as a Node script. DreamWeave's docs say the same thing will be built into RynthHost by its author; the script
is the stopgap and the reference for what the built-in one must do. What the owner asked of Rynth's author is listed
in `docs/superpowers/specs/2026-12-21-rynthlink-phase1-design.md` in that repo ("Needed from Rynth's author").

## Run against DreamWeave's own client

On 2026-12-23 DreamWeave's unmodified client (`6580323`) linked to a real `rynth-host` through
[tools/web-bridge](../../tools/web-bridge) on a local ACE server: chat commands, a Nav route walked to its end, and a
jump. It needs a server that answers DreamWeave's Thread-zone question. The details, and what was not shown, are in
[tools/web-bridge/README.md](../../tools/web-bridge/README.md#with-dreamweave-web).
