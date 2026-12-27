// Actions shared by the "My handwriting" tests.
import { setSelect, setChecked } from './browser.mjs';

/** Opens a clean app: no saved letters, plain white paper, no random corrections. */
export async function reset(page, url) {
  await page.sleep(300); // let any pending autosave finish before clearing
  await page.eval('localStorage.clear()');
  await page.goto(url);
  await page.eval('window.confirm = () => true');
  await setSelect(page, 'pageTypeSelect', 'blank');
  await setChecked(page, 'textureCheckbox', false);
  await setChecked(page, 'correctionsCheckbox', false);
}

export const click = (page, id) => page.eval(`document.getElementById('${id}').click()`);
export const saved = (page) => page.eval(`JSON.parse(localStorage.getItem('tth_handwriting'))`);
export const pageHash = (page) => page.eval(`(() => {
  const c = document.querySelector('#pages canvas');
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let h = 0; for (let i = 0; i < d.length; i++) h = (h * 31 + d[i]) | 0; return h;
})()`);

/** Writes on the pad; points are fractions of the box. */
export async function write(page, points, opts) {
  const r = await page.eval(`(() => { const r = document.querySelector('#padCanvas').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width }; })()`);
  await page.stroke(points.map(([x, y]) => [r.x + x * r.w, r.y + y * r.w]), opts);
}
export const pickChar = (page, ch) => page.eval(`[...document.querySelectorAll('.pad-char')].find(b => b.textContent === ${JSON.stringify(ch)}).click()`);
export const line = [[0.4, 0.3], [0.45, 0.45], [0.5, 0.6], [0.55, 0.7]];

/** A backup with a wide zigzag for each of `chars`. */
export const backup = (chars, versions = 1) => JSON.stringify({
  format: 'tth-handwriting', version: 1, fallbackFontId: 'caveat',
  glyphs: Object.fromEntries([...chars].map((ch) => [ch, Array.from({ length: versions }, (_, v) => ({ w: 0.5 + v * 0.1, s: [[0.06, 0, 0.5, 0.2, -0.45, 0.5, 0.44 + v * 0.1, 0, 0.5]] }))])),
});
export async function importFile(page, text) {
  await page.eval(`(() => {
    const dt = new DataTransfer(); dt.items.add(new File([${JSON.stringify(text)}], 'b.json'));
    const i = document.querySelector('#padImportFile'); i.files = dt.files; i.dispatchEvent(new Event('change'));
  })()`);
  await page.sleep(200);
}
export async function useBackup(page, text) {
  await click(page, 'myHandwritingBtn');
  await importFile(page, text);
  await click(page, 'padCloseBtn');
  await page.sleep(500);
}
