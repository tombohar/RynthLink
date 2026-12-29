// A page with Rynth's windows over a stand-in game, to try clients/web/rynth_panels.ts without a game client.
//
//   npm run build
//   node panels-demo.mjs [--port 8791] [--recording FILE]
//   rynth-host ... --web-origin http://localhost:8791          (or bridge.mjs --origin http://localhost:8791)
//
// then open the address it prints. ?port=N dials another bridge port than 9191. --recording takes a file made by
// `bridge.mjs --record`: its server messages put a character in the world. It listens on this PC only.
import http from 'node:http';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

let port = 8791, recording = null;
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i += 2) {
  if (args[i] === '--port' && args[i + 1]) port = Number(args[i + 1]);
  else if (args[i] === '--recording' && args[i + 1]) recording = args[i + 1];
  else { console.error('usage: panels-demo.mjs [--port 8791] [--recording FILE]'); process.exit(2); }
}
const here = (name) => fileURLToPath(new URL(name, import.meta.url));
const files = {
  '/': [here('panels-demo.html'), 'text/html; charset=utf-8'],
  '/rynth_link.js': [here('.build/rynth_link.js'), 'text/javascript'],
  '/rynth_panels.js': [here('.build/rynth_panels.js'), 'text/javascript'],
  '/recording.jsonl': [recording, 'application/x-ndjson'],
};
http.createServer((req, res) => {
  const [file, type] = files[new URL(req.url, 'http://localhost').pathname] ?? [];
  if (!file || !fs.existsSync(file)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
  fs.createReadStream(file).pipe(res);
}).listen(port, 'localhost', () => console.log(`open http://localhost:${port}/`));
