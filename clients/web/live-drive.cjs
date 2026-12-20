// Drives the web client (with dreamweave-web-poc.patch applied, served by Vite on :3000) through a login on a local ACE,
// makes a character, enters the world and types Rynth commands into the chat box. Run it from the web client's folder
// (it needs that folder's `playwright`). Env: OUT_DIR for the screenshots and console log, CHROME for the browser path.
const { chromium } = require('playwright');
const S = process.env.OUT_DIR || '.';
const IN_WORLD = '(() => { const c = window.acDebug && window.acDebug.collisionState && window.acDebug.collisionState(); return !!(c && c.x > 0 && c.loginComplete !== false); })()';
const CREATE = `(() => { const ui = window.__ac && window.__ac.gameUI;
  if (!ui || !ui.ui || ui.ui.currentScreen !== 'character-create' || !ui.wizard || !ui.callbacks || !ui.callbacks.onCharacterCreated) return false;
  if (ui.pinChargenRandom) { ui.pinChargenRandom(7); ui.showCharacterCreate(); }
  ui.wizard.name = 'Rynth Probe'; ui.callbacks.onCharacterCreated(ui.wizard); return true; })()`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await (await b.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  const url = 'http://localhost:3000/?ace&agent&debug&bridge=ws://localhost:9090&account=rynthlive4&password=rynthlive4&rynth=ws://127.0.0.1:7777';
  const chat = []; const allc = []; page.on('console', (m) => { const t = m.text(); allc.push(t); if (t.startsWith('[AC:Chat]')) chat.push(t); if (/Rynth\]|error/i.test(t) && !/DatCache|GL Driver/.test(t)) console.log('[page]', t.slice(0, 200)); });
  page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 300)));
  await page.goto(url);
  let sent = 0, inWorld = false;
  for (let i = 0; i < 90 && !inWorld; i++) {
    await sleep(2000);
    if (!sent || Date.now() - sent > 20000) { if (await page.evaluate(CREATE).catch(() => false)) { sent = Date.now(); console.log('created character'); } }
    inWorld = await page.evaluate(IN_WORLD).catch(() => false);
  }
  console.log('in world:', inWorld);
  await page.screenshot({ path: `${S}/live-world.png` });
  if (!inWorld) { await b.close(); process.exit(1); }
  await sleep(8000);
  await page.evaluate(`(() => { window.__chat = []; const ui = window.__ac.gameUI; const o = ui.addSystemMessage.bind(ui); ui.addSystemMessage = (t, ...r) => { window.__chat.push(String(t)); return o(t, ...r); }; })()`);
  for (const cmd of ['/ra help', '/rynth', '/ra start']) {
    console.log('>>', cmd);
    await page.evaluate((c) => window.__ac.gameUI.callbacks.onChatSend(c), cmd);
    await sleep(cmd === '/ra start' ? 12000 : 3000);
    const got = chat.splice(0);
    console.log('  Rynth printed', got.length, 'line(s)'); got.slice(0, 3).forEach((l) => console.log('   ', l.slice(0, 150)));
  }
  await page.screenshot({ path: `${S}/live-after.png` });
  require('fs').writeFileSync(`${S}/live-console.txt`, allc.join('\n'));
  await sleep(5000);
  await b.close();
})();
