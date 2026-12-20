import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startBridge } from '../bridge.mjs';
import { startMockHost } from '../mock-host.mjs';
import { RynthLink, ActionStatus } from '../.build/rynth_link.js';

const ORIGIN = 'https://client.example';
const until = async (f, ms = 3000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 10)); } };

async function rig(extra = {}, hostOpts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rynth-'));
  const linkJson = path.join(dir, 'link.json');
  const host = await startMockHost({ linkJson, ...hostOpts });
  const bridge = await startBridge({ port: 0, origins: [ORIGIN], linkJson, ...extra });
  return { host, bridge, done: async () => { await bridge.close(); await host.close(); } };
}

// Node's built-in WebSocket can't set Origin, so the tests use `ws` and play the part of a page at ORIGIN.
import { WebSocket as WsClient } from 'ws';
const pageSocket = (origin) => class extends WsClient { constructor(url) { super(url, { origin }); } };

function newLink(r, calls, extra = {}) {
  return new RynthLink({
    url: `ws://127.0.0.1:${r.bridge.port}`, client: 'Test Web Client', account: 'tester',
    sendAction: (type, payload) => calls.actions.push([type, Buffer.from(payload)]),
    print: (chatType, text) => calls.prints.push([chatType, text]),
    webSocket: pageSocket(ORIGIN), ...extra,
  });
}

test('HELLO gets the token from the bridge, then Rynth answers with its command list', async () => {
  const r = await rig(); const calls = { actions: [], prints: [] };
  const link = newLink(r, calls);
  link.connect();
  await until(() => link.ready);
  assert.equal(r.host.seen.hellos[0].token, r.host.token, 'bridge filled in the real token');
  assert.equal(r.host.seen.hellos[0].account, 'tester');
  assert.deepEqual(link.commandPrefixes, ['/ra', '/rynth']);
  assert.deepEqual(link.plugins, ['RynthAi']);
  link.close(); await r.done();
});

test('messages sent before the socket opened are kept; PlayerCreate makes Rynth act (print + action)', async () => {
  const r = await rig(); const calls = { actions: [], prints: [] };
  const link = newLink(r, calls);
  link.connect();
  // The character list arrives at once, before the socket has even opened: it must not be lost.
  const charList = Uint8Array.from([0x57, 0xF6, 0, 0, 1, 2, 3, 4]);
  link.serverMessage(charList);
  link.serverMessage(Uint8Array.from([0x46, 0xF7, 0, 0, 9, 9]));            // 0xF746 PlayerCreate
  await until(() => calls.actions.length === 1 && calls.prints.length === 1);
  assert.deepEqual([...r.host.seen.serverMessages[0]], [...charList], 'first message arrived first, intact');
  assert.equal(r.host.seen.serverMessages.length, 2);
  assert.equal(calls.prints[0][1], 'Rynth: character in world');
  const [type, payload] = calls.actions[0];
  assert.equal(type, 0x00C8);
  assert.equal(payload.readUInt32LE(0), 0x50000001);
  link.close(); await r.done();
});

test('pose, server time and chat commands cross over; unknown commands stay ordinary chat', async () => {
  const r = await rig(); const calls = { actions: [], prints: [] };
  const link = newLink(r, calls);
  link.connect(); await until(() => link.ready);
  link.pose(0xA9B40010, 1.5, 2.5, 3.5, 1, 0, 0, 0, true);
  link.serverTime(12345.5);
  assert.equal(link.tryCommand('/ra help'), true);
  assert.equal(link.tryCommand('hello everyone'), false);
  assert.equal(link.tryCommand('/tell bob hi'), false);
  await until(() => r.host.seen.commands.length === 1 && r.host.seen.poses.length === 1 && r.host.seen.times.length === 1);
  const p = r.host.seen.poses[0];
  assert.equal(p.length, 33);
  assert.equal(p.readUInt32LE(0), 0xA9B40010);
  assert.equal(p.readFloatLE(4), 1.5);
  assert.equal(p[32], 1);
  assert.equal(r.host.seen.times[0], 12345.5);
  await until(() => calls.prints.some(([, t]) => t.startsWith('RynthAi: commands')));
  link.close(); await r.done();
});

test('a page at another origin is refused, and so is a socket with no Origin', async () => {
  const r = await rig();
  for (const origin of ['https://evil.example', undefined]) {
    const link = new RynthLink({
      url: `ws://127.0.0.1:${r.bridge.port}`, client: 'x', account: 'a', sendAction() {}, print() {},
      webSocket: class extends WsClient { constructor(u) { super(u, origin ? { origin } : { headers: {} }); } },
    });
    link.connect();
    await until(() => link.state === 'closed');
    assert.notEqual(link.state, 'ready');
  }
  assert.equal(r.host.seen.hellos.length, 0, 'Rynth never saw either');
  await r.done();
});

test('with no Rynth running the link closes and the client carries on', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rynth-'));
  const bridge = await startBridge({ port: 0, origins: [ORIGIN], linkJson: path.join(dir, 'missing.json') });
  const states = [];
  const link = new RynthLink({ url: `ws://127.0.0.1:${bridge.port}`, client: 'x', account: 'a', sendAction() {}, print() {}, webSocket: pageSocket(ORIGIN), onState: (s) => states.push(s) });
  link.connect(); link.serverMessage(Uint8Array.from([1, 2, 3, 4]));
  await until(() => link.state === 'closed');
  link.serverMessage(Uint8Array.from([1, 2, 3, 4]));   // after close: dropped, no throw
  assert.equal(link.tryCommand('/ra help'), false);
  await bridge.close();
});

test('a wrong token is not accepted by Rynth (bridge cannot be tricked into using the page\'s)', async () => {
  const r = await rig();
  // A page that puts its own token in HELLO still gets the real one: the bridge overwrites it.
  const ws = new WsClient(`ws://127.0.0.1:${r.bridge.port}`, { origin: ORIGIN });
  await new Promise((res) => ws.on('open', res));
  const body = Buffer.from(JSON.stringify({ protocol: 1, token: 'guess', client: 'x', account: 'a', capabilities: [] }));
  const f = Buffer.alloc(5 + body.length); f.writeUInt32LE(1 + body.length, 0); f[4] = 1; body.copy(f, 5);
  ws.send(f);
  await until(() => r.host.seen.hellos.length === 1);
  assert.equal(r.host.seen.hellos[0].token, r.host.token);
  assert.equal(r.host.seen.badToken, 0);
  ws.close(); await r.done();
});

const playerCreate = Uint8Array.from([0x46, 0xF7, 0, 0, 9, 9]);   // 0xF746

test('action_results: a refusal is reported at once, and a pending action can be answered later', async () => {
  for (const mode of ['now', 'later']) {
    const r = await rig(); const calls = { actions: [], prints: [] }; const asked = [];
    const link = newLink(r, calls, {
      sendActionTracked: (id, type, payload) => {
        asked.push({ id, type });
        return mode === 'now' ? { status: ActionStatus.Refused, code: 0x0457 } : { status: ActionStatus.Pending };
      },
    });
    link.connect(); await until(() => link.ready);
    assert.ok(r.host.seen.hellos[0].capabilities.includes('action_results'), 'offered the capability');
    link.serverMessage(playerCreate);
    await until(() => asked.length === 1);
    assert.equal(asked[0].type, 0x00C8);
    if (mode === 'now') {
      await until(() => r.host.seen.results.length === 1);
      assert.deepEqual(r.host.seen.results[0], { id: asked[0].id, status: ActionStatus.Refused, code: 0x0457 });
    } else {
      await new Promise((res) => setTimeout(res, 100));
      assert.equal(r.host.seen.results.length, 0, 'Pending sends nothing');
      link.actionResult(asked[0].id, ActionStatus.Busy, 0);
      await until(() => r.host.seen.results.length === 1);
      assert.deepEqual(r.host.seen.results[0], { id: asked[0].id, status: ActionStatus.Busy, code: 0 });
      link.actionResult(99, ActionStatus.Pending);   // never on the wire
      await new Promise((res) => setTimeout(res, 50));
      assert.equal(r.host.seen.results.length, 1);
    }
    assert.equal(calls.actions.length, 0, 'the plain sendAction is not used when the client tracks');
    link.close(); await r.done();
  }
});

test('without sendActionTracked the link does not offer action_results and still acts', async () => {
  const r = await rig(); const calls = { actions: [], prints: [] };
  const link = newLink(r, calls);
  link.connect(); await until(() => link.ready);
  assert.ok(!r.host.seen.hellos[0].capabilities.includes('action_results'));
  link.serverMessage(playerCreate);
  await until(() => calls.actions.length === 1);
  link.close(); await r.done();
});

// ── record and replay ────────────────────────────────────────────────────────
import { replay } from '../replay.mjs';

test('a recorded session replays into a fresh host and Rynth asks for the same things; a changed host is caught', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rynth-rec-'));
  const recFile = path.join(dir, 'session.jsonl');
  // 1. Record: a client plays a short session through the bridge.
  let r = await rig({ record: recFile }); const calls = { actions: [], prints: [] };
  const link = newLink(r, calls);
  link.connect(); link.serverMessage(Uint8Array.from([0x58, 0xF6, 0, 0, 1]));
  link.serverMessage(playerCreate);
  await until(() => calls.actions.length === 1 && calls.prints.length === 1);
  link.pose(0xA9B40010, 1, 2, 3, 1, 0, 0, 0, true);
  assert.equal(link.tryCommand('/ra help'), true);
  await until(() => calls.prints.length === 2);
  link.close(); await r.done();
  const lines = fs.readFileSync(recFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(lines.some((l) => l.dir === 'r2c'), 'Rynth\'s answers were recorded');
  assert.ok(!fs.readFileSync(recFile, 'utf8').includes(r.host.token), 'the token is never written to a recording');

  // 2. Replay against a new host that behaves the same: identical.
  r = await rig();
  let res = await replay({ recording: recFile, linkJson: r.host.linkJson, settleMs: 150 });
  assert.equal(res.ok, true, res.diff);
  assert.equal(res.sent, lines.filter((l) => l.dir === 'c2r').length);
  assert.ok(res.expected >= 4);
  assert.equal(r.host.seen.hellos[0].token, r.host.token, 'the replay used the new host\'s token');
  await r.done();

  // 3. Replay against a host whose Rynth now behaves differently: caught, and says where.
  r = await rig({}, { printText: 'Rynth: changed' });
  res = await replay({ recording: recFile, linkJson: r.host.linkJson, settleMs: 150 });
  assert.equal(res.ok, false);
  assert.match(res.diff, /differs/);
  await r.done();
});

test('client_chat and body_state: sent only when offered AND Rynth lists them; repeats of body state are dropped', async () => {
  // Offered, and Rynth lists them: they arrive.
  let r = await rig(); const calls = { actions: [], prints: [] };
  let link = newLink(r, calls, { capabilities: ['client_chat', 'body_state'] });
  link.connect(); await until(() => link.ready);
  link.clientChat(7, 'You are too far away.');
  link.bodyBusy(true); link.bodyBusy(true); link.bodyBusy(false);
  await until(() => r.host.seen.bodyStates.length === 2);
  assert.deepEqual(r.host.seen.clientChat, [{ type: 7, text: 'You are too far away.' }]);
  assert.deepEqual(r.host.seen.bodyStates, [1, 0]);
  link.close(); await r.done();

  // Offered, but this Rynth lists neither (today's Rynth): nothing is sent.
  r = await rig({}, { features: [] });
  link = newLink(r, calls, { capabilities: ['client_chat', 'body_state'] });
  link.connect(); await until(() => link.ready);
  link.clientChat(7, 'x'); link.bodyBusy(true);
  link.serverMessage(playerCreate);
  await until(() => r.host.seen.serverMessages.length === 1);   // later traffic got there, so earlier would have too
  assert.equal(r.host.seen.clientChat.length + r.host.seen.bodyStates.length, 0);
  link.close(); await r.done();

  // Rynth lists them, but the client never offered: nothing is sent.
  r = await rig();
  link = newLink(r, calls);
  link.connect(); await until(() => link.ready);
  link.clientChat(7, 'x'); link.bodyBusy(true);
  link.serverMessage(playerCreate);
  await until(() => r.host.seen.serverMessages.length === 1);
  assert.equal(r.host.seen.clientChat.length + r.host.seen.bodyStates.length, 0);
  link.close(); await r.done();
});

test('movement: KEY, FACE and AUTORUN reach the client, and closing the link releases what Rynth held', async () => {
  const r = await rig(); const calls = { actions: [], prints: [] };
  const moves = [];
  const link = newLink(r, calls, {
    key: (motion, down, run) => moves.push(['key', motion, down, run]), autorun: (on) => moves.push(['autorun', on]),
    face: (deg) => moves.push(['face', deg]), stop: () => moves.push(['stop']),
  });
  link.connect(); await until(() => link.ready);
  assert.ok(r.host.seen.hellos[0].capabilities.includes('move'), 'move is offered once the key callbacks are given');
  assert.ok(link.tryCommand('/ra walk'));
  await until(() => moves.length === 3);
  assert.deepEqual(moves, [['key', 0x45000005, true, true], ['face', 90], ['autorun', true]]);
  link.close();
  // closing lets go of the held key, ends autorun and stops
  assert.deepEqual(moves.slice(3), [['key', 0x45000005, false, false], ['autorun', false], ['stop']]);
  await r.done();
});

test('datDir: the bridge fills it in when the page sent none, and leaves the page\'s own', async () => {
  let r = await rig({ datDir: '/games/ac/dats' }); const calls = { actions: [], prints: [] };
  let link = newLink(r, calls);
  link.connect(); await until(() => link.ready);
  assert.equal(r.host.seen.hellos[0].datDir, '/games/ac/dats');
  link.close(); await r.done();
  r = await rig({ datDir: '/games/ac/dats' });
  link = newLink(r, calls, { datDir: '/mine' });
  link.connect(); await until(() => link.ready);
  assert.equal(r.host.seen.hellos[0].datDir, '/mine');
  link.close(); await r.done();
});

test('jump: JUMP reaches the client with its extent and velocity, and the capability is offered only with a jump callback', async () => {
  let r = await rig(); const calls = { actions: [], prints: [] };
  const jumps = [];
  let link = newLink(r, calls, { jump: (extent, vx, vy, vz) => jumps.push([extent, vx, vy, vz]) });
  link.connect(); await until(() => link.ready);
  assert.ok(r.host.seen.hellos[0].capabilities.includes('jump'));
  assert.ok(!r.host.seen.hellos[0].capabilities.includes('move'), 'jump does not imply move');
  assert.ok(link.tryCommand('/ra hop'));
  await until(() => jumps.length === 1);
  assert.deepEqual(jumps[0], [0.5, 0, 9.5, 6]);
  link.close(); await r.done();
  r = await rig();
  link = newLink(r, calls);
  link.connect(); await until(() => link.ready);
  assert.ok(!r.host.seen.hellos[0].capabilities.includes('jump'));
  link.close(); await r.done();
});
