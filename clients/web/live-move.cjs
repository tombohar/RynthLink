// Like live-drive.cjs, then Rynth moves: CMDS is a ';' list of chat lines (default '/ra dunnav-explore'), WATCH seconds of
// position samples follow, SAMPLE=ms samples the position every 150 ms after each command (for a jump). ACCT (a new account
// each run), NAME (a new character name each run), OUT_DIR, CHROME as there.
const { chromium } = require('playwright');
const S = process.env.OUT_DIR || '.';
const IN_WORLD = '(() => { const c = window.acDebug && window.acDebug.collisionState && window.acDebug.collisionState(); return !!(c && c.x > 0 && c.loginComplete !== false); })()';
const POS = `(() => { const c = window.acDebug.collisionState(); return c ? { x: +c.x.toFixed(1), y: +c.y.toFixed(1), z: +(c.z||0).toFixed(1), cell: c.cellId ?? c.cell } : null; })()`;
const CREATE = () => `(() => { const ui = window.__ac && window.__ac.gameUI;
  if (!ui || !ui.ui || ui.ui.currentScreen !== 'character-create' || !ui.wizard || !ui.callbacks || !ui.callbacks.onCharacterCreated) return false;
  if (ui.pinChargenRandom) { ui.pinChargenRandom(7); ui.showCharacterCreate(); }
  ui.wizard.name = ${JSON.stringify(process.env.NAME || 'Rynth Walker')}; ui.callbacks.onCharacterCreated(ui.wizard); return true; })()`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await (await b.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  const acct = process.env.ACCT || 'rynthmove1';
  const url = `http://localhost:3000/?ace&agent&debug&bridge=ws://localhost:9090&account=${acct}&password=${acct}&rynth=ws://127.0.0.1:7777`;
  const chat = []; const all = [];
  page.on('console', (m) => { const t = m.text(); all.push(t); if (t.startsWith('[AC:Chat]')) chat.push(t); if (/\[Rynth\]/.test(t)) console.log('[page]', t.slice(0, 160)); });
  page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 300)));
  await page.goto(url);
  let sent = 0, inWorld = false;
  for (let i = 0; i < 90 && !inWorld; i++) {
    await sleep(2000);
    if (!sent || Date.now() - sent > 20000) { if (await page.evaluate(CREATE()).catch(() => false)) { sent = Date.now(); console.log('created character'); } }
    inWorld = await page.evaluate(IN_WORLD).catch(() => false);
  }
  console.log('in world:', inWorld); if (!inWorld) { await b.close(); process.exit(1); }
  await sleep(8000);
  console.log('start', JSON.stringify(await page.evaluate(POS)));
  for (const cmd of (process.env.CMDS || '/ra dunnav-explore').split(';')) {
    console.log('>>', cmd); await page.evaluate((c) => window.__ac.gameUI.callbacks.onChatSend(c), cmd);
    if (process.env.SAMPLE) { const pts = []; for (let k = 0; k < Number(process.env.SAMPLE) / 150; k++) { await sleep(150); pts.push(await page.evaluate(POS)); }
      const r = (f) => { const v = pts.filter(Boolean).map((p) => p[f]); return v.length ? [Math.min(...v), Math.max(...v)] : null; };
      console.log('   samples', pts.length, 'x', JSON.stringify(r('x')), 'y', JSON.stringify(r('y')), 'z', JSON.stringify(r('z'))); }
    await sleep(1500); chat.splice(0).filter((l) => /RynthAi|RynthNav|Rynth\]/.test(l)).slice(0, 6).forEach((l) => console.log('   ', l.slice(0, 170)));
  }
  const dur = Number(process.env.WATCH || 40);
  for (let t = 0; t < dur; t += 4) {
    await sleep(4000);
    console.log('t+' + (t + 4), JSON.stringify(await page.evaluate(POS)));
    chat.splice(0).filter((l) => /RynthAi|RynthNav|Rynth\]/.test(l)).slice(0, 3).forEach((l) => console.log('   ', l.slice(0, 170)));
  }
  await page.screenshot({ path: `${S}/live-move.png` });
  require('fs').writeFileSync(`${S}/live-move-console.txt`, all.join('\n'));
  await page.evaluate(() => window.__ac.gameUI.callbacks.onChatSend('/ra stop'));
  await sleep(3000); console.log('after stop', JSON.stringify(await page.evaluate(POS)));
  await b.close();
})();
