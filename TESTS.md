# Adapter checklist

Run against a local ACE server, in order. A client maker fixes failures in their adapter
or client; Rynth stays one version for everyone.

## Required

| # | Do | Pass when |
|---|---|---|
| 1 | Connect with a wrong token, then the right one | Refused, then accepted |
| 2 | Log in | Rynth's vitals, spells, inventory and nearby objects match the client |
| 3 | Walk around by hand | Rynth's position follows |
| 4 | Type a `/ra` command | A reply appears in chat and nothing is said aloud |
| 5 | Run a self-buff cycle | Every buff lands |
| 6 | Swap between weapon and wand | Both directions work |
| 7 | Fight a monster | It dies |
| 8 | Loot the corpse, starting out of reach | The character walks over and takes the item |
| 9 | Run `RynthSelfTest.af` (RynthSuite) | It passes |

## With `move` and `jump`

| # | Do | Pass when |
|---|---|---|
| 10 | Walk a short route with turns | Arrives without circling or overshooting |
| 11 | Close Rynth while the character is running | The character stops |
| 12 | Run a route with a jump | The jump is made |

## With `own_actions`

| # | Do | Pass when |
|---|---|---|
| 13 | Cast and use items by hand while Rynth runs | Rynth keeps going, no stall |
