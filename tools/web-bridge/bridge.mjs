#!/usr/bin/env node
// rynth-ws-bridge: lets a browser client speak RynthLink to rynth-host.
//
// A browser can't open the TCP socket SPEC.md describes, so this listens for WebSockets on 127.0.0.1 and
// forwards the same frames to rynth-host. Each WebSocket is one RynthLink connection. Two things it adds:
//
//  - the token: the page sends HELLO with an empty token and the bridge fills it in from link.json, so the
//    page never reads the file and a web page can't learn the token;
//  - an Origin check: browsers let any page open a socket to localhost, so only the origins you list may.
//
// Everything after HELLO is passed through byte for byte. MIT.

import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

/** Splits a byte stream into whole RynthLink frames (u32 length, u8 type, body); keeps the rest for the next chunk. */
export class FrameSplitter {
  constructor(onFrame) { this.rx = Buffer.alloc(0); this.onFrame = onFrame; }
  push(chunk) {
    this.rx = this.rx.length ? Buffer.concat([this.rx, chunk]) : chunk;
    while (this.rx.length >= 4) {
      const len = this.rx.readUInt32LE(0);
      if (len < 1 || this.rx.length < 4 + len) break;
      this.onFrame(this.rx.subarray(0, 4 + len));
      this.rx = this.rx.subarray(4 + len);
    }
  }
}

const HELLO = 0x01;
const HELLO_TIMEOUT_MS = 5000;   // as rynth-host: the first frame within 5 s
const HELLO_MAX = 64 * 1024;     // ... and under 64 KiB

export function defaultLinkJson() {
  if (process.env.RYNTH_LINK_JSON) return process.env.RYNTH_LINK_JSON;
  const base = process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local');
  return path.join(base, 'RynthCore', 'link.json');
}

/**
 * @param {{host?:string, port?:number, origins:string[], allowNoOrigin?:boolean, linkJson?:string, datDir?:string,
 *          log?:(s:string)=>void}} o
 * @returns {Promise<{port:number, close():Promise<void>}>}
 */
export function startBridge(o) {
  const log = o.log ?? (() => {});
  // --record FILE: one JSON line per frame, {"t":ms,"dir":"c2r"|"r2c","hex":"..."}, for tools/web-bridge/replay.mjs.
  // The page's HELLO is recorded as the page sent it (token empty), never with the real token. The file holds
  // the whole session, chat and account name included: treat it as private.
  const rec = o.record ? fs.createWriteStream(o.record, { flags: 'a' }) : null;
  const t0 = Date.now();
  const record = (dir, frame) => rec?.write(JSON.stringify({ t: Date.now() - t0, dir, hex: frame.toString('hex') }) + '\n');
  const host = o.host ?? '127.0.0.1';
  const linkJson = o.linkJson ?? defaultLinkJson();
  const origins = new Set(o.origins.map((s) => s.toLowerCase()));

  const wss = new WebSocketServer({
    host, port: o.port ?? 9191, maxPayload: 16 * 1024 * 1024,
    verifyClient: ({ origin }, done) => {
      const ok = origin ? origins.has(origin.toLowerCase()) : !!o.allowNoOrigin;
      if (!ok) log(`refused origin ${origin ?? '(none)'}`);
      done(ok, 403, 'origin not allowed');
    },
  });

  wss.on('connection', (ws) => {
    let rynth = null;      // the TCP side, once HELLO has been forwarded
    let rx = Buffer.alloc(0);
    const fromPage = new FrameSplitter((f) => record('c2r', f));
    const fromRynth = new FrameSplitter((f) => record('r2c', f));
    let helloDone = false;
    const timer = setTimeout(() => { if (!helloDone) { log('no HELLO in time'); ws.close(1008, 'no hello'); } }, HELLO_TIMEOUT_MS);

    const end = () => { clearTimeout(timer); rynth?.destroy(); try { ws.close(); } catch { /* gone */ } };

    ws.on('message', (data, isBinary) => {
      if (!isBinary) { ws.close(1003, 'binary only'); return; }
      const chunk = Buffer.isBuffer(data) ? data : Buffer.concat(Array.isArray(data) ? data : [Buffer.from(data)]);
      if (helloDone) { fromPage.push(chunk); rynth?.write(chunk); return; }
      rx = Buffer.concat([rx, chunk]);
      if (rx.length < 4) return;
      const len = rx.readUInt32LE(0);
      if (len < 1 || len > HELLO_MAX) { ws.close(1009, 'bad hello'); return; }
      if (rx.length < 4 + len) return;
      if (rx[4] !== HELLO) { ws.close(1002, 'first frame must be HELLO'); return; }
      let hello;
      try { hello = JSON.parse(rx.subarray(5, 4 + len).toString('utf8')); } catch { ws.close(1002, 'bad hello json'); return; }
      fromPage.push(rx.subarray(0, 4 + len));   // the HELLO as sent, before the token goes in
      let link;
      try { link = JSON.parse(fs.readFileSync(linkJson, 'utf8')); } catch { log(`no Rynth: cannot read ${linkJson}`); ws.close(1013, 'rynth not running'); return; }
      hello.token = link.token;
      // A page can't know where the game's dat files are; the person running the bridge can, so it fills in datDir
      // when the page sent none (Rynth reads spells, terrain and walls from there).
      if (o.datDir && !hello.datDir) hello.datDir = o.datDir;
      const body = Buffer.from(JSON.stringify(hello), 'utf8');
      const first = Buffer.alloc(5 + body.length);
      first.writeUInt32LE(1 + body.length, 0); first[4] = HELLO; body.copy(first, 5);
      const rest = rx.subarray(4 + len);
      rx = Buffer.alloc(0);
      if (rest.length) fromPage.push(rest);
      helloDone = true;
      clearTimeout(timer);
      rynth = net.connect({ host: '127.0.0.1', port: link.port });
      rynth.setNoDelay(true);
      // Written now, not on 'connect': a socket buffers writes made while it connects, in order, so HELLO is
      // first on the wire even when the page's next frames arrive before the TCP connection is up.
      rynth.write(first);
      if (rest.length) rynth.write(rest);
      rynth.on('connect', () => log(`linked ${hello.client ?? '?'} account=${hello.account ?? '?'}`));
      rynth.on('data', (d) => { fromRynth.push(d); if (ws.readyState === 1) ws.send(d, { binary: true }); });
      rynth.on('error', (e) => { log(`rynth: ${e.message}`); end(); });
      rynth.on('close', end);
    });
    ws.on('close', end);
    ws.on('error', end);
  });

  return new Promise((resolve, reject) => {
    wss.once('error', reject);
    wss.once('listening', () => resolve({
      port: wss.address().port,
      close: () => new Promise((r) => { for (const c of wss.clients) c.terminate(); wss.close(() => { if (rec) rec.end(() => r()); else r(); }); }),
    }));
  });
}

// CLI
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  const opt = { origins: [], port: 9191, host: '127.0.0.1', linkJson: undefined, allowNoOrigin: false };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--origin') opt.origins.push(args[++i]);
    else if (a === '--port') opt.port = Number(args[++i]);
    else if (a === '--link-json') opt.linkJson = args[++i];
    else if (a === '--allow-no-origin') opt.allowNoOrigin = true;
    else if (a === '--record') opt.record = args[++i];
    else if (a === '--dat-dir') opt.datDir = args[++i];
    else { console.error(`usage: bridge.mjs --origin https://your.client [--origin ...] [--port 9191] [--link-json PATH] [--dat-dir PATH] [--record FILE]`); process.exit(2); }
  }
  if (!opt.origins.length) { console.error('give at least one --origin (the page that may connect), e.g. --origin http://localhost:3000'); process.exit(2); }
  const b = await startBridge({ ...opt, log: (s) => console.log(`[rynth-ws-bridge] ${s}`) });
  console.log(`[rynth-ws-bridge] ws://127.0.0.1:${b.port}  origins: ${opt.origins.join(', ')}  link: ${opt.linkJson ?? defaultLinkJson()}`);
}
