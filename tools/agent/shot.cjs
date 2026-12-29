// Browser-Check: node tools/agent/shot.cjs <ausgabe.png> [?query] [wartezeit-ms]
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const path = require('node:path');

(async () => {
  const [out, query = '', wait = '6000'] = process.argv.slice(2);
  if (!out) throw new Error('Ausgabedatei fehlt');
  const port = 8137;
  const server = spawn(process.execPath, [path.join(__dirname, '../../scripts/serve.mjs'), String(port)], { stdio: ['ignore', 'pipe', 'inherit'] });
  let browser;
  try {
    await new Promise((res, rej) => { server.stdout.once('data', res); server.once('exit', () => rej(new Error('Server startet nicht'))); });
    browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const errors = new Set();
    page.on('pageerror', (e) => errors.add(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.add(m.text()));
    await page.goto(`http://localhost:${port}/${query}`, { waitUntil: 'load', timeout: 90000 });
    await page.waitForTimeout(Number(wait));
    await page.screenshot({ path: out, timeout: 120000 });
    console.log(errors.size ? `Fehler:\n${[...errors].slice(0, 8).map((e) => e.slice(0, 200)).join('\n')}` : 'keine Konsolenfehler');
  } finally {
    await browser?.close();
    server.kill();
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
