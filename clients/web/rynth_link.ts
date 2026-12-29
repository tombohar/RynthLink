// ============================================================================
//  rynth_link.ts - the RynthLink protocol, client side, for a browser client.
//
//  MIT, like the rest of clients/. One file, no dependencies: it needs only a
//  global WebSocket (a page, a Web Worker, or Node 22+).
//
//  A browser cannot open the TCP socket SPEC.md describes, so this speaks the
//  same frames over a WebSocket to a local bridge (tools/web-bridge) that
//  forwards them to rynth-host. The bridge also adds the token, so the page
//  never needs link.json.
//
//  Use: create a RynthLink with the two required callbacks, call connect()
//  BEFORE the character logs in, then
//
//    server message arrives  ->  link.serverMessage(bytes)       (before handling it)
//    position reported       ->  link.pose(cell, x, y, z, qw, qx, qy, qz, onGround)
//    server clock syncs      ->  link.serverTime(seconds)
//    player types a line     ->  if (link.tryCommand(line)) don't send it
//
//  Required callbacks: sendAction(type, payload) and print(chatType, text).
//  Without `move` callbacks Rynth is told movement calls failed (SPEC.md).
// ============================================================================

export const Protocol = 1;
const MAX_FRAME = 16 * 1024 * 1024;

/** Frame types, SPEC.md. */
export const Frame = {
  // client to Rynth
  Hello: 0x01, ServerMessage: 0x02, Pose: 0x03, ServerTime: 0x04, Command: 0x05, OwnAction: 0x06,
  Selection: 0x07, ReplayBegin: 0x0a, ReplayEnd: 0x0b, ActionResult: 0x0c, ClientChat: 0x0e, BodyState: 0x0f,
  // Rynth to client
  HelloAck: 0x81, SendAction: 0x82, Print: 0x83, SendActionTracked: 0x84,
  Key: 0x90, AutoRun: 0x91, Stop: 0x92, Face: 0x93, Jump: 0x94, Select: 0xa0, UiTexture: 0xb0, UiFrame: 0xb1,
} as const;

/** What became of an action Rynth asked for (ACTION_RESULT's status). `Pending` is never sent: see sendActionTracked. */
export const ActionStatus = { Accepted: 0, Busy: 1, Refused: 2, FailedToSend: 3, Pending: 255 } as const;
export type ActionStatusValue = (typeof ActionStatus)[keyof typeof ActionStatus];

export type LinkState = 'idle' | 'connecting' | 'open' | 'ready' | 'closed';

export interface RynthLinkOptions {
  /** The bridge, e.g. ws://127.0.0.1:9191 */
  url: string;
  /** Shown to the player and in Rynth's log, e.g. "DreamWeave Web 0.1". */
  client: string;
  /** The account name, never the password. A function is read when the link connects, for a client that learns it at login. */
  account: string | (() => string);
  /** Where the game's dat files are, when the page knows (a browser usually doesn't: the bridge's `--dat-dir` fills it in). */
  datDir?: string;
  /** Capabilities from SPEC.md. `move` is added automatically when the key callbacks are given. */
  capabilities?: string[];
  /** Optional plugins to ask for, by name (SPEC.md, Optional plugins). */
  plugins?: string[];
  /** Send this game action as the player would. The client numbers it with its own sequence. */
  sendAction(actionType: number, payload: Uint8Array): void;
  /**
   * Optional, and it makes the link offer `action_results`: like sendAction, but say what became of the action.
   * Return a status now, or ActionStatus.Pending and call link.actionResult(id, ...) once you know (Rynth forgets
   * an id after it has numbered 256 more actions, so be prompt). Without it, sendAction is used and Rynth is
   * never told a refusal.
   */
  sendActionTracked?(id: number, actionType: number, payload: Uint8Array): { status: ActionStatusValue; code?: number };
  /** Show this text in the game's chat. */
  print(chatType: number, text: string): void;
  /** Optional movement: hold or release a motion command (SPEC.md KEY values). */
  key?(motion: number, down: boolean, run: boolean): void;
  autorun?(on: boolean): void;
  stop?(): void;
  face?(degrees: number): void;
  /** Rynth's JUMP: `extent` 0 to 1, and the velocity in the body's frame (x right, y ahead, z up). Adds the `jump` capability. */
  jump?(extent: number, vx: number, vy: number, vz: number): void;
  /** Rynth's own windows, normally a RynthPanels (rynth_panels.ts). Adds the `ui` capability. */
  ui?: RynthUi;
  /** Connection state changes, for a status line. */
  onState?(state: LinkState, detail?: string): void;
  /** Used for tests; defaults to the global WebSocket. */
  webSocket?: new (url: string) => WebSocketLike;
}

/** What draws Rynth's windows (SPEC.md, Panels). RynthPanels in rynth_panels.ts is one. */
export interface RynthUi {
  /** Rynth has answered HELLO; `send` sends it one frame (UI_VIEW, UI_INPUT). */
  connected(send: (type: number, body: Uint8Array) => void): void;
  /** A UI_TEXTURE or UI_FRAME. */
  receive(type: number, body: Uint8Array): void;
  disconnected(): void;
}

/** The part of WebSocket this file uses. */
export interface WebSocketLike {
  binaryType: string;
  readyState: number;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  send(data: Uint8Array): void;
  close(): void;
}

const OPEN = 1;
/** Server messages kept while the socket is still opening. The session's start must not be lost. */
const MAX_QUEUED_BYTES = 8 * 1024 * 1024;

export class RynthLink {
  state: LinkState = 'idle';
  commandPrefixes: string[] = [];
  features: string[] = [];
  plugins: string[] = [];
  optionalPlugins: string[] = [];

  private ws: WebSocketLike | null = null;
  private queue: Uint8Array[] = [];
  private queuedBytes = 0;
  private rx = new Uint8Array(0);
  private rxLength = 0;
  private heldKeys = new Set<number>();
  private autoRunning = false;

  constructor(private readonly o: RynthLinkOptions) {}

  get ready(): boolean { return this.state === 'ready'; }

  /** Connect, once, before the character enters the world. Does nothing if already connecting or open. */
  connect(): void {
    if (this.ws && this.state !== 'closed') return;
    const Ctor = this.o.webSocket ?? (globalThis as unknown as { WebSocket: new (url: string) => WebSocketLike }).WebSocket;
    this.setState('connecting');
    let ws: WebSocketLike;
    try { ws = new Ctor(this.o.url); } catch (e) { this.setState('closed', String(e)); return; }
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onopen = () => {
      this.setState('open');
      this.sendHello();
      for (const f of this.queue) ws.send(f);
      this.queue = []; this.queuedBytes = 0;
    };
    ws.onmessage = (ev) => this.receive(ev.data);
    ws.onclose = () => this.closed();
    ws.onerror = () => { /* onclose follows; nothing to add */ };
  }

  /** Hang up. Releases any key Rynth was holding. */
  close(): void {
    const ws = this.ws;
    this.ws = null;
    try { ws?.close(); } catch { /* already gone */ }
    this.closed();
  }

  // ── client to Rynth ───────────────────────────────────────────────────────

  /** One whole game message, opcode first, after decryption and reassembly, BEFORE the client handles it. */
  serverMessage(message: Uint8Array): void { this.send(Frame.ServerMessage, message); }

  pose(cell: number, x: number, y: number, z: number, qw: number, qx: number, qy: number, qz: number, onGround = true): void {
    const b = new Uint8Array(33);
    const v = new DataView(b.buffer);
    v.setUint32(0, cell >>> 0, true);
    v.setFloat32(4, x, true); v.setFloat32(8, y, true); v.setFloat32(12, z, true);
    v.setFloat32(16, qw, true); v.setFloat32(20, qx, true); v.setFloat32(24, qy, true); v.setFloat32(28, qz, true);
    b[32] = onGround ? 1 : 0;
    this.send(Frame.Pose, b);
  }

  serverTime(seconds: number): void {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setFloat64(0, seconds, true);
    this.send(Frame.ServerTime, b);
  }

  /** The player's selection changed (0 for none). Needs the `select` capability. */
  selection(objectId: number): void {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, objectId >>> 0, true);
    this.send(Frame.Selection, b);
  }

  /**
   * A line the player typed. True when its first word is one Rynth listed, so it was passed on and the client
   * must not send it to the server. False (also while Rynth is not connected) means: treat it as ordinary chat.
   */
  tryCommand(line: string): boolean {
    if (this.state !== 'ready') return false;
    const first = line.trimStart().split(/\s/, 1)[0]?.toLowerCase() ?? '';
    if (!first || !this.commandPrefixes.some((p) => p.toLowerCase() === first)) return false;
    this.send(Frame.Command, new TextEncoder().encode(line));
    return true;
  }

  /**
   * A line the client itself put in the chat window that did not come from a server message (its own refusals
   * and notices; proposed 0.7). Sends nothing unless you offered `client_chat` and this Rynth lists it in its features.
   */
  clientChat(chatType: number, text: string): void {
    if (!this.canSend('client_chat')) return;
    const t = new TextEncoder().encode(text);
    const b = new Uint8Array(4 + t.length);
    new DataView(b.buffer).setUint32(0, chatType >>> 0, true);
    b.set(t, 4);
    this.send(Frame.ClientChat, b);
  }

  private busy = -1;

  /** Whether the character's body is in a motion you won't start an action over (proposed 0.7). Repeats are dropped; needs `body_state`. */
  bodyBusy(busy: boolean): void {
    if ((busy ? 1 : 0) === this.busy || !this.canSend('body_state')) return;
    this.busy = busy ? 1 : 0;
    this.send(Frame.BodyState, Uint8Array.of(this.busy));
  }

  private canSend(feature: string): boolean {
    return this.state === 'ready' && (this.o.capabilities ?? []).includes(feature) && this.features.includes(feature);
  }

  /** What became of the action Rynth numbered `id` (capability `action_results`). Pending is ignored. */
  actionResult(id: number, status: ActionStatusValue, code = 0): void {
    if (status === ActionStatus.Pending) return;
    const b = new Uint8Array(9);
    const v = new DataView(b.buffer);
    v.setUint32(0, id >>> 0, true); b[4] = status; v.setUint32(5, code >>> 0, true);
    this.send(Frame.ActionResult, b);
  }

  /**
   * An action the client itself sent for the player (capability `own_actions`). Do NOT report one Rynth asked for:
   * keep a small count per action kind of the ones you were asked to send, and skip those (SPEC.md, OWN_ACTION).
   */
  ownAction(actionType: number, payload: Uint8Array): void {
    const b = new Uint8Array(4 + payload.length);
    new DataView(b.buffer).setUint32(0, actionType >>> 0, true);
    b.set(payload, 4);
    this.send(Frame.OwnAction, b);
  }

  // ── Rynth to client ───────────────────────────────────────────────────────

  private dispatch(type: number, body: Uint8Array): void {
    const v = new DataView(body.buffer, body.byteOffset, body.byteLength);
    switch (type) {
      case Frame.HelloAck: {
        let ack: Record<string, unknown> = {};
        try { ack = JSON.parse(new TextDecoder().decode(body)); } catch { /* an empty ack still means ready */ }
        const list = (k: string): string[] => (Array.isArray(ack[k]) ? (ack[k] as unknown[]).filter((s): s is string => typeof s === 'string') : []);
        this.commandPrefixes = list('commandPrefixes');
        this.features = list('features');
        this.plugins = list('plugins');
        this.optionalPlugins = list('optionalPlugins');
        this.setState('ready');
        this.o.ui?.connected((type, body) => this.send(type, body));
        break;
      }
      case Frame.SendAction:
        if (body.length >= 4) this.o.sendAction(v.getUint32(0, true), body.subarray(4));
        break;
      case Frame.SendActionTracked:
        // Sent only when we list `action_results` and Rynth lists it in `features` too.
        if (body.length >= 8) {
          const id = v.getUint32(0, true), type = v.getUint32(4, true), payload = body.subarray(8);
          if (this.o.sendActionTracked) {
            const r = this.o.sendActionTracked(id, type, payload);
            this.actionResult(id, r.status, r.code ?? 0);
          } else {
            this.o.sendAction(type, payload);
            this.actionResult(id, ActionStatus.Accepted);
          }
        }
        break;
      case Frame.Print:
        if (body.length >= 4) this.o.print(v.getUint32(0, true), new TextDecoder().decode(body.subarray(4)));
        break;
      case Frame.Key:
        if (body.length >= 6 && this.o.key) {
          const motion = v.getUint32(0, true);
          if (body[4]) this.heldKeys.add(motion); else this.heldKeys.delete(motion);
          this.o.key(motion, body[4] !== 0, body[5] !== 0);
        }
        break;
      case Frame.AutoRun:
        if (body.length >= 1 && this.o.autorun) { this.autoRunning = body[0] !== 0; this.o.autorun(this.autoRunning); }
        break;
      case Frame.Stop:
        this.releaseKeys();
        break;
      case Frame.Jump:
        if (body.length >= 16 && this.o.jump) this.o.jump(v.getFloat32(0, true), v.getFloat32(4, true), v.getFloat32(8, true), v.getFloat32(12, true));
        break;
      case Frame.Face:
        if (body.length >= 4 && this.o.face) this.o.face(v.getFloat32(0, true));
        break;
      case Frame.UiTexture:
      case Frame.UiFrame:
        this.o.ui?.receive(type, body);
        break;
      default:
        break; // "Ignore a type you don't know."
    }
  }

  // ── plumbing ──────────────────────────────────────────────────────────────

  private sendHello(): void {
    const caps = new Set(this.o.capabilities ?? []);
    if (this.o.key) caps.add('move');
    if (this.o.jump) caps.add('jump');
    if (this.o.sendActionTracked) caps.add('action_results');
    if (this.o.ui) caps.add('ui');
    const hello: Record<string, unknown> = {
      protocol: Protocol,
      token: '', // the bridge fills it in from link.json
      client: this.o.client,
      account: typeof this.o.account === 'function' ? this.o.account() : this.o.account,
      capabilities: [...caps],
    };
    if (this.o.datDir) hello.datDir = this.o.datDir;
    if (this.o.plugins?.length) hello.plugins = this.o.plugins;
    this.sendNow(Frame.Hello, new TextEncoder().encode(JSON.stringify(hello)));
  }

  private frame(type: number, body: Uint8Array): Uint8Array {
    const f = new Uint8Array(5 + body.length);
    new DataView(f.buffer).setUint32(0, 1 + body.length, true);
    f[4] = type;
    f.set(body, 5);
    return f;
  }

  private sendNow(type: number, body: Uint8Array): void {
    this.ws?.send(this.frame(type, body));
  }

  /** Send, or keep for when the socket opens. Dropped once the link has closed. */
  private send(type: number, body: Uint8Array): void {
    const f = this.frame(type, body);
    if (this.ws && this.ws.readyState === OPEN) { this.ws.send(f); return; }
    if (this.state !== 'connecting') return;
    if (this.queuedBytes + f.length > MAX_QUEUED_BYTES) return;
    this.queue.push(f);
    this.queuedBytes += f.length;
  }

  private receive(data: unknown): void {
    if (!(data instanceof ArrayBuffer)) return; // a text frame is not ours
    const chunk = new Uint8Array(data);
    // Doubles when full, so a big frame in many chunks (the windows' font is megabytes) isn't copied once per chunk.
    if (this.rxLength + chunk.length > this.rx.length) {
      const bigger = new Uint8Array(Math.max(this.rxLength + chunk.length, this.rx.length * 2));
      bigger.set(this.rx.subarray(0, this.rxLength));
      this.rx = bigger;
    }
    this.rx.set(chunk, this.rxLength);
    this.rxLength += chunk.length;
    const buf = this.rx, end = this.rxLength;
    let at = 0;
    while (end - at >= 4) {
      const len = new DataView(buf.buffer, buf.byteOffset + at, 4).getUint32(0, true);
      if (len < 1 || len > MAX_FRAME) { this.close(); return; }
      if (end - at - 4 < len) break;
      const type = buf[at + 4]!;
      const body = buf.slice(at + 5, at + 4 + len);
      at += 4 + len;
      this.dispatch(type, body);
      if (this.rx !== buf) return; // a callback closed the link
    }
    if (at > 0) { buf.copyWithin(0, at, end); this.rxLength = end - at; }
  }

  private releaseKeys(): void {
    for (const m of this.heldKeys) this.o.key?.(m, false, false);
    this.heldKeys.clear();
    if (this.autoRunning) { this.autoRunning = false; this.o.autorun?.(false); }
    this.o.stop?.();
  }

  private closed(): void {
    // SPEC.md: when the connection drops the client releases every key Rynth held.
    this.releaseKeys();
    this.ws = null;
    this.queue = []; this.queuedBytes = 0; this.rx = new Uint8Array(0); this.rxLength = 0;
    this.o.ui?.disconnected();
    if (this.state !== 'closed') this.setState('closed');
  }

  private setState(s: LinkState, detail?: string): void {
    this.state = s;
    try { this.o.onState?.(s, detail); } catch { /* a status line must not break the link */ }
  }
}
