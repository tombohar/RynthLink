// clients/web/rynth_shapes.ts: DRAW3D bodies as triangles, and the camera, checked by projecting a point both ways.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cameraBody, shapeSet } from '../.build/rynth_shapes.js';

function draw3d(landblock, shapes, count = shapes.length) {
  const out = new Uint8Array(8 + shapes.reduce((n, s) => n + 5 + 4 * s.f.length, 0));
  const v = new DataView(out.buffer);
  v.setUint32(0, landblock, true); v.setUint32(4, count, true);
  let at = 8;
  for (const s of shapes) {
    v.setUint8(at, s.kind); v.setUint32(at + 1, s.argb, true); at += 5;
    for (const n of s.f) { v.setFloat32(at, n, true); at += 4; }
  }
  return out;
}
const TRI = { kind: 3, argb: 0xffff0000, f: [0, 5, 0, 1, 5, 0, 0, 5, 1] };
const LINE = { kind: 1, argb: 0xff00ff00, f: [0, 1, 0, 0, 3, 10, 0.5] };
const RING = { kind: 2, argb: 0x800000ff, f: [20, 2, 30, 4, 0.25, 1] };
const axis = (groups, n) => groups.flatMap((g) => [...g.positions].filter((_, i) => i % 3 === n));
const near = (a, b, by = 0.001) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);

test('a triangle comes through as it is', () => {
  const { landblock, groups } = shapeSet(draw3d(0xa9b40000, [TRI]));
  assert.equal(landblock, 0xa9b40000);
  assert.equal(groups.length, 1);
  assert.deepEqual([...groups[0].positions], TRI.f);
  assert.deepEqual([...groups[0].colors.slice(0, 3)], [1, 0, 0]);
  assert.equal(groups[0].alpha, 1);
});

test('thickness is half the width, of a line and of a ring', () => {
  const x = axis(shapeSet(draw3d(0xa9b40000, [LINE])).groups, 0);
  near(Math.min(...x), -0.5); near(Math.max(...x), 0.5);
  const ring = shapeSet(draw3d(0xa9b40000, [RING])).groups, z = axis(ring, 2);
  const r = axis(ring, 0).map((v, i) => Math.hypot(v - 20, z[i] - 30));
  near(Math.min(...r), 3.75); near(Math.max(...r), 4.25);
  near(Math.max(...axis(ring, 1)), 3);
});

test('an empty set, a cut-off one, an unknown kind, a bad number and too many', () => {
  assert.deepEqual(shapeSet(draw3d(0, [])), { landblock: 0, groups: [] });
  assert.equal(shapeSet(new Uint8Array(4)), null);
  assert.equal(shapeSet(draw3d(0xa9b40000, [TRI], 2)), null);
  assert.equal(shapeSet(draw3d(0xa9b40000, [TRI]).subarray(0, 30)), null);
  const triangles = (shapes) => shapeSet(draw3d(0xa9b40000, shapes)).groups[0].indices.length / 3;
  assert.equal(triangles([TRI, { kind: 9, argb: 0, f: [1] }, TRI]), 1);
  assert.equal(triangles([{ ...TRI, f: [NaN, ...TRI.f.slice(1)] }, TRI]), 1);
  assert.equal(triangles(Array.from({ length: 9000 }, () => TRI)), 8192);
});

test('the camera takes a point of the landblock to where the page draws it', () => {
  // A camera at (1000, 30, 2000) that looks along -z: projection * view, by column, WebGL depth.
  const f = 1.5, near0 = 0.1, far = 4000, a = (far + near0) / (near0 - far), b = 2 * far * near0 / (near0 - far);
  const m = [f, 0, 0, 0, 0, f, 0, 0, 0, 0, a, -1, -1000 * f, -30 * f, -2000 * a + b, 2000];
  const corner = { x: 960, z: 1920 };
  const body = cameraBody(0x050a0000, m, corner, 1200, 800);
  const v = new DataView(body.buffer);
  assert.equal(body.length, 76);
  assert.equal(v.getUint32(0, true), 0x050a0000);
  assert.deepEqual([v.getFloat32(68, true), v.getFloat32(72, true)], [1200, 800]);
  const p = [45, 28, 60, 1], w = [corner.x + 45, 28, corner.z + 60, 1];
  const rynth = [0, 1, 2, 3].map((c) => p.reduce((n, x, r) => n + x * v.getFloat32(4 + 4 * (r * 4 + c), true), 0));
  const page = [0, 1, 2, 3].map((r) => w.reduce((n, x, c) => n + x * m[c * 4 + r], 0));
  near(rynth[0], page[0], 0.01); near(rynth[1], page[1], 0.01); near(rynth[3], page[3], 0.01);
  near(rynth[3], 20, 0.01);
  near(rynth[2], (page[2] + page[3]) / 2, 0.01);
});
