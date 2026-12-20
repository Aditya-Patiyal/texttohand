// The fault report's appendix checks for texttohand, as automated tests.
// Run: node --test tests/   (needs Chrome; set CHROME_PATH if it is not found)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { findChrome, serve, launch, setText, setSelect, pageCount, inkExtent } from './helpers/browser.mjs';

const chrome = findChrome();
const skip = !chrome && 'Chrome not found';
const SENTENCE = 'The quick brown fox jumps over the lazy dog.';
let server, page;

before(async () => {
  if (!chrome) return;
  server = await serve();
  page = await launch(chrome);
  await page.goto(server.url);
});

after(async () => {
  await page?.close();
  server?.close();
});

test('empty text gives one page with no ink', { skip }, async () => {
  await setSelect(page, 'pageTypeSelect', 'blank');
  await setText(page, '');
  assert.equal(await pageCount(page), 1);
  await page.eval(`(() => { const c = document.querySelector('#textureCheckbox'); if (c.checked) c.click(); })()`);
  await page.sleep(300);
  assert.equal((await inkExtent(page)).n, 0);
});

test('a short sentence gives one page', { skip }, async () => {
  await setText(page, SENTENCE);
  assert.equal(await pageCount(page), 1);
  assert.ok((await inkExtent(page)).n > 0, 'the sentence is drawn');
});

test('400 sentences paginate to 15 pages', { skip }, async () => {
  await setSelect(page, 'pageSizeSelect', 'a4');
  await setText(page, Array(400).fill(SENTENCE).join(' '));
  assert.equal(await pageCount(page), 15);
});

test('A4 is 1241x1754 and Letter is 1275x1650', { skip }, async () => {
  const size = () => page.eval(`(c => c.width + 'x' + c.height)(document.querySelector('#pages canvas'))`);
  await setSelect(page, 'pageSizeSelect', 'a4');
  assert.equal(await size(), '1241x1754');
  await setSelect(page, 'pageSizeSelect', 'letter');
  assert.equal(await size(), '1275x1650');
});

test('the PDF button builds one PDF page per canvas', { skip }, async () => {
  await setText(page, Array(400).fill(SENTENCE).join(' '));
  const canvases = await pageCount(page);
  // Stub jsPDF's save so no file is written, and read the page count instead.
  const pdfPages = await page.eval(`new Promise(resolve => {
    const api = window.jspdf.jsPDF.API, save = api.save;
    api.save = function () { api.save = save; resolve(this.getNumberOfPages()); };
    document.querySelector('#downloadPdfBtn').click();
  })`);
  assert.equal(pdfPages, canvases);
  assert.equal(pdfPages, 15);
});
