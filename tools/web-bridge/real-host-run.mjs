// Drives a real rynth-host through the bridge with the web link client and hand-built server messages.
// There is no game and no server: the "character" is one synthetic player. Needs `npm test` (or `npx tsc`) to have
// built .build/rynth_link.js first. Usage:
//   node real-host-run.mjs --link-json <host link.json> [--record session.jsonl] [--origin http://localhost:3000]
import { parseArgs } from 'node:util';
import { readFileSync } from 'node:fs';
import { startBridge } from './bridge.mjs';
import { RynthLink } from './.build/rynth_link.js';
import { WebSocket as Ws } from 'ws';
const { values: opt } = parseArgs({ options: { 'link-json': { type: 'string' }, record: { type: 'string' }, origin: { type: 'string', default: 'http://localhost:3000' } } });
if (!opt['link-json']) { console.error('need --link-json <path to the rynth-host discovery file>'); process.exit(2); }
const ORIGIN = opt.origin;
const bridge = await startBridge({ port: 0, origins: [ORIGIN], linkJson: opt['link-json'], record: opt.record, log: (s) => console.log('[bridge]', s) });
const out = { prints: [], actions: [] };
const link = new RynthLink({
  url: `ws://127.0.0.1:${bridge.port}`, client: 'webAC proof of concept', account: 'realrun', capabilities: ['own_actions', 'action_results'],
  sendAction: () => {}, sendActionTracked: (id, type, payload) => { out.actions.push({ id, type: '0x' + type.toString(16), payload: Buffer.from(payload).toString('hex') }); return { status: 0 }; },
  print: (t, text) => { out.prints.push(text); console.log('[chat]', JSON.stringify(text).slice(0, 140)); },
  webSocket: class extends Ws { constructor(u) { super(u, { origin: ORIGIN }); } },
  onState: (s) => console.log('[link]', s),
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
link.connect();
for (let i = 0; i < 100 && !link.ready; i++) await wait(50);
console.log('ready:', link.ready, '\ncommandPrefixes:', link.commandPrefixes, '\nfeatures:', link.features, '\nplugins:', link.plugins, '\noptionalPlugins:', link.optionalPlugins);
const u32 = (...v) => { const b = Buffer.alloc(4 * v.length); v.forEach((x, i) => b.writeUInt32LE(x >>> 0, 4 * i)); return b; };
console.log('\n-- before the character is in the world: /ra help');
console.log('took it:', link.tryCommand('/ra help')); await wait(600);
const PLAYER = 0x50000001;
const w = { u32: (...v) => u32(...v), f32: (...v) => { const b = Buffer.alloc(4 * v.length); v.forEach((x, i) => b.writeFloatLE(x, 4 * i)); return b; },
  u16: (v) => { const b = Buffer.alloc(2); b.writeUInt16LE(v); return b; },
  str16: (t) => { const body = Buffer.concat([w.u16(t.length), Buffer.from(t, 'latin1')]); return Buffer.concat([body, Buffer.alloc((4 - (body.length & 3)) & 3)]); } };
// CreateObject (0xF745) for the player: guid, empty model data, physics (position only), 9 sequences, weenie header.
const createPlayer = Buffer.concat([
  w.u32(0xF745, PLAYER), Buffer.from([0x11, 0, 0, 0]),
  w.u32(0x8000, 0), w.u32(0xA9B40010), w.f32(84, 130, 94, 1, 0, 0, 0),    // position flag: cell, x y z, rotation
  Buffer.alloc(18), Buffer.alloc(2),                                      // 9 u16 sequences, then align
  w.u32(0), w.str16('Rynth Test'), w.u16(1), w.u16(0), w.u32(0x10), w.u32(0x20), // flags, name, wcid, icon, item type (player), description flags
]);
// PlayerDescription (event 0x0013, in its 0xF7B0 envelope): attributes and vitals, no spells, options 0, empty pack lists.
const attrs = Buffer.concat([...Array(6)].map(() => w.u32(0, 100, 0)));
const vitals = Buffer.concat([...Array(3)].map(() => w.u32(0, 100, 0, 100)));
const playerDesc = Buffer.concat([w.u32(0xF7B0, PLAYER, 1, 0x0013), w.u32(0, 0x1B), w.u32(0x1, 0), w.u32(0x1FF), attrs, vitals, w.u32(0, 0), w.u32(0), w.u32(0), w.u32(0)]);
link.serverMessage(u32(0xF658, 0, 0));                 // CharacterList (empty body: just enough to start a session)
link.serverMessage(u32(0xF746, PLAYER));               // PlayerCreate: the character is in the world
link.serverMessage(createPlayer);
link.serverMessage(playerDesc);
await wait(800);
console.log('\n-- in the world: /ra help');
console.log('took it:', link.tryCommand('/ra help')); await wait(1500);
console.log('\n-- /rynth'); link.tryCommand('/rynth'); await wait(800);
console.log('\n-- /ra status'); link.tryCommand('/ra status'); await wait(800);
console.log('\n-- /ra start'); link.tryCommand('/ra start'); await wait(8000);
console.log('\nactions Rynth asked for:', JSON.stringify(out.actions));
link.close(); await wait(200); await bridge.close();
if (opt.record) console.log('\nrecorded frames:', readFileSync(opt.record, 'utf8').trim().split('\n').length);
