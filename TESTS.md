# RynthLink checklist

Run against a local ACE server, in order. A client maker fixes failures in their link client
or client; Rynth stays one version for everyone.

Rynth's own side (token, framing, world model, a client with no `move`) is covered by
the tests that ship with Rynth.

## Required

| # | Do | Pass when |
|---|---|---|
| 1 | Start the client with no Rynth running | The client behaves as it did before |
| 2 | Start Rynth, then log in | Rynth's vitals, spells, inventory and nearby objects match the client |
| 3 | Walk around by hand | Rynth's position follows |
| 4 | Type `/ra help` | The whole list appears in chat and nothing is said aloud |
| 5 | Run a self-buff cycle | Every buff lands |
| 6 | Swap between weapon and wand | Both directions work |
| 7 | Fight a monster | It dies |
| 8 | Loot the corpse, starting out of reach | The character walks over and takes the item |
| 9 | Run `RynthSelfTest.af` (RynthSuite) | It passes |
| 10 | Log out and back in | Rynth follows, and `/ra` works again |

## With `move` and `jump`

| # | Do | Pass when |
|---|---|---|
| 11 | Walk a short route with turns | Arrives without circling or overshooting |
| 12 | Close Rynth while the character is running | The character stops |
| 13 | Run a route with a jump | The jump is made |

## With `ui`

| # | Do | Pass when |
|---|---|---|
| 15 | Turn panels on, then run `/ra remote show` | The Mini Remote appears over the game, text and checkboxes readable |
| 16 | Click a checkbox and a button in it | It reacts, and the character does not walk or turn from the click |
| 17 | Hover it and use the mouse wheel | Rynth gets the wheel, the game doesn't zoom |
| 18 | Drag the window | It follows the pointer and stays where you drop it |
| 19 | Click the game outside every Rynth window | The game gets the click |
| 20 | Turn panels off | The window goes and the game has all input again |
| 21 | Resize the game window with panels on | The panels follow without stretching |
| 22 | Turn panels on with RynthAi loaded, change nothing else | The Rynth bar and the dashboard appear, its icons and numbers drawn |
| 23 | Click a button on the bar, then the dashboard's close button | The window opens and closes, and stays closed |

## With `replay` (proposed 0.4; Rynth's side is built, no client has tried it live)

| # | Do | Pass when |
|---|---|---|
| 24 | Start Rynth after the character is in the world, with the client replaying its history | Vitals and inventory read correctly, and no chat or object-created events fire for old history |
| 25 | Same, then use an item | The use works as if Rynth had been there from login |
| 26 | Start Rynth late with a client that doesn't offer `replay` | Rynth asks for a relog, as in 0.3 |

## With `action_results` (proposed 0.4; Rynth's side is built, no client has tried it live)

| # | Do | Pass when |
|---|---|---|
| 27 | Ask Rynth to use an item while the client is busy | Rynth is told busy and the call fails at once |
| 28 | Ask Rynth to use an item that isn't there | Rynth gets a refusal with a code |
| 29 | Use a client that sends no results | Actions still work and Rynth never waits |

## With `own_actions`

| # | Do | Pass when |
|---|---|---|
| 30 | Cast and use items by hand while Rynth runs | Rynth keeps going, no stall |

## Optional plugins (proposed 0.5; Rynth's side is built, no client has tried it live)

| # | Do | Pass when |
|---|---|---|
| 31 | Connect without `plugins` | HELLO_ACK's `plugins` lists only the bot; `optionalPlugins` lists what you could ask for |
| 32 | Connect with `plugins` naming one of `optionalPlugins` | It is in HELLO_ACK's `plugins` and answers its commands |
| 33 | Type `/rynth off` and a plugin's name, then reconnect | It stops at once and isn't in HELLO_ACK's `plugins` next time; `/rynth on` brings it back |
| 34 | Offer `draw3d`, send CAMERA, start a route with RynthAi | The route's lines and rings are drawn on the ground where they belong, also across a landblock edge |
| 35 | Offer `draw3d` and ask for RynthVision; walk near a steep slope and water | RynthVision's slope and water overlay lines up with the terrain |

## Added in draft 0.6 (written from a second client's experience; not run live)

| # | Do | Pass when |
|---|---|---|
| 36 | With `own_actions`, let Rynth cast a spell, then cast one by hand | Rynth gets one `OWN_ACTION` (the hand cast), not two |
| 37 | With `action_results`, queue an action Rynth asked for and fail it after the call returned (`Pending`, then `ActionResult`) | Rynth gets the refusal, and the call that asked fails soon after |
| 38 | Connect before the account name is known, then log in | `HELLO` carries the account (or none after a bounded wait), and the session's first messages still arrived |
| 39 | Feed an event the client's own stream gives without its `0xF7B0` envelope | Rynth sees it as the same event as one the server sent whole |
| 40 | Reload or restart the client mid-session, and restart `rynth-host` mid-session | With `replay`, Rynth rebuilds the world each time and no relog is asked for |

A stronger test than a checklist is a recording. `tools/web-bridge` can record a session
(`node bridge.mjs --origin ... --record session.jsonl`), and `node replay.mjs session.jsonl` plays the
client's side of it into a running `rynth-host` with no game and checks that Rynth answers with the same
frames, byte for byte, in the same order (what it prints, which actions it asks for, which keys it holds;
its window pictures are left out). A change in Rynth, a plugin or the link shows up as the first frame that
differs. It was run against a stand-in host in `npm test`, and once against a real `rynth-host` on a hand-built session (same answers twice), and once live (web client, local ACE, real `rynth-host`; see tools/web-bridge/README.md); the other bridge's `Recording.cs`, `ReplayHost.cs` and
`Compare.cs` do a stronger version that also compares a digest of Rynth's world. Recordings hold the whole session,
chat and account name included, so keep them private.

## Proposed 0.7 (Rynth does not read these yet)

| # | Do | Pass when |
|---|---|---|
| 41 | Offer `client_chat` and `body_state` to a Rynth that lists neither | Nothing extra is sent and nothing breaks |
| 42 | Same, to a Rynth that lists both: refuse an action in the client, then cast | Rynth gets the refusal line, and `busy` 1 then 0 around the cast |
