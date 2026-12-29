// A stand-in for rynth-host, for testing link clients where Rynth can't run (it is a Windows program).
// Speaks the real framing and the real frame types: checks the token, answers HELLO_ACK, then behaves like
// a tiny Rynth: when it sees PlayerCreate (0xF746) it prints a line and asks the client to Identify an object;
// it answers "/ra help" with a PRINT. It records everything it received so a test can assert on it.
import net from 'node:net';
import fs from 'node:fs';

const T = { Hello: 1, ServerMessage: 2, Pose: 3, ServerTime: 4, Command: 5, ActionResult: 0x0C, ClientChat: 0x0E, BodyState: 0x0F, HelloAck: 0x81, SendAction: 0x82, Print: 0x83, SendActionTracked: 0x84, Key: 0x90, AutoRun: 0x91, Stop: 0x92, Face: 0x93, Jump: 0x94, UiView: 0x08, UiInput: 0x09, UiTexture: 0xB0, UiFrame: 0xB1 };

function frame(type, body) {
  const f = Buffer.alloc(5 + body.length);
  f.writeUInt32LE(1 + body.length, 0); f[4] = type; Buffer.from(body).copy(f, 5);
  return f;
}

/** A UI_FRAME body: one rectangle, x 10-110 and y 20-70. `flags` as in SPEC.md, Panels. */
export function uiPicture({ flags = 0, seq = 1 } = {}) {
  const b = Buffer.alloc(9 + 12 + 4 * 20 + 6 * 2 + 36); let o = 0;
  b.writeUInt32LE(seq, 0); b[4] = flags; b.writeUInt32LE(1, 5);
  b.writeUInt32LE(4, 9); b.writeUInt32LE(6, 13); b.writeUInt32LE(1, 17); o = 21;
  for (const [x, y] of [[10, 20], [110, 20], [110, 70], [10, 70]]) { b.writeFloatLE(x, o); b.writeFloatLE(y, o + 4); b.fill(255, o + 16, o + 20); o += 20; }
  for (const i of [0, 1, 2, 0, 2, 3]) { b.writeUInt16LE(i, o); o += 2; }
  for (const c of [0, 0, 800, 600]) { b.writeFloatLE(c, o); o += 4; }
  b.writeBigUInt64LE(1n, o); b.writeUInt32LE(0, o + 8); b.writeUInt32LE(0, o + 12); b.writeUInt32LE(6, o + 16);
  return b;
}

export function startMockHost({ linkJson, token = 'tok-' + Math.random().toString(36).slice(2), printText = 'Rynth: character in world', features = ['action_results', 'client_chat', 'body_state'] }) {
  const seen = { hellos: [], serverMessages: [], poses: [], times: [], commands: [], results: [], clientChat: [], bodyStates: [], uiViews: [], uiInputs: [], badToken: 0 };
  const srv = net.createServer((sock) => {
    let rx = Buffer.alloc(0), helloOk = false, tracked = false, nextId = 0;
    sock.on('data', (d) => {
      rx = Buffer.concat([rx, d]);
      while (rx.length >= 4) {
        const len = rx.readUInt32LE(0);
        if (rx.length < 4 + len) break;
        const type = rx[4], body = rx.subarray(5, 4 + len);
        rx = rx.subarray(4 + len);
        if (!helloOk) {
          if (type !== T.Hello) { sock.destroy(); return; }
          const h = JSON.parse(body.toString('utf8'));
          if (h.token !== token) { seen.badToken++; sock.destroy(); return; }
          helloOk = true; seen.hellos.push(h); tracked = (h.capabilities ?? []).includes('action_results');
          sock.write(frame(T.HelloAck, Buffer.from(JSON.stringify({ protocol: 1, commandPrefixes: ['/ra', '/rynth'], features, plugins: ['RynthAi'], optionalPlugins: [] }))));
          continue;
        }
        if (type === T.ServerMessage) {
          const copy = Buffer.from(body); seen.serverMessages.push(copy);
          if (copy.length >= 4 && copy.readUInt32LE(0) === 0xF746) {          // PlayerCreate: the character is in the world
            const p = Buffer.alloc(4 + Buffer.byteLength(printText)); p.writeUInt32LE(1, 0); p.write(printText, 4);
            sock.write(frame(T.Print, p));
            // Identify object 0x50000001; numbered (SEND_ACTION_TRACKED) when the client offered action_results, as Rynth does.
            const a = Buffer.alloc(tracked ? 12 : 8); let o = 0;
            if (tracked) { a.writeUInt32LE(++nextId, 0); o = 4; }
            a.writeUInt32LE(0x00C8, o); a.writeUInt32LE(0x50000001, o + 4);
            sock.write(frame(tracked ? T.SendActionTracked : T.SendAction, a));
          }
        } else if (type === T.ClientChat) seen.clientChat.push({ type: body.readUInt32LE(0), text: body.subarray(4).toString('utf8') });
        else if (type === T.UiView) {   // a window 100 x 50 at (10, 20): the font (white, bigger than one socket read), then one picture
          const view = { width: body.readFloatLE(0), height: body.readFloatLE(4), scale: body.readFloatLE(8), visible: body[12] === 1 };
          seen.uiViews.push(view);
          if (!view.visible) continue;
          const t = Buffer.alloc(13 + 512 * 512 * 4, 255); t.writeBigUInt64LE(1n, 0); t[8] = 1; t.writeUInt16LE(512, 9); t.writeUInt16LE(512, 11);
          sock.write(frame(T.UiTexture, t));
          sock.write(frame(T.UiFrame, uiPicture()));
        } else if (type === T.UiInput) seen.uiInputs.push(Buffer.from(body));
        else if (type === T.BodyState) seen.bodyStates.push(body[0]);
        else if (type === T.ActionResult) seen.results.push({ id: body.readUInt32LE(0), status: body[4], code: body.readUInt32LE(5) });
        else if (type === T.Pose) seen.poses.push(Buffer.from(body));
        else if (type === T.ServerTime) seen.times.push(body.readDoubleLE(0));
        else if (type === T.Command) {
          const line = body.toString('utf8'); seen.commands.push(line);
          if (line.trim() === '/ra hop') {    // a made-up command: a forward running jump at half charge
            const j = Buffer.alloc(16); j.writeFloatLE(0.5, 0); j.writeFloatLE(0, 4); j.writeFloatLE(9.5, 8); j.writeFloatLE(6, 12);
            sock.write(frame(T.Jump, j));
            return;
          }
          if (line.trim() === '/ra walk') {   // a made-up command that moves the body, to test the 0x90-0x93 frames
            const k = Buffer.alloc(6); k.writeUInt32LE(0x45000005, 0); k[4] = 1; k[5] = 1;
            sock.write(frame(T.Key, k));
            const f = Buffer.alloc(4); f.writeFloatLE(90, 0); sock.write(frame(T.Face, f));
            sock.write(frame(T.AutoRun, Buffer.from([1])));
            return;
          }
          const text = line.trim() === '/ra help' ? 'RynthAi: commands: /ra start, /ra stop' : `Rynth: no plugin took ${line}`;
          const p = Buffer.alloc(4 + Buffer.byteLength(text)); p.writeUInt32LE(1, 0); p.write(text, 4);
          sock.write(frame(T.Print, p));
        }
      }
    });
    sock.on('error', () => {});
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => {
    const port = srv.address().port;
    fs.writeFileSync(linkJson, JSON.stringify({ port, token }));
    resolve({ port, token, linkJson, seen, close: () => new Promise((r) => { srv.close(() => r()); srv.closeAllConnections?.(); }) });
  }));
}
