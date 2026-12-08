# Adapter checklist

Run against a local ACE server, in order. A client maker fixes failures in their adapter
or client; Rynth stays one version for everyone.

Rynth's own side (token, framing, world model, a client with no `move`) is covered by
RynthCore `tools/AdapterTests`.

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

## With `own_actions`

| # | Do | Pass when |
|---|---|---|
| 14 | Cast and use items by hand while Rynth runs | Rynth keeps going, no stall |
