# RynthLink

**RynthLink** lets any Asheron's Call client run Rynth. A client maker adds a small piece of code, the
link client, and gets RynthAi, instead of writing a bot.

RynthLink is two things. This repository is the client maker's half: the protocol (SPEC.md), a
checklist, and the link client files to copy. Rynth's half is **RynthHost**, a separate program in
RynthCore that runs RynthAi and the other plugins for the client.

**Status (draft 0.6, 2026-12-20; the proven results below are from 0.4):** the first version is built and tested offline, including inside
AC:Unreal, a client someone else wrote, and has run once against a live ACE server (a buff). Rynth's own
windows draw inside AC:Unreal too. The protocol can still change after a second client uses it.
See [Proven and not proven](#proven-and-not-proven).

## How can one Rynth work with clients built so differently?

Rynth doesn't adapt to them. It asks every client for the same short list of jobs, and
each client's link client does those jobs in whatever way that client works.

Rynth never looks inside the client: not its memory, its objects or its renderer. It
sits at the one place every client has to agree, which is the conversation with the
server. A client that plays on an ACE server already receives the server's messages and
sends the player's actions in the server's format, whatever it is written in.

```
 their client                                  RynthHost (separate program)
 ┌───────────────────┐   server messages    ┌──────────────────────────┐
 │ drawing, physics, │   position, clock    │ its own picture of the   │
 │ input, login      │ ───────────────────▶ │ world, RynthAi           │
 │      [link client]│ ◀─────────────────── │                          │
 └─────────┬─────────┘   actions, movement  └──────────────────────────┘
           │
       ACE server
```

## One buff, start to finish

1. The player logs in. The server sends the client the character: skills, spells,
   enchantments. The link client copies each message to Rynth.
2. Rynth reads them and sees that a buff is missing.
3. Rynth answers: "action `0x004A` (cast), this target, spell number N".
4. The link client hands that to the client's own send function. The client numbers it and
   sends it, as if the player had cast it.
5. The server replies. The link client copies the replies. Rynth sees that the buff landed.

No step depends on how the client draws, stores or animates anything.

## Adding it to a client

Take one file, depending on the client's language:

| Language | File |
|---|---|
| C++17, Windows | [clients/cpp/rynth_link.h](clients/cpp/rynth_link.h) ([example.cpp](clients/cpp/example.cpp) runs without a game) |
| C# (.NET 8 or newer) | [clients/dotnet/RynthLinkClient.cs](clients/dotnet/RynthLinkClient.cs) |
| TypeScript, in a browser | DreamWeave Web has its own (in its repo). A small reference one: [clients/web/rynth_link.ts](clients/web/rynth_link.ts), over a WebSocket to [tools/web-bridge](tools/web-bridge), and Rynth's windows for any web client: [rynth_panels.ts](clients/web/rynth_panels.ts) ([notes](clients/web/README.md)) |
| Anything else | A TCP socket and [SPEC.md](SPEC.md) |

Then connect it to the client in these places:

```text
client receives a server message    ->  link.ServerMessage(bytes)
player moves                        ->  link.Pose(...)
server clock syncs                  ->  link.ServerTime(...)
player types in chat                ->  if link.TryCommand(line): don't send it
once a frame                        ->  link.Poll()

Rynth asks SendAction(type, data)   ->  client.send_game_action(type, data)
Rynth asks Key(motion, down)        ->  client.hold_or_release(motion, down)
Rynth asks Print(text)              ->  client.chat.add(text)
```

Optional, capability `ui` (Rynth's windows over the game, see [SPEC.md](SPEC.md#panels-capability-ui)):

```text
Rynth sends UiTexture / UiFrame     ->  draw the triangles over the game
player moves / clicks / types       ->  link.UiMouseMove / UiMouseButton / UiWheel / UiKey / UiChar
panels on or off, or the area grows ->  link.UiView(width, height, scale, visible)
frame.wantMouse / wantKeyboard      ->  keep that input from the game
```

The client needs no ImGui and no plugin code: Rynth runs the plugins' ImGui itself and sends
the result. [clients/unreal](clients/unreal) has a reference renderer for Unreal Engine clients
(about 500 lines of Slate drawing and input capture), MIT like the rest.

The `client.` calls are the part that differs between clients. Then work through
[TESTS.md](TESTS.md).

## Running Rynth

`rynth-host` is RynthHost, Rynth's side. It is not in a release yet: build it from the `rynthhost`
branches of [RynthCore](https://github.com/tombohar/RynthCore/tree/rynthhost) and
[RynthSuite](https://github.com/tombohar/RynthSuite/tree/rynthhost), cloned side by side. RynthSuite's
branch has RynthAi's Meta, Loot Editor and Nav windows; RynthCore's `docs/HOST.md` says more. The
plugins are x64 managed builds (RynthNav is needed for Patrol and Hunt):

```powershell
git clone -b rynthhost https://github.com/tombohar/RynthCore.git
git clone -b rynthhost https://github.com/tombohar/RynthSuite.git
$x64 = '-p:PublishAot=false', '-p:NativeLib=', '-p:SelfContained=false', '-p:PlatformTarget=x64',
       '-p:RuntimeIdentifier=win-x64', '-p:Platforms=x64', '-p:GenerateRuntimeConfigurationFiles=false'
dotnet publish RynthSuite\Plugins\RynthCore.Plugin.RynthAi\RynthCore.Plugin.RynthAi.csproj -c Release @x64 -o plugins\RynthAi
dotnet publish RynthSuite\Plugins\RynthCore.Plugin.RynthNav\RynthCore.Plugin.RynthNav.csproj -c Release @x64 -o plugins\RynthNav
dotnet publish RynthCore\src\RynthCore.Adapter.Cli -c Release -o rynth-host
rynth-host\rynth-host --plugin plugins\RynthNav\RynthCore.Plugin.RynthNav.dll --plugin plugins\RynthAi\RynthCore.Plugin.RynthAi.dll
```

Start it before logging the character in.

The rest of the suite (RynthChat, RynthDefective, RynthInventory, RynthLua, RynthNet, RynthOracle,
RynthSort, RynthTracker, RynthVision) is built the same way and passed with `--optional-plugin`: it runs
only for a client that names it in HELLO's `plugins` (see [Optional plugins](SPEC.md#optional-plugins-proposed-05)).

## Why the list is short

RynthCore's headless host already runs RynthAi without the retail client. Its plugin
host asks its network session for 35 things:

| Count | What | With a link client |
|---|---|---|
| 21 | Use, cast, attack, move an item, wield, tell and so on (24 action types, listed in [SPEC.md](SPEC.md#action-types)) | One job: send this action. Rynth builds the bytes. |
| 5 | Movement key, autorun, stop, turn, jump | The link client uses the client's controls |
| 1 | The server's clock | The link client passes it on |
| 8 | World objects, chat, run speed, login state, timers | Rynth works these out itself |

Retail-client habits are already handled in Rynth's host, so a new client doesn't have
to copy them: "use" on a carried weapon becomes a wield, a weapon swap puts the old one
away first, and "use" on an item in an open corpse becomes a pickup.

## Where it will not work

"Every custom client" is too strong. A client qualifies only if:

- It talks to the server with the original AC messages, as anything playing on ACE does.
- Its maker lets the link client see incoming messages and send actions. A plugin sandbox
  may not allow that, so the link client may have to go into the client itself.
- It runs on Windows, for now. RynthAi is built for Windows.

## Proven and not proven

Proven offline, with a recorded ACE session standing in for the server:

- Rynth builds the same objects, player and spellbook from copied messages as the client
  that received them.
- Commands, game actions, chat, movement, selection, logout and relogin, and a dropped
  connection all work over the socket.
- Unedited RynthAi loads, takes `/ra start`, starts its buff cycle and has the client send
  identify, combat mode and item actions. It then waits for the server to answer, which a
  recording can't.
- The C++ header (x64 and x86) and the C# file both connect to the real program.
- Inside AC:Unreal (a few marked hooks and a plugin): unedited RynthAi enters the world with the
  character, prints its replies in the game's chat, turns the character and reads the heading
  back, and jumps and walks the way it faces.
- Rynth's windows: the real RynthAi Mini Remote is drawn by Rynth, sent as triangles and painted
  over AC:Unreal's game view, with its font, buttons, checkboxes and drop-downs. A pointer over
  it is Rynth's (the game doesn't get the click), unchanged pictures aren't resent, hiding it
  stops the stream, and a client that didn't ask for `ui` gets nothing. Rynth's test suite
  draws the same frames in software.
- Rynth's dashboard: Rynth reads RynthAi's window list, hosts the dashboard and a bar of
  buttons itself, and draws them into the same frames. Offline the dashboard is painted, opens
  by itself and closes through the plugin's own open/close call. Live use is not yet confirmed.

Proven live (2026-12-09, AC:Unreal on an ACE server): the character logged in, `/ra` commands
answered in the game's chat, and Rynth cast a buff (Blackmoor's Favor) over the socket.

Proven earlier, without a link client (2026-10-28): unedited RynthAi buffed, fought and looted
on the headless host against a local ACE server.

Not proven:

- A fight and loot over the socket against a live server (one buff is the only live result).
- That a client someone else wrote copes with actions it didn't start. This is the real bet.
- Rynth's windows in a live game: clicking, typing and dragging by hand. Offline, only the
  picture and the pointer capture are checked. The player's mouse and keys have not been tried.
- What panels don't show: the engine's own faces (meta and loot editors, chat), and plugin
  icons. Window positions are not remembered between runs of RynthHost.

## Next

1. AC:Unreal buffing, fighting and looting with unedited RynthAi on a live server.
2. A second, very different client, to find what the first one let us wrongly assume.
3. The 0.4 additions in SPEC.md (replay for late attach, action results): Rynth's side and the
   client files are built and tested offline; they still need a client that really uses them.

## Files

- [SPEC.md](SPEC.md): the protocol
- [TESTS.md](TESTS.md): what a link client has to pass
- [clients/](clients): the client side, ready to copy (C++, C#, TypeScript for browsers, an Unreal renderer)
- [tools/web-bridge](tools/web-bridge): WebSocket to TCP, for a browser client
- [LICENSE](LICENSE): MIT, for the protocol spec and the client files
