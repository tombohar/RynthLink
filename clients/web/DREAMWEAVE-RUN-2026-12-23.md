# DreamWeave Web with a real Rynth: run report, 2026-12-23

What was run: DreamWeave Web `6580323` (unmodified, DreamWeave edition, agent test build) in headless Chromium; a real
`rynth-host` (RynthCore `rynthhost` 4a4c79a on Linux, .NET 10) with RynthAi and RynthNav; [tools/web-bridge](../../tools/web-bridge)
on `ws://127.0.0.1:9191`; a local ACEmulator built from source with the World 0.9.296 database. DreamWeave's own checker,
`tools/rynthlink-real.ts`, was run with `--real tools/web-bridge/run-rynth.sh`. Two ways of driving the page were used: that
checker, and a small script of mine that types chat lines into the game.

## Short version

- **The page links to the real Rynth and Rynth drives the character** through DreamWeave's own client: chat commands,
  walking, jumping, a buff cast, and a route walked to its end all happened.
- **DreamWeave's checker passes the steps that do not depend on the server's content**: R1, L, R2, R3, R9, S, C, P.
- **It does not pass the walking route (R7) or the fight and loot steps (R4, R5, R6, R8)** on my server. For R7 I do not know why.
  For the others the server I used is not the one the checker was written for, so these runs say little either way.

## Checker results

| Step | Result | Notes |
|---|---|---|
| R1 the page links itself to the real Rynth | **pass** | Linked at character select, status "Connected.", one connected line. |
| L RynthAi is locked down before anything starts | **pass** | 20 of 20 options confirmed. Takes about 5 minutes: each command waits for its answer. |
| R2 commands typed by the player are answered and stay off the server | **pass** | 69 Rynth lines for `/ra help`; nothing was sent to the server. |
| R3 RynthAi buffs the character | **pass** | Only after turning off spell components on my ACE (`require_spell_comps false`); before, all 14 casts reached the server and it answered "You don't have all the components for this spell." |
| R7 a short route is walked to its end | **fail (cause unknown)** | See below. |
| R4 RynthAi kills without player input | fail | 0 attacks started, "monster rules read: false". |
| R5 RynthAi loots the corpses | fail | 5 corpses opened and 19 items seen, 0 taken. |
| R6 stop ends attacks and movement | fail | 2 attacks, 0 hits before the stop. |
| R8 Rynth killed in a fight, then started again | fail | Rynth restarted, linked again, 20 of 20 options confirmed; failed on the same fight numbers as R6 and on "the script alone freed the port" (false). I fixed that in `run-rynth.sh` afterwards (below) and did not rerun it. |
| R9 Auto Fight refuses while Rynth is linked | **pass** | |
| S the RynthLink setting is off again, C cleanup, P Rynth stopped and port free | **pass** | |
| B the server build that answers | skipped | A local ACE cannot. |
| R10, R11, W, standing | not run | R11 and W need a Thread and the server's switch. |

## What the page needs from the server

1. **DreamWeave's "AutoPlayZone" answer.** The client keeps Rynth paused until the server says whether the character is in a
   Thread: subscribe `0x44570005`, update `0x44570006` (`u32 version 1, u32 flags`, bit 0 = in a Thread), and again after every
   teleport. Stock ACE does not answer. Rynth's keys then arrive and are dropped, chat still works, and the page prints "Rynth is
   waiting for the server to say whether you are in a Thread." With only the subscribe answered, the character cannot move after a
   `@teleloc` either. My local ACE had a small stand-in that answers both (not committed anywhere).
2. **Spell components** on or off, as the server wants: with them on, a character without components cannot be buffed.
3. **A practice dummy** `wcid 1000300` "Ironhide Target Drudge" for the fight steps. I cloned a no-aggro Drudge Skulker into
   my local database with Stuck, Attackable and Invincible set. That is my guess at what the checker means by it.

## What I do not know

- **R7.** In the checker, Rynth starts the route, the character walks about 6 m north to y≈150, and then stops for the rest of the
  run, while Rynth keeps sending AutoRun every second and logs "stuck ... moved 0.00m/5.0s" (first waypoint 4 m further on).
  My own driver, with the same route file, the same field, the same lock-down and the same Rynth, did get the character moving past that
  point and Rynth logged "Once route complete (4 pts)", but the character wandered up to 13 m off the line on the way.
  I looked for an object in landblock `0xAAB1` of my world and found only a portal and a sign, both beyond the route. I did not find the cause, and
  I have not shown that it is the client, Rynth, my world, or the headless software rendering.
- **R4 to R6.** Rynth did attack in R6 and R8 (2 attacks), but no hit ever registered, and in R4 it never started. RynthAi never printed
  the line "Priority 0 now means ..." that the checker waits for after reading the monster rules, so my RynthAi build may differ from
  the one the checker was written for. I did not look further.
- Whether any of the failing steps pass on DreamWeave's own server.

## Changes made because of this run

- `tools/web-bridge/run-rynth.sh`: the "real Rynth" script the checker asks for. It starts `rynth-host` inside `suite/`
  (RynthNav makes a folder named `C:\Games\RynthCore\NavData` in its working directory on Linux), and the host and bridge die with
  the script even if it is killed with SIGKILL (checked: no listener on 9191 and no `rynth-host` left).
- `tools/web-bridge/.gitignore`: `suite/`.
- Notes in [tools/web-bridge/README.md](../../tools/web-bridge/README.md).

## How to repeat it

```bash
cd tools/web-bridge && npm install
export RYNTH_HOST_CMD="dotnet /abs/path/rynth-host.dll"
export RYNTH_PLUGINS="/abs/RynthNav/RynthCore.Plugin.RynthNav.dll:/abs/RynthAi/RynthCore.Plugin.RynthAi.dll"
export RYNTH_DAT_DIR=/abs/dats                      # optional, filled into HELLO's datDir
# in dreamweave-web, with the test build served and an admin account that already has a character:
AC_DW_FILES_DIR=/abs/dats AC_BROWSER_PROFILE_DIR=/abs/profile \
  node --import tsx tools/rynthlink-real.ts --real /abs/RynthLink/tools/web-bridge/run-rynth.sh --only R1,R3
```
