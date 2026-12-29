#!/usr/bin/env node
// replay.mjs: play a recorded RynthLink session into a running rynth-host, with no game, and check that Rynth
// asks for the same things it asked for when the session was recorded.
//
//   node bridge.mjs --origin http://localhost:3000 --record session.jsonl     # play once with a real client
//   node replay.mjs session.jsonl [--link-json PATH] [--speed 0] [--settle 500]
//
// What is replayed: every client-to-Rynth frame (HELLO gets the current token), in order, at the recorded pace
// divided by --speed (0 = as fast as the connection takes them). What is compared: every Rynth-to-client frame
// (what it prints, which actions it asks the client to send, which keys it holds), byte for byte, in order.
// Rynth acts on the messages, so the same messages should give the same asks; a change in a plugin, in Rynth,
// or in the link shows up as the first frame that differs. Exit 0 = the same, 1 = different, 2 = could not run.
// A recording holds the whole session (chat, account name): keep it private.

import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultLinkJson, FrameSplitter } from './bridge.mjs';

const TYPE_NAMES = { 0x01: 'HELLO', 0x02: 'SERVER_MESSAGE', 0x03: 'POSE', 0x04: 'SERVER_TIME', 0x05: 'COMMAND', 0x06: 'OWN_ACTION',
  0x07: 'SELECTION', 0x0c: 'ACTION_RESULT', 0x81: 'HELLO_ACK', 0x82: 'SEND_ACTION', 0x83: 'PRINT', 0x84: 'SEND_ACTION_TRACKED',
  0x90: 'KEY', 0x91: 'AUTORUN', 0x92: 'STOP', 0x93: 'FACE', 0x94: 'JUMP', 0xa0: 'SELECT', 0xb0: 'UI_TEXTURE', 0xb1: 'UI_FRAME', 0xc0: 'DRAW3D' };
const nameOf = (frame) => TYPE_NAMES[frame[4]] ?? `0x${frame[4].toString(16)}`;

export function readRecording(file) {
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => {
    const e = JSON.parse(l);
    return { t: e.t, dir: e.dir, frame: Buffer.from(e.hex, 'hex') };
  });
}

/** Frames that are not comparable between runs: Rynth's UI is drawn from time and the pointer. */
const SKIP_R2C = new Set([0xb0, 0xb1]);

/**
 * @param {{recording:string, linkJson?:string, speed?:number, settleMs?:number, timeoutMs?:number}} o
 * @returns {Promise<{ok:boolean, sent:number, expected:number, got:number, diff?:string}>}
 */
export async function replay(o) {
  const events = readRecording(o.recording);
  const sends = events.filter((e) => e.dir === 'c2r');
  const expected = events.filter((e) => e.dir === 'r2c' && !SKIP_R2C.has(e.frame[4])).map((e) => e.frame);
  if (!sends.length || sends[0].frame[4] !== 0x01) throw new Error('the recording does not start with a HELLO');
  const link = JSON.parse(fs.readFileSync(o.linkJson ?? defaultLinkJson(), 'utf8'));
  const got = [];
  const sock = net.connect({ host: '127.0.0.1', port: link.port });
  sock.setNoDelay(true);
  let lastRx = Date.now();
  const splitter = new FrameSplitter((f) => { lastRx = Date.now(); if (!SKIP_R2C.has(f[4])) got.push(Buffer.from(f)); });
  sock.on('data', (d) => splitter.push(d));
  await new Promise((res, rej) => { sock.once('connect', res); sock.once('error', rej); });
  const speed = o.speed ?? 0;
  let prev = sends[0].t;
  for (const e of sends) {
    if (speed > 0 && e.t > prev) await new Promise((r) => setTimeout(r, (e.t - prev) / speed));
    else await new Promise((r) => setImmediate(r));
    prev = e.t;
    let frame = e.frame;
    if (frame[4] === 0x01) {
      const hello = JSON.parse(frame.subarray(5).toString('utf8'));
      hello.token = link.token;
      const body = Buffer.from(JSON.stringify(hello));
      frame = Buffer.alloc(5 + body.length); frame.writeUInt32LE(1 + body.length, 0); frame[4] = 1; body.copy(frame, 5);
    }
    sock.write(frame);
  }
  // Done when Rynth has been quiet for the settle time (or has said everything we expect and been quiet briefly).
  const settle = o.settleMs ?? 500, deadline = Date.now() + (o.timeoutMs ?? 30000);
  while (Date.now() < deadline && Date.now() - lastRx < settle) await new Promise((r) => setTimeout(r, 25));
  sock.destroy();

  let diff;
  const n = Math.max(expected.length, got.length);
  for (let i = 0; i < n; i++) {
    const a = expected[i], b = got[i];
    if (a && b && a.equals(b)) continue;
    diff = `frame ${i + 1} of Rynth's answers differs: recorded ${a ? `${nameOf(a)} ${a.subarray(5).toString('hex').slice(0, 64)}` : '(nothing)'}`
      + `, now ${b ? `${nameOf(b)} ${b.subarray(5).toString('hex').slice(0, 64)}` : '(nothing)'}`;
    break;
  }
  return { ok: !diff, sent: sends.length, expected: expected.length, got: got.length, diff };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  const o = { recording: '', linkJson: undefined, speed: 0, settleMs: 500 };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--link-json') o.linkJson = args[++i];
    else if (a === '--speed') o.speed = Number(args[++i]);
    else if (a === '--settle') o.settleMs = Number(args[++i]);
    else if (!o.recording) o.recording = a;
    else { console.error('usage: replay.mjs RECORDING [--link-json PATH] [--speed N] [--settle MS]'); process.exit(2); }
  }
  if (!o.recording) { console.error('usage: replay.mjs RECORDING [--link-json PATH] [--speed N] [--settle MS]'); process.exit(2); }
  try {
    const r = await replay(o);
    console.log(`sent ${r.sent} frames; Rynth answered with ${r.got}, recorded ${r.expected}: ${r.ok ? 'the same' : 'DIFFERENT'}`);
    if (r.diff) console.log(r.diff);
    process.exit(r.ok ? 0 : 1);
  } catch (e) { console.error(`could not replay: ${e.message}`); process.exit(2); }
}
