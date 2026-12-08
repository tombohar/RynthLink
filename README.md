# RynthAdapter

Design draft. Nothing here is built yet.

**Goal:** a client maker adds a small adapter and gets RynthAi, instead of writing a bot.

## How can one Rynth work with clients built so differently?

Rynth doesn't adapt to them. It asks every client for the same short list of jobs, and
each client's adapter does those jobs in whatever way that client works.

Rynth never looks inside the client: not its memory, its objects or its renderer. It
sits at the one place every client has to agree, which is the conversation with the
server. A client that plays on an ACE server already receives the server's messages and
sends the player's actions in the server's format, whatever it is written in.

```
 their client                                  Rynth (separate program)
 ┌───────────────────┐   server messages    ┌──────────────────────────┐
 │ drawing, physics, │   position, clock    │ its own picture of the   │
 │ input, login      │ ───────────────────▶ │ world, RynthAi           │
 │         [adapter] │ ◀─────────────────── │                          │
 └─────────┬─────────┘   actions, movement  └──────────────────────────┘
           │
       ACE server
```

## One buff, start to finish

1. The player logs in. The server sends the client the character: skills, spells,
   enchantments. The adapter copies each message to Rynth.
2. Rynth reads them and sees that a buff is missing.
3. Rynth answers: "action `0x0048` (cast), spell number N".
4. The adapter hands that to the client's own send function. The client numbers it and
   sends it, as if the player had cast it.
5. The server replies. The adapter copies the replies. Rynth sees that the buff landed.

No step depends on how the client draws, stores or animates anything.

## What an adapter looks like

The same shape in C++, Rust or C#:

```text
client receives a server message    ->  tell Rynth SERVER_MESSAGE
player moves                        ->  tell Rynth POSE
player types "/ra ..."              ->  tell Rynth COMMAND

Rynth says SEND_ACTION(type, data)  ->  client.send_game_action(type, data)
Rynth says KEY(motion, down)        ->  client.hold_or_release(motion, down)
Rynth says PRINT(text)              ->  client.chat.add(text)
```

The `client.` calls are the part that differs between clients.

## Why the list is short

RynthCore's headless host already runs RynthAi without the retail client. Its plugin
host asks its own network session for 36 things:

| Count | What | With an adapter |
|---|---|---|
| 21 | Use, cast, attack, move an item, wield, tell and so on | One job: send this action. Rynth builds the bytes. |
| 5 | Movement key, autorun, stop, turn, jump | The adapter uses the client's controls |
| 1 | The server's clock | The adapter passes it on |
| 9 | World objects, chat, run speed, login state, timers | Rynth works these out itself |

Retail-client habits are already handled in Rynth's host, so a new client doesn't have
to copy them: "use" on a carried weapon becomes a wield, a weapon swap puts the old one
away first, and "use" on an item in an open corpse becomes a pickup.

## Where it will not work

"Every custom client" is too strong. A client qualifies only if:

- It talks to the server with the original AC messages, as anything playing on ACE does.
- Its maker lets the adapter see incoming messages and send actions. A plugin sandbox
  may not allow that, so the adapter may have to go into the client itself.
- It runs on Windows, for now. RynthAi is built for Windows.

## Proven and not proven

Proven, per RynthCore `docs/HEADLESS.md` (2026-10-28): unedited RynthAi buffed, fought
and looted on the headless host against a local ACE server.

Not proven:

- That the same works when the server connection belongs to someone else's client.
  This is the whole bet.
- That clients cope with actions they didn't start.
- Showing Rynth's panels inside the game.

## First milestone

AC:Unreal buffing, fighting and looting with unedited RynthAi. Its bridge already reads
incoming messages and sends actions. Then a second, very different client, to find what
the first one let us wrongly assume.

## Files

- [SPEC.md](SPEC.md): draft of the adapter protocol
- [TESTS.md](TESTS.md): what an adapter has to pass
