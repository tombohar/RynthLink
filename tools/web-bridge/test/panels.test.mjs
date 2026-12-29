// clients/web/rynth_panels.ts: reading pictures, who gets the player's input, and the trip through the bridge.
// There is no browser here: a few stand-ins for the page are enough, and nothing is drawn (panels-demo.mjs shows that).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocket as WsClient } from 'ws';
import { startBridge } from '../bridge.mjs';
import { startMockHost, uiPicture } from '../mock-host.mjs';
import { RynthLink } from '../.build/rynth_link.js';
import { RynthPanels, UiFrameType, parseUiFrame, pictureCovers, typedCharacter, uiEvent, viewBody, virtualKey } from '../.build/rynth_panels.js';

const until = async (f, ms = 3000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 10)); } };

let now = 1000;
function page({ width = 800, height = 600, dpr = 1 } = {}) {
  const window = new EventTarget();
  const listeners = new Map(), add = window.addEventListener;
  window.addEventListener = (kind, f, o) => { if (o?.capture) listeners.set(kind, [...(listeners.get(kind) ?? []), f]); add.call(window, kind, f, o); };
  window.devicePixelRatio = dpr;
  const canvas = Object.assign(new EventTarget(), {
    style: {}, width: 0, height: 0, remove() {}, getContext: () => null, getBoundingClientRect: () => ({ left: 0, top: 0, width, height }),
  });
  globalThis.window = window;
  globalThis.document = { createElement: () => canvas, pointerLockElement: null };
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
  Object.defineProperty(globalThis, 'performance', { value: { now: () => now }, configurable: true });
  const parent = { clientWidth: width, clientHeight: height, appendChild() {} };
  /** Sends the page an event; true when the game (a later listener) got it. */
  const fire = (kind, fields) => {
    const e = Object.assign(new Event(kind, { cancelable: true }), fields);
    let game = false;
    const listener = () => { game = true; };
    window.addEventListener(kind, listener);
    window.dispatchEvent(e);
    window.removeEventListener(kind, listener);
    return game;
  };
  /** The same for an event the browser itself made (isTrusted can't be set on a real one, so a plain object stands in). */
  const trusted = (kind, fields) => {
    let game = true;
    const e = { type: kind, isTrusted: true, preventDefault() {}, stopImmediatePropagation() { game = false; }, ...fields };
    for (const f of listeners.get(kind) ?? []) if (game) f(e);
    return game;
  };
  const pointer = (kind, x, y, extra = {}) => fire(kind, { clientX: x, clientY: y, button: kind === 'pointermove' ? -1 : 0, buttons: 0, pointerType: 'mouse', ...extra });
  const key = (kind, code, keyCode, k) => fire(kind, { code, keyCode, key: k, ctrlKey: false, altKey: false, metaKey: false, repeat: false, getModifierState: () => false });
  return { parent, canvas, fire, trusted, pointer, key };
}

/** Panels already showing the mock's window (x 10-110, y 20-70). */
function shown(p, flags = 0) {
  const sent = [];
  const panels = new RynthPanels({ parent: p.parent });
  panels.connected((type, body) => sent.push([type, [...body]]));
  panels.show(true);
  const picture = (f) => panels.receive(UiFrameType.Frame, new Uint8Array(uiPicture({ flags: f })));
  picture(flags);
  sent.length = 0;
  const inputs = () => sent.splice(0).filter(([t]) => t === UiFrameType.Input).map(([, b]) => b);
  return { panels, picture, inputs, sent };
}

test('UI_FRAME is read, and a damaged one is refused', () => {
  const body = new Uint8Array(uiPicture({ flags: 5, seq: 9 }));
  const p = parseUiFrame(body);
  assert.deepEqual([p.seq, p.wantMouse, p.wantKeyboard, p.wantText, p.lists.length], [9, true, false, true, 1]);
  assert.deepEqual(p.lists[0].commands[0], { clip: [0, 0, 800, 600], texture: 1n, vertexOffset: 0, indexOffset: 0, count: 6 });
  for (let n = 0; n < body.length; n++) assert.equal(parseUiFrame(body.subarray(0, n)), null, `cut at ${n}`);
  const change = (at, value) => { const b = body.slice(); new DataView(b.buffer).setUint32(at, value, true); return parseUiFrame(b); };
  assert.equal(change(5, 0xffffffff), null, 'more lists than there are');
  assert.equal(change(9, 0xffffffff), null, 'more vertices than there are');
  assert.equal(change(body.length - 4, 7), null, 'more indices than the list has');
  assert.equal(change(body.length - 12, 1), null, 'a vertex past the end');
});

test('a picture whose commands add up to more indices than it has is refused, without reading them all', () => {
  const vertices = 3, indices = 30000, commands = 20000;
  const big = new Uint8Array(21 + vertices * 20 + indices * 2 + commands * 36), b = new DataView(big.buffer);
  b.setUint32(5, 1, true); b.setUint32(9, vertices, true); b.setUint32(13, indices, true); b.setUint32(17, commands, true);
  for (let c = 0; c < commands; c++) b.setUint32(21 + vertices * 20 + indices * 2 + c * 36 + 32, indices, true);
  const t = process.hrtime.bigint();
  assert.equal(parseUiFrame(big), null);
  const ms = Number(process.hrtime.bigint() - t) / 1e6;
  assert.ok(ms < 250, `${ms.toFixed(0)} ms`);
});

test('what is under a point', () => {
  const p = parseUiFrame(new Uint8Array(uiPicture()));
  assert.ok(pictureCovers(p, 11, 21)); assert.ok(pictureCovers(p, 100, 65)); assert.ok(pictureCovers(p, 60, 45));
  assert.ok(!pictureCovers(p, 9, 45)); assert.ok(!pictureCovers(p, 60, 71));
  p.lists[0].commands[0].clip = [0, 0, 50, 600];
  assert.ok(!pictureCovers(p, 60, 45), 'clipped away');
});

test('keys: virtual-key codes, and what a press types', () => {
  assert.equal(virtualKey({ code: 'KeyA', keyCode: 65 }), 0x41);
  assert.equal(virtualKey({ code: 'ShiftRight', keyCode: 16 }), 0xa1);
  assert.equal(virtualKey({ code: 'Semicolon', keyCode: 59 }), 0xba, 'Firefox');
  assert.equal(virtualKey({ code: 'KeyA', keyCode: 229 }), 0, 'composing');
  const press = (key, held = {}) => typedCharacter({ key, ctrlKey: false, altKey: false, metaKey: false, getModifierState: () => !!held.altGr, ...held });
  assert.equal(press('a'), 97); assert.equal(press('é'), 233); assert.equal(press('Enter'), 0);
  assert.equal(press('a', { ctrlKey: true }), 0, 'a shortcut');
  assert.equal(press('@', { ctrlKey: true, altKey: true, altGr: true }), 64, 'AltGr types');
});

test('the area: told once, again on a change, and never at a scale whose font rynth-host cannot send', () => {
  const p = page({ dpr: 2 });
  const sent = [];
  const panels = new RynthPanels({ parent: p.parent });
  panels.connected((type, body) => sent.push([type, [...body]]));
  assert.equal(sent.length, 0, 'nothing while the windows were never on');
  panels.show(true);
  assert.deepEqual(sent.splice(0), [[UiFrameType.View, [...viewBody(1000, 750, 1.25, true)]]]);
  p.fire('resize', {});
  assert.equal(sent.length, 0, 'no change');
  p.parent.clientWidth = 400; p.fire('resize', {});
  assert.deepEqual(sent.splice(0), [[UiFrameType.View, [...viewBody(500, 750, 1.25, true)]]]);
  panels.show(false);
  assert.deepEqual(sent.at(-1), [UiFrameType.View, [...viewBody(500, 750, 1.25, false)]]);
});

test('the pointer: a press goes to whoever is under it, and its release goes the same way', () => {
  const p = page(); const { picture, inputs } = shown(p);
  // On the window, at once after a move: Rynth hasn't answered yet, so what is drawn there decides.
  assert.ok(p.pointer('pointermove', 50, 40), 'moves go to both');
  assert.ok(!p.pointer('pointerdown', 50, 40));
  assert.ok(!p.pointer('pointermove', 500, 400), 'not while a Rynth window is dragged');
  assert.ok(!p.pointer('pointerup', 500, 400), 'released over the game, still Rynth\'s');
  assert.deepEqual(inputs(), [uiEvent.mouse(50, 40), [...uiEvent.mouse(50, 40), ...uiEvent.button(0, true)], uiEvent.mouse(500, 400), [...uiEvent.mouse(500, 400), ...uiEvent.button(0, false)]]);
  // On the game.
  assert.ok(p.pointer('pointerdown', 500, 400)); assert.ok(p.pointer('pointerup', 50, 40), 'released over a window, still the game\'s');
  assert.deepEqual(inputs(), []);
  // Resting somewhere: Rynth's own answer counts, whatever is drawn.
  p.pointer('pointermove', 300, 300); now += 500; picture(1);
  assert.ok(!p.pointer('pointerdown', 300, 300)); p.pointer('pointerup', 300, 300);
  // A finger presses where Rynth never saw a pointer.
  assert.ok(!p.pointer('pointerdown', 60, 60, { pointerType: 'touch' }));
});

test('right and middle buttons are swapped for ImGui, and a second button held arrives as a move', () => {
  const p = page(); const { inputs } = shown(p);
  p.pointer('pointerdown', 50, 40, { button: 2, buttons: 2 });
  p.pointer('pointermove', 50, 40, { button: 1, buttons: 6 });
  p.pointer('pointermove', 50, 40, { button: 1, buttons: 2 });
  p.pointer('pointerup', 50, 40, { button: 2, buttons: 0 });
  assert.deepEqual(inputs().map((b) => b.slice(9)), [uiEvent.button(1, true), uiEvent.button(2, true), uiEvent.button(2, false), uiEvent.button(1, false)]);
});

test('a button the game holds is released to the game while Rynth has another, and the other way round', () => {
  const p = page(); shown(p);
  // The browser's own events only count when they are trusted, which a script can't make: hence the stand-in's field.
  const mouse = (kind, x, button) => p.trusted(kind, { clientX: x, clientY: 40, button });
  assert.ok(p.pointer('pointerdown', 500, 40, { button: 2, buttons: 2 })); assert.ok(mouse('mousedown', 500, 2), 'right, on the game');
  p.pointer('pointermove', 50, 40, { button: 0, buttons: 3 }); assert.ok(!mouse('mousedown', 50, 0), 'left, on the window');
  p.pointer('pointermove', 50, 40, { button: 2, buttons: 1 }); assert.ok(mouse('mouseup', 50, 2), 'the game hears its button go up');
  assert.ok(!mouse('contextmenu', 50, 2), 'but no menu opens over the window');
  assert.ok(!p.pointer('pointerup', 50, 40, { button: 0 }));
  assert.ok(!mouse('mouseup', 50, 0)); assert.ok(!mouse('click', 50, 0));
  // Rynth's button goes up first: the game's, just after, is still the game's.
  p.pointer('pointerdown', 500, 40, { button: 2, buttons: 2 }); p.pointer('pointermove', 50, 40, { button: 0, buttons: 3 });
  p.pointer('pointermove', 50, 40, { button: 0, buttons: 2 }); assert.ok(!mouse('mouseup', 50, 0));
  p.pointer('pointerup', 50, 40, { button: 2 }); assert.ok(mouse('mouseup', 50, 2));
  now += 500; assert.ok(mouse('click', 500, 0), 'later clicks are the game\'s');
});

test('the wheel, one notch at a time', () => {
  const p = page(); const { inputs } = shown(p);
  const wheel = (x) => p.fire('wheel', { clientX: x, clientY: 40, deltaX: 0, deltaY: 100, deltaMode: 0 });
  assert.ok(!wheel(50)); assert.deepEqual(inputs(), [uiEvent.wheel(-0, -1)]);
  assert.ok(wheel(500)); assert.deepEqual(inputs(), []);
});

test('the keyboard: Rynth\'s while a text box has it, the game\'s again after a press on the game', () => {
  const p = page(); const { picture, inputs } = shown(p);
  assert.ok(p.key('keydown', 'KeyW', 87, 'w'), 'nobody asked for it'); assert.ok(p.key('keyup', 'KeyW', 87, 'w'));
  assert.deepEqual(inputs(), []);
  picture(2 | 4);
  assert.ok(!p.key('keydown', 'KeyA', 65, 'a')); assert.ok(p.key('keydown', 'ShiftLeft', 16, 'Shift'), 'modifiers go to both');
  assert.deepEqual(inputs(), [[...uiEvent.key(65, true), ...uiEvent.char(97)], uiEvent.key(0xa0, true)]);
  picture(0);
  assert.ok(!p.key('keyup', 'KeyA', 65, 'a'), 'the release follows its press'); inputs();
  picture(2 | 4);
  assert.ok(p.pointer('pointerdown', 500, 400), 'the game has the press');
  assert.deepEqual(inputs(), [[...uiEvent.mouse(500, 400), ...uiEvent.button(0, true), ...uiEvent.button(0, false)]], 'and Rynth a click on nothing');
  assert.ok(p.key('keydown', 'KeyW', 87, 'w'), 'the game has the keys');
  picture(2 | 4);
  assert.ok(p.key('keydown', 'KeyS', 83, 's'), 'also when a picture from before the press comes in after it');
  p.pointer('pointerdown', 50, 40); p.pointer('pointerup', 50, 40); picture(2 | 4);
  assert.ok(!p.key('keydown', 'KeyA', 65, 'a'), 'a press on a text box right after gives Rynth the keys at once');
  p.pointer('pointerdown', 500, 400); picture(2 | 4); now += 500;
  assert.ok(!p.key('keydown', 'KeyB', 66, 'b'), 'and Rynth can have them again later');
});

test('when the windows are off, the link is down or the game holds the pointer, everything is the game\'s', () => {
  const p = page(); const { panels, picture, inputs } = shown(p, 1 | 2 | 4);
  document.pointerLockElement = {};
  assert.ok(p.pointer('pointerdown', 50, 40)); document.pointerLockElement = null;
  panels.show(false); inputs();
  assert.ok(p.pointer('pointerdown', 50, 40)); assert.ok(p.key('keydown', 'KeyA', 65, 'a'));
  panels.show(true); picture(7); panels.disconnected();
  assert.ok(p.pointer('pointerdown', 50, 40)); assert.ok(p.key('keydown', 'KeyA', 65, 'a'));
  assert.deepEqual(inputs(), []);
});

test('through the bridge: `ui` is offered, the area goes out, a texture in many pieces and a picture come back, and input arrives', async () => {
  const p = page();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rynth-'));
  const linkJson = path.join(dir, 'link.json'), origin = 'https://client.example';
  const host = await startMockHost({ linkJson });
  const bridge = await startBridge({ port: 0, origins: [origin], linkJson });
  const panels = new RynthPanels({ parent: p.parent });
  panels.show(true);
  const link = new RynthLink({
    url: `ws://127.0.0.1:${bridge.port}`, client: 'x', account: 'a', sendAction() {}, print() {}, ui: panels,
    webSocket: class extends WsClient { constructor(url) { super(url, { origin }); } },
  });
  link.connect();
  await until(() => panels.frames === 1);
  assert.ok(host.seen.hellos[0].capabilities.includes('ui'));
  assert.deepEqual(host.seen.uiViews, [{ width: 800, height: 600, scale: 1, visible: true }]);
  assert.ok(!p.pointer('pointerdown', 50, 40));
  await until(() => host.seen.uiInputs.length === 1);
  assert.deepEqual([...host.seen.uiInputs[0]], [...uiEvent.mouse(50, 40), ...uiEvent.button(0, true)]);
  link.close();
  assert.ok(p.pointer('pointerdown', 50, 40), 'the game has everything once the link is closed');
  await bridge.close(); await host.close();
});

test('without the `ui` option the capability is not offered', async () => {
  const sent = [];
  const link = new RynthLink({
    url: 'ws://x', client: 'x', account: 'a', sendAction() {}, print() {},
    webSocket: class { readyState = 1; constructor() { queueMicrotask(() => this.onopen()); } send(f) { sent.push(f); } close() {} },
  });
  link.connect();
  await until(() => sent.length === 1);
  assert.deepEqual(JSON.parse(new TextDecoder().decode(sent[0].subarray(5))).capabilities, []);
});
