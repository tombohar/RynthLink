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

## The bridge

A browser can't open TCP, so something on the player's PC has to listen on `127.0.0.1:9191` for WebSocket, add the
token, check the page's `Origin`, and pass frames to `rynth-host`. [tools/web-bridge](../../tools/web-bridge) is that
bridge as a Node script. DreamWeave's docs say the same thing will be built into RynthHost by its author; the script
is the stopgap and the reference for what the built-in one must do. What the owner asked of Rynth's author is listed
in `docs/superpowers/specs/2026-12-21-rynthlink-phase1-design.md` in that repo ("Needed from Rynth's author").

## What was learned with the earlier patch

On a local ACE server the patched client reached a real `rynth-host` through the bridge and Rynth walked, jumped,
cast and answered commands through it. That run, and what it did and did not show, is written up in
[tools/web-bridge/README.md](../../tools/web-bridge/README.md). The client side of it was the earlier patch, not
DreamWeave's own client, so DreamWeave's client still needs its own live check against a real `rynth-host`.
