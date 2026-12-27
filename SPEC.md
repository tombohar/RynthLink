# RynthLink protocol, version 1 (draft 0.7)

Implemented by `rynth-host` (RynthHost, Rynth's side) and the files in `clients/`. Type numbers and layouts may
still change after the first real client.

Draft 0.4 adds three things, marked **Proposed 0.4**: late attach with replay, action
results, and a written session lifecycle. Rynth's side of the first two is built and tested
offline (`rynth-host`, and the client files in `clients/`); no client has used them against a
live server yet. Both are optional and gated by a capability, so the protocol number stays 1
and a client that ignores them works as in 0.3.

Draft 0.5 adds **optional plugins** (see Optional plugins, marked **Proposed 0.5**): Rynth always runs its
bot (RynthAi and RynthNav), and the rest of the Rynth suite runs only for a client that asks for it by name.
A client that asks for nothing works as in 0.4. It also adds **shapes in the world** (capability `draw3d`,
marked **Proposed 0.5**): Rynth sends the lines, rings and triangles its plugins draw in the world (route lines,
RynthVision's overlay) and the client sends its camera.

Draft 0.6 changes no frame. It writes down what a second, independent link client (the Dereth Network's
`rynth-dereth-bridge`, which vendors `RynthLinkClient.cs`) had to work out for itself, checked against
`rynth-host`'s source (RynthCore `rynthhost` 4a4c79a): the form `SERVER_MESSAGE` must have, what a client does
when it doesn't know the account yet, which actions are the player's own, how a client answers an action later,
what a replay should keep, two action types the table was missing, and what a slow renderer may skip. Marked
**Proposed 0.6** where it adds behaviour. The C# and C++ client files get the matching `ActionResult` call.

Draft 0.7 adds three optional frames, marked **Proposed 0.7**, for things the second link client could tell
Rynth that this protocol had no way to carry: the client's own chat lines (`client_chat`), whether the
character's body is busy (`body_state`) and the rectangles of Rynth's windows (`ui_rects`). **Rynth does not
use them yet**: a type it doesn't know is ignored, so a client may implement them early, but the client files
send them only once Rynth lists the name in HELLO_ACK's `features`, so they do nothing until Rynth is built to
read them. Nothing existing changes.

## Roles

- **Client:** the game. It owns the server connection, login, movement and drawing.
- **Link client:** code in the client that speaks this protocol.
- **Rynth:** a separate program that owns the bot and its own picture of the world.

One connection per game session. Several clients on one PC means one connection each.

## Connection

- TCP on `127.0.0.1` only. Rynth listens, the link client connects.
- Rynth writes `{"port":N,"token":"..."}` to `%LOCALAPPDATA%\RynthCore\link.json` and
  removes it when it stops.
- A frame is `u32 length`, `u8 type`, body. Length counts the type and body.
  Integers and floats are little-endian. Largest frame: 16 MiB.
- A client that cannot open a TCP socket (a browser) sends the same frames over a WebSocket, one binary
  message per chunk of the stream, to a bridge on `127.0.0.1` that forwards them to Rynth. The bridge adds the
  token and checks the page's `Origin`: see `clients/web` and `tools/web-bridge`. Nothing else changes.
- Neither side may queue without bound: the client files close the connection when more than 32 MiB is waiting
  to be sent, and a client that falls behind reading should do the same, then treat it as a lost connection.
- The first frame must be `HELLO` with the token, within 5 seconds and under 64 KiB.
  Otherwise Rynth closes the connection.
- Connect before the character enters the world. Connected later, Rynth has missed the
  login and asks the player to log out and in again, unless the client can send a replay
  (see Late attach).
- Never forward the login request or anything else that holds the password.
- The token keeps other users and other programs off the socket: they can connect to the
  port but cannot say hello. It does not protect against another program running as the
  same user, which can read the token file and could drive the character with or without
  Rynth. A named pipe would not change that.
- No Rynth running is normal: the client carries on without it. A Rynth that was killed
  leaves its port file behind, so don't let the game wait on a connect that isn't answered.

## Client to Rynth

| Type | Name | Body | Required |
|---|---|---|---|
| `0x01` | HELLO | JSON | yes |
| `0x02` | SERVER_MESSAGE | A whole game message, opcode first | yes |
| `0x03` | POSE | `u32 cell`, `f32 x y z`, `f32 qw qx qy qz`, `u8 onGround` | yes |
| `0x04` | SERVER_TIME | `f64` server time | yes |
| `0x05` | COMMAND | UTF-8 chat line the player typed | yes |
| `0x06` | OWN_ACTION | `u32 actionType`, payload | if the client can |
| `0x07` | SELECTION | `u32 objectId`, 0 for none | no |
| `0x08` | UI_VIEW | `f32 width height scale`, `u8 visible` | `ui` |
| `0x09` | UI_INPUT | events (see Panels) | `ui` |
| `0x0A` | REPLAY_BEGIN | empty (proposed 0.4) | `replay` |
| `0x0B` | REPLAY_END | empty (proposed 0.4) | `replay` |
| `0x0C` | ACTION_RESULT | `u32 id`, `u8 status`, `u32 code` (proposed 0.4) | `action_results` |
| `0x0E` | CLIENT_CHAT | `u32 chatType`, UTF-8 text (proposed 0.7) | `client_chat` |
| `0x0F` | BODY_STATE | `u8 busy` (proposed 0.7) | `body_state` |
| `0x0D` | CAMERA | `u32 landblock`, `f32` x 16 view-projection, `f32 width height` (proposed 0.5) | `draw3d` |

```json
{"protocol":1, "token":"...", "client":"ExampleClient 0.3", "account":"name",
 "datDir":"C:\\...", "capabilities":["move","jump","select","own_actions"]}
```

- **account:** the account name, never the password. Plugins see it as the account name, and Rynth keys a
  player's `/rynth off NAME` choices by it. It is optional: without one Rynth uses the name `adapter`, so every
  such client shares one set of choices. HELLO cannot be sent again, so a client that learns the account at
  login (a web client, a launcher) connects once it knows it, still before the character enters the world,
  keeps the messages it has seen meanwhile, and sends them after HELLO. Waiting a bounded time (the other
  bridge waits up to 60 s) and then going without is fine (proposed 0.6).
- **datDir:** where the client's dat files are, for spells, terrain and walls. Rynth opens
  them for reading, so the client must not hold them exclusively.
- **plugins** (optional, proposed 0.5): the optional plugins to run for this character, by
  name, for example `["RynthSort","RynthTracker"]`. Leave it out for only the ones Rynth always
  runs. See Optional plugins.
- **SERVER_MESSAGE:** after decryption and reassembly, in the order the server meant,
  copied **before** the client handles it, including ones the client ignores. Send them
  all from the start of the session, character list included. **Form (proposed 0.6):** exactly what the server
  sent, and Rynth needs a game event in its ordered envelope: `u32 0xF7B0`, `u32 object` (the player),
  `u32 sequence`, `u32 event type`, then the event's bytes. A client whose own message feed hands over an event
  without the envelope (the other bridge's feed does for the player description, event `0x0013`) wraps it
  itself: `0xF7B0`, the player's id, a sequence of 0 (`rynth-host` reads the sequence and uses it for nothing),
  then the event type and bytes. Messages of their own, `0xF000` and above and a few below (the property,
  skill, attribute and vital updates, speech and emotes, stack sizes, removals), are not events and are sent
  as they are. Never send something the client composed.
- **POSE:** the position the client already reports to the server, plus a ground flag.
  Send at least 10 times a second while it changes, and once a second when it doesn't.
- **SERVER_TIME:** at each clock sync, or about once a second. It comes in the packet
  header, not in a game message, and enchantment timers need it.
- **COMMAND:** only lines whose first word Rynth listed in `HELLO_ACK`. The client does
  not send those to the server. Neither does Rynth: it prints a notice if no plugin
  takes one.
- **OWN_ACTION:** actions the client sends for the player. Without these, Rynth can
  miscount whether the character is busy. **Not the ones Rynth asked for (proposed 0.6):** when the client
  sends an action because of `SEND_ACTION` or `SEND_ACTION_TRACKED`, it must not also report it as
  `OWN_ACTION`, or Rynth counts it twice. A client that sees every action it sends in one place keeps, per
  kind of action, a count of the ones it was asked for and owes, takes one off when it sees that kind go out,
  forgets any older than about 15 s (a refused or unsent one never goes out), and reports only the rest.

## Rynth to client

| Type | Name | Body | Capability |
|---|---|---|---|
| `0x81` | HELLO_ACK | JSON: `protocol`, `commandPrefixes`, `features` (proposed 0.4), `plugins` and `optionalPlugins` (proposed 0.5) | required |
| `0x82` | SEND_ACTION | `u32 actionType`, payload | required |
| `0x83` | PRINT | `u32 chatType`, UTF-8 text | required |
| `0x84` | SEND_ACTION_TRACKED | `u32 id`, `u32 actionType`, payload (proposed 0.4) | `action_results` |
| `0x90` | KEY | `u32 motion`, `u8 down`, `u8 run` | `move` |
| `0x91` | AUTORUN | `u8 on` | `move` |
| `0x92` | STOP | empty | `move` |
| `0x93` | FACE | `f32` degrees, 0 = north, clockwise | `move` |
| `0x94` | JUMP | `f32 extent` (0 to 1), `f32 vx vy vz` | `jump` |
| `0xA0` | SELECT | `u32 objectId` | `select` |
| `0xB0` | UI_TEXTURE | `u64 id`, `u8 op`, then for a set `u16 w h` and RGBA bytes | `ui` |
| `0xB1` | UI_FRAME | draw data (see Panels) | `ui` |
| `0xB2` | UI_RECTS | `u32 seq`, `u32 count`, then `count` x `f32 x0 y0 x1 y1` (proposed 0.7) | `ui_rects` |
| `0xC0` | DRAW3D | `u32 landblock`, `u32 count`, shapes (see Shapes in the world; proposed 0.5) | `draw3d` |

Ignore a type you don't know.

**JUMP:** `vx vy vz` are in the character's own frame, as in the server's Jump action:
x to its right, y ahead, z up. Rynth's jumps only ever come from keys a player could hold:
`vy` above 0 is forward and below 0 backward, `vx` above 0 is a sidestep right and below 0
left, and 0 is neither. `vx vy` are the speeds those keys give (a forward speed of at most
3.12, or 2.03 backward, means walking), and `vz` is the rise the Jump skill gives at that
`extent`. A client doesn't have to reproduce the numbers: hold the matching motions, charge
to `extent` and release. The client's own speeds and height are the truth.

**SEND_ACTION:** the client wraps it as game message `0xF7B1` (`u32 sequence`,
`u32 actionType`, payload) with its **own** sequence counter. The link client does not need
to understand the payload. [Action types](#action-types) lists every type Rynth sends.

**KEY** values are AC's own motion commands:

| Motion | Value |
|---|---|
| Forward | `0x45000005` |
| Run forward | `0x44000007` |
| Backward | `0x45000006` |
| Turn right / left | `0x6500000D` / `0x6500000E` |
| Sidestep right / left | `0x6500000F` / `0x65000010` |
| Ready (stop forward) | `0x41000003` |

## Action types

Every type Rynth sends in `SEND_ACTION` and `SEND_ACTION_TRACKED`. Rynth adds a type only
with a new draft of this spec, so a client may refuse any other (with `action_results`, as
refused). Movement, jumps, position and login never come this way: they are the `KEY` to
`JUMP` frames, or the client's own business.

That makes 24. Vendor, trade and skill-training actions are not sent yet (RynthHost has those plugin calls
empty, see Open questions); when it sends them they get types here first. The other bridge's `GameActions.cs`
already reads several, and is a ready starting point for their payloads.

Numbers are little-endian. `str` is the game's string: a `u16` length, the Latin-1 bytes,
then zero bytes until the length field and text together fill a multiple of 4 bytes.

| Type | Action | Payload |
|---|---|---|
| `0x0008` | Melee attack | `u32 target`, `u32 height` (1 high, 2 medium, 3 low), `f32 power` 0 to 1 |
| `0x000A` | Missile attack | `u32 target`, `u32 height`, `f32 accuracy` 0 to 1 |
| `0x0015` | Talk (local chat or an @command) | `str text` |
| `0x0019` | Put item in container | `u32 item`, `u32 container`, `i32 placement` |
| `0x001A` | Get and wield | `u32 item`, `u32 equipMask` |
| `0x001B` | Drop item (proposed 0.6: `rynth-host` sends it, the table missed it) | `u32 item` |
| `0x0035` | Use with target | `u32 source`, `u32 target` |
| `0x0036` | Use | `u32 object` |
| `0x0048` | Cast, untargeted | `u32 spell` |
| `0x004A` | Cast, targeted | `u32 target`, `u32 spell` |
| `0x0053` | Change combat mode | `u32 mode` (1 peace, 2 melee, 4 missile, 8 magic) |
| `0x0054` | Merge stacks | `u32 from`, `u32 to`, `i32 amount` |
| `0x0055` | Split stack to container | `u32 stack`, `u32 container`, `i32 placement`, `i32 amount` |
| `0x0063` | Teleport to lifestone (proposed 0.6: as above) | empty |
| `0x005D` | Tell | `str message`, `str targetName` |
| `0x00C8` | Identify (appraise) | `u32 object` |
| `0x00CD` | Give | `u32 target`, `u32 item`, `i32 amount` |
| `0x0195` | Stop viewing contents | `u32 container` |
| `0x01B7` | Cancel attack | empty |
| `0x01BF` | Query health | `u32 object` |
| `0x01DF` | Emote | `str text` |
| `0x01E1` | Soul emote (`/me`) | `str text` |
| `0x0275` | Answer a confirmation | `u32 type`, `u32 context`, `u32 accept` (1 yes, 0 no) |
| `0x027D` | Salvage | `u32 tool`, `u32 count`, then `count` × `u32 item` |

## Panels (capability `ui`)

Rynth's plugins draw their windows with ImGui. Rynth runs that ImGui itself and sends
the result, so a client needs no ImGui and no plugin code: it draws triangles and sends
the player's input back. Nothing is sent until the client says the panels are visible.

**UI_VIEW:** the area the windows cover, in pixels (`width`, `height`), a DPI `scale`
(1 = 96 dpi) and `visible`. Send it when the player turns panels on or off, and when the
area changes size. While `visible` is 0 Rynth draws and sends nothing.

**UI_INPUT:** a list of events, each a kind byte and its payload. Coordinates are pixels
from the top left of the area.

| Kind | Event | Payload |
|---|---|---|
| 1 | mouse position | `f32 x y` |
| 2 | mouse button | `u8 button` (0 left, 1 right, 2 middle), `u8 down` |
| 3 | wheel | `f32 dx dy` |
| 4 | key | `u16 virtual-key`, `u8 down` (Windows virtual-key codes) |
| 5 | character | `u32 codepoint` (text, not keys) |
| 6 | focus lost | none (releases every key and button) |

**UI_TEXTURE:** `op` 1 sets texture `id` (`u16 width`, `u16 height`, then RGBA, 8 bits each,
straight alpha), `op` 0 deletes it. The font atlas is id 1 and arrives before the first
frame that uses it. Draw with bilinear filtering, clamped, and alpha blending
(source alpha, one minus source alpha).

**UI_FRAME:** `u32 seq`, `u8 flags`, `u32 listCount`, then per list `u32 vertices`,
`u32 indices`, `u32 commands`, the vertices, the indices (`u16`), and the commands. A list's
commands together draw no more indices than it has; a client may refuse a picture that does.

- **flags:** 1 = a Rynth window is under the pointer, 2 = a text box or window has the
  keyboard, 4 = typed characters are wanted. When bit 1 is set the client keeps the click
  and the wheel from the game; when bit 2 is set it keeps keys from the game. Take a
  press and its release together: if the press went to Rynth, so does the release.
- **vertex (20 bytes):** `f32 x y u v`, then `u8 r g b a`, straight alpha, not premultiplied.
- **command (36 bytes):** `f32 clipX0 clipY0 clipX1 clipY1`, `u64 texture`, `u32 vertexOffset`,
  `u32 indexOffset`, `u32 elementCount`. Draw `elementCount` indices starting at
  `indexOffset`, adding `vertexOffset` to each, with the clip as a scissor.
- A frame equal to the last one is not sent: keep drawing the previous one. Frames come
  at most about 30 times a second. Each frame is complete, so a renderer that falls behind draws only the
  newest and skips the ones between (proposed 0.6). Never skip a `UI_TEXTURE`: those are changes, not pictures.

Toggle it from the client however it likes (the AC:Unreal client uses `/rui`). Rynth's own
windows are opened with Rynth's own commands, for example `/ra remote show`, and from a
small bar of buttons Rynth draws itself. A plugin's dashboard-style windows (RynthAi's
dashboard) are listed in its manifest and hosted by Rynth, so they need nothing more from the
client: they are more triangles in the same frames.

Not there yet: the engine's own faces (meta and loot editors, chat) are not plugin code and
do not appear, and plugin icons are not sent (Rynth could decode them from the dat files
named in HELLO).

Known limits:
- `rynth-host` bakes its font at the client's `scale` and sends it as one `UI_TEXTURE`. Above a scale of about 1.25
  that is more than the 16 MiB a frame may hold, and today's `rynth-host` then drops the link. Until it stays inside
  the limit by itself, ask for at most 1.25 and stretch the picture on a sharper display.
- A text box keeps the keyboard until it sees a click elsewhere. When a press goes to the game while bit 2 is set,
  send Rynth that press and its release as well (it lands on nothing), or the player can't type to the game again.
- `UI_FRAME` carries the capture flags only. A client that needs to know each window's
  rectangle can hit-test the triangles it last received; a per-window rectangle list is the
  next addition if clicks at window edges misroute.

## Things only the client knows (proposed 0.7)

Each is gated twice: the client lists the capability in HELLO, and sends only after Rynth lists the same name
in HELLO_ACK's `features`. Rynth lists none of them yet.

- **`client_chat`, CLIENT_CHAT:** a line the client itself put in the chat window that did not come from a
  server message: its own refusals and notices ("you are too far away", "you can't do that now"). Rynth then
  sees what the player saw, which the server's messages don't carry. `chatType` is the game's chat type
  number. Never send a line that arrived as a server message (Rynth reads those from `SERVER_MESSAGE`), and
  never one Rynth printed with `PRINT`.
- **`body_state`, BODY_STATE:** `busy` is 1 while the character's body is in a motion the client won't start
  an action over (a cast, an attack swing, a stance change) and 0 when it is free. Send it when it changes, and
  once when the session starts. Rynth can then hold an action until the body is free, instead of sending it and
  being told "You're too busy" (`0x001D`).
- **`ui_rects`, UI_RECTS (Rynth to client):** with `ui`, the rectangle of each of Rynth's windows, in the same
  pixels as UI_VIEW, front window last, sent when they change and before the UI_FRAME they belong to. A client
  that hit-tests a click against the triangles can use it instead; this replaces the "per-window rectangle
  list" that Panels called the next addition.

Not specified, because no Rynth plugin would read them: the game's own pages and shortcuts, the radar's place and
the world's light. They stay the client's business.

## Late attach (capability `replay`, proposed 0.4)

A client that connects after the character is in the world can send what Rynth missed, so
Rynth rebuilds its state instead of asking for a relog.

- Send `REPLAY_BEGIN`, then the server's messages from the history as ordinary
  `SERVER_MESSAGE` frames (and `POSE` and `SERVER_TIME` if useful), in their original
  order, then `REPLAY_END`, then live traffic as usual.
- Only the server's messages are needed. Records of what the client sent (entering the
  world, actions, combat mode) can be dropped: Rynth builds its state from the server's
  messages alone, takes the character as in the world when it sees `PlayerCreate`
  (`0xF746`), reads combat mode from the player's properties, and ignores `OWN_ACTION`
  between the markers. Never send a client record as `SERVER_MESSAGE`.
- Between the markers Rynth builds its world from the messages but delivers no events to
  plugins: no chat lines, no object-created events for old history. At `REPLAY_END` it
  treats the character as just logged in.
- What to keep is the client's choice. It needs the records that define the current state:
  the character list and the world-entry records, and the latest update of each kind for
  each object still present. Chat is history, not state, and can be left out. A record the
  client doesn't understand should be kept.
- Rynth lists `"replay"` in the `features` of `HELLO_ACK` when it accepts replays. A client
  sends markers only after seeing it.
- Without `replay`, behaviour is as in 0.3: a late connection asks for a relog.
- Each client that wants this keeps its own log. Rynth can't: it only sees messages from
  the moment it connects.
- **A strategy that works (proposed 0.6; the other bridge's `History.cs`):** the character list (`0xF658`) starts
  a session, so clear the log when it arrives; keep every message after it in order, except that an object's
  position update (`0xF748`) replaces that object's earlier one; give the log a byte bound (that bridge: 64 MiB)
  and when it passes the bound drop the log and take the relog fallback until the next login. Replay again
  whenever Rynth is reached with the character in the world: not only on the first connection, but after
  `rynth-host` restarts, since each connection has its own state. It keeps chat too, which costs space and
  nothing else, since Rynth delivers no events between the markers.

## Action results (capability `action_results`, proposed 0.4)

Lets the client say "I didn't start that", which Rynth otherwise can't see.

- When the client lists `action_results` and Rynth lists `"action_results"` in `features`,
  Rynth sends `SEND_ACTION_TRACKED` instead of `SEND_ACTION`: a `u32 id` first, then the
  same type and payload. The client answers with `ACTION_RESULT` carrying that id.
- **status:** 0 accepted (it was sent to the server), 1 busy (the client won't start it
  now), 2 refused (it can't be done: no such item, out of range and the like), 3 failed to
  send.
- **code:** an AC error code if one fits, otherwise 0.
- The server's own answer (use done, error) still arrives as a `SERVER_MESSAGE`. A result is
  only the client's own outcome.
- **Answering later (proposed 0.6):** the client may take as long as it needs, and answer with `ACTION_RESULT`
  for the same `id` after its own call has returned, for an action it queued and could not start. Rynth
  forgets an id once it has numbered 256 more actions, so answer promptly. The client files return
  `ActionStatus.Pending` from `SendActionTracked(id, ...)` (C#) or `SendActionTrackedId` (C++) to send nothing
  yet, and later call `ActionResult(id, status, code)`. Without this a client whose action failed after it
  was queued could not say so.
- A plugin's call returns as soon as the action is handed over, so a busy, refused or failed
  result reaches Rynth a moment later. Rynth then takes back the busy count it added for a use
  or a cast, since no use-done will come for it, and records the code as the last error, as if
  the server had sent it. A busy with code 0 is recorded as AC's "You're too busy"
  (`0x001D`), so a plugin that retries on that error retries here.
- A client may skip results for actions it doesn't track. Rynth never waits for one.
- The client may turn the action type and payload into its own typed operations. The payload
  layout is the server's.

## Optional plugins (proposed 0.5)

Rynth is a suite: RynthAi and RynthNav (the bot) and further plugins such as RynthSort, RynthTracker,
RynthInventory or RynthLua. Rynth always runs the bot; every other plugin runs only for a client that asks
for it. Whoever makes the client decides what it offers (for example per server), so no server gets a plugin
its client didn't ask for.

- The client lists the plugins it wants in HELLO's `plugins`. Names are matched in any case.
- HELLO_ACK's `plugins` lists what runs for this client, the always-run ones included. `optionalPlugins` lists
  what this Rynth could also run if asked, so a client can offer its players a choice.
- A plugin that needs something from the client runs only when the client lists that capability. Rynth
  leaves it out otherwise and logs why. RynthVision, for example, needs `draw3d`.
- A name this Rynth doesn't have is ignored and logged.
- The choice is made at HELLO and holds for the connection. To change it, connect again.
- The player can take a plugin away: `/rynth` lists the client's plugins, `/rynth off NAME` stops one for that
  account at once and at later connections, `/rynth on NAME` brings it back. `commandPrefixes` includes
  `/rynth`, so a client passes these lines on like any other Rynth command.

```json
{"protocol":1, "token":"...", "client":"ExampleClient 0.5", "account":"name", "datDir":"C:\\...",
 "capabilities":["move","jump","ui"], "plugins":["RynthSort","RynthTracker"]}
```

A Rynth from before 0.5 ignores `plugins` and runs the same plugins for every client.

## Shapes in the world (capability `draw3d`, proposed 0.5)

Rynth's plugins draw in the world: RynthAi's route lines and rings, RynthVision's unclimbable slopes and
water. A client that offers `draw3d` draws them in its own 3D scene and tells Rynth where its camera is.

**Frame.** Points are in one landblock's frame, D3D axes: X east, Y up, Z north, in metres from the
landblock's south-west corner. A landblock is written `0xXXYY0000` (XX east-west, YY north-south, a cell's
high 16 bits); each is 192 m on a side.

**DRAW3D** (Rynth to client) is everything to draw now and replaces the last one: `u32 landblock` (the
player's, which the points are relative to; 0 when empty), `u32 count`, then `count` shapes, each `u8 kind`,
`u32 colour` (0xAARRGGBB), then floats:

| Kind | Shape | Floats |
|---|---|---|
| 1 | Line | `x1 y1 z1 x2 y2 z2 thickness` |
| 2 | Ring | `x y z radius thickness height`: a flat band on the ground with a wall of that height |
| 3 | Triangle | `x1 y1 z1 x2 y2 z2 x3 y3 z3`, filled |

Rynth sends it only when the shapes change; an empty one (count 0) clears them. At most 256 rings, 512
lines and 8192 triangles. A client that meets a kind it doesn't know stops reading that DRAW3D there.

**CAMERA** (client to Rynth): `u32 landblock` (the landblock the matrix is relative to; a cell is fine),
the view-projection matrix for row vectors (clip = [x y z 1] x M, 16 floats row by row, clip depth 0 to w),
and the view's width and height in pixels. Send it when it changes. Rynth uses it to put its windows' labels
over things in the world (WorldToScreen); without it those labels don't show.

## What stays the client's job

- Login, character select and `LoginComplete`.
- Walking to a target when the server asks for it.
- Reporting its position to the server as usual.
- **Releasing every key Rynth held** if the connection drops or the player teleports.
  The files in `clients/` do the first; call `ReleaseKeys` (C++) for the second.

## Session lifecycle

How 0.3 behaves, written down:

- **One connection per game session**, meaning one client process. Rynth keeps listening for
  more. Each connection has its own plugin host and its own state. `HELLO` is sent once.
- **Who starts Rynth:** the player, for now. A client may start it at login. The protocol
  doesn't change.
- **Logging out:** stay connected. When Rynth sees the character return to the character
  list after being in the world, it reloads its plugins and waits for the next login. A
  character switch is the same.
- **Connection lost or closed by Rynth:** the client releases every key Rynth held, keeps
  playing, and may try again later, not in a tight loop. Reconnecting in the world is a late
  attach: with `replay` the client sends its history, without it Rynth asks for a relog.
- **The client exits or crashes:** Rynth ends that session and keeps listening.
- **Rynth was killed:** the port file may remain. A client must not wait on a connect that
  isn't answered.

## What each capability unlocks

| Capability | Adds |
|---|---|
| none (required frames only) | Buffing, vitals, fighting and looting what is in reach, metas that don't move |
| `move` | Routes, approaching, kiting |
| `jump` | Routes with jumps |
| `select` | Rynth and the player share a target |
| `ui` | Rynth's own windows (RynthAi's Mini Remote and the like) over the game |
| `own_actions` | Safer play alongside the bot |
| `replay` | Connecting after world entry, or after a Rynth restart, without a relog (proposed 0.4) |
| `action_results` | Rynth learns when the client won't start an action (proposed 0.4) |
| `draw3d` | Route lines and rings in the world, RynthVision's overlay, labels over things (proposed 0.5) |
| `client_chat` | Rynth sees the client's own refusals and notices (proposed 0.7, not used yet) |
| `body_state` | Rynth holds an action while the body is busy, instead of being told "too busy" (proposed 0.7, not used yet) |
| `ui_rects` | Each Rynth window's rectangle, for hit-testing (proposed 0.7, not used yet) |

Without `move` or `jump`, plugins are told those calls failed.

## Open questions

1. `replay` (see Late attach) is built on Rynth's side, but no client has sent a real history
   yet. The other bridge keeps a history by the strategy above, but nobody has run it against `rynth-host`
   either, so whether the guidance is enough will still show when one does.
2. How do clients react to actions they didn't start, such as pending item moves?

Some RynthAi features don't work in a linked client yet, for reasons on Rynth's side rather
than in this protocol: about 34 plugin functions RynthAi calls are still empty in RynthHost
(first count, including vendor, trade and world markers), and RynthAi still reads the retail
client's memory for the fellowship and the game clock. That is RynthHost's work; a client
maker has nothing to do for it.
3. What does `thickness` in a DRAW3D line or ring mean: the full width, or half of it? SPEC.md doesn't say and
   renderers may read it differently.
4. The three frames in Things only the client knows are specified from what the other design's host offers, not
   from a Rynth that reads them. Whether Rynth wants them in this form, or at all, is its call.
