// Test helpers with no npm dependencies: a static file server for the repo and
// a minimal headless-Chrome driver over the DevTools protocol (Node 22+).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  ];
  return candidates.find((p) => p && fs.existsSync(p));
}

export function serve() {
  const server = http.createServer((req, res) => {
    let p = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!p.startsWith(ROOT)) return res.writeHead(403).end();
    if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
    if (!fs.existsSync(p)) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': MIME[path.extname(p)] || 'application/octet-stream' });
    fs.createReadStream(p).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() })));
}

export async function launch(chromePath) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'tth-chrome-'));
  const proc = spawn(chromePath, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--window-size=1280,900', 'about:blank'], { stdio: 'ignore' });
  let targets = [];
  for (let i = 0; i < 75 && !targets.length; i++) {
    try {
      // Chrome picks a free port and writes it here, so parallel test files never clash.
      const port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0];
      targets = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter((t) => t.type === 'page');
    } catch {}
    if (!targets.length) await sleep(200);
  }
  const ws = new WebSocket(targets[0].webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const pending = new Map();
  ws.onmessage = (m) => { const msg = JSON.parse(m.data); pending.get(msg.id)?.resolve(msg); pending.delete(msg.id); };
  // If Chrome goes away, fail the waiting calls instead of hanging the test run.
  let closed = false;
  ws.onclose = () => { closed = true; for (const { reject } of pending.values()) reject(new Error('Chrome closed unexpectedly')); pending.clear(); };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    if (closed) return reject(new Error('Chrome closed unexpectedly'));
    const i = ++id;
    pending.set(i, { resolve, reject });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  await send('Page.enable');
  return {
    sleep,
    send,
    /** Draws one stroke with real pointer input through [x, y] points in page pixels. */
    async stroke(points, { pointerType = 'mouse', force } = {}) {
      const at = ([x, y], type) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType, ...(force === undefined ? {} : { force: force(x, y) }) });
      await at(points[0], 'mousePressed');
      for (const p of points.slice(1)) await at(p, 'mouseMoved');
      await at(points.at(-1), 'mouseReleased');
    },
    async goto(url) { await send('Page.navigate', { url }); await sleep(1500); await this.eval('document.fonts.ready'); },
    async eval(expression) {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? 'evaluation failed');
      return r.result.result.value;
    },
    async close() { ws.close(); proc.kill(); await sleep(300); fs.rmSync(profile, { recursive: true, force: true }); },
  };
}

// ---- page actions used by the tests ----

export async function setText(page, text) {
  await page.eval(`(() => { const i = document.querySelector('#textInput'); i.value = ${JSON.stringify(text)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await page.sleep(400); // render is debounced by 90 ms
}

export async function setSelect(page, id, value) {
  await page.eval(`(() => { const s = document.querySelector('#${id}'); s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await page.sleep(400);
}

export async function setChecked(page, id, checked) {
  await page.eval(`(() => { const c = document.querySelector('#${id}'); if (c.checked !== ${checked}) c.click(); })()`);
  await page.sleep(300);
}

export const pageCount = (page) => page.eval(`document.querySelectorAll('#pages canvas').length`);

/** Horizontal extent of ink (pixels clearly darker than white paper) over all pages. */
export const inkExtent = (page) => page.eval(`(() => {
  let maxX = -1, n = 0, width = 0;
  for (const c of document.querySelectorAll('#pages canvas')) {
    width = c.width;
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] > 0 && d[i] + d[i + 1] + d[i + 2] < 450) { n++; const x = (i / 4) % c.width; if (x > maxX) maxX = x; }
    }
  }
  return { maxX, n, width };
})()`);
