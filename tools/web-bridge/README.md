# web-bridge

Three small tools for a RynthLink client that runs in a browser, or for testing any link client without a game.
MIT. Needs Node 22+; `npm install` once for the `ws` package.

| File | What |
|---|---|
| `bridge.mjs` | WebSocket to TCP, in front of an unmodified `rynth-host`. Adds the token from `link.json`, so the page never sees it, and refuses pages not on its `--origin` list. `--record FILE` writes every frame to a file. |
| `replay.mjs` | Plays a recording's client side into a running `rynth-host` and checks that Rynth answers with the same frames. |
| `mock-host.mjs` | A stand-in for `rynth-host` that speaks the real frames, for the tests (`npm test`, 10 tests). It is not Rynth. |

```bash
node bridge.mjs --origin http://localhost:3000 --record session.jsonl   # play once with the real client
node replay.mjs session.jsonl                                           # later, with rynth-host running
```

`replay.mjs` exits 0 when Rynth answered the same, 1 when it did not (it says which frame differs), 2 when it
could not run. A recording holds the whole session, chat and account name included: keep it private. The HELLO is
recorded as the page sent it, with no token, and the replay puts in the current one.

Not tried against a real `rynth-host`.
