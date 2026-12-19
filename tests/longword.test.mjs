// TTH-02: a word wider than the line must wrap inside the right margin.
// Run: node --test tests/   (needs Chrome; set CHROME_PATH if it is not found)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { findChrome, serve, launch, setText, setSelect, setChecked, inkExtent, pageCount } from './helpers/browser.mjs';

const chrome = findChrome();
let server, page;

before(async () => {
  if (!chrome) return;
  server = await serve();
  page = await launch(chrome);
  await page.goto(server.url);
  // Plain white paper so ruled lines and paper grain are not counted as ink.
  await setSelect(page, 'pageSizeSelect', 'letter');
  await setSelect(page, 'pageTypeSelect', 'blank');
  await setChecked(page, 'textureCheckbox', false);
  await setChecked(page, 'agedCheckbox', false);
});

after(async () => {
  await page?.close();
  server?.close();
});

const rightMarginX = async () => {
  const marginIn = await page.eval(`parseFloat(document.querySelector('#marginRange').value)`);
  const width = await page.eval(`document.querySelector('#pages canvas').width`);
  return width - marginIn * 150; // canvases are 150 DPI
};

test('300 x characters stay inside the right margin', { skip: !chrome && 'Chrome not found' }, async () => {
  await setText(page, 'x'.repeat(300));
  const ink = await inkExtent(page);
  const margin = await rightMarginX();
  assert.ok(ink.n > 0, 'the word is drawn');
  assert.ok(ink.maxX < margin, `rightmost ink at x=${ink.maxX}, right margin at x=${margin} (page ${ink.width} wide)`);
  assert.equal(await pageCount(page), 1);
});

test('a long word inside a sentence also wraps inside the margin', { skip: !chrome && 'Chrome not found' }, async () => {
  await setText(page, `See https://example.com/${'a'.repeat(250)} for details, then carry on writing normally.`);
  const ink = await inkExtent(page);
  assert.ok(ink.maxX < (await rightMarginX()), `rightmost ink at x=${ink.maxX}`);
});
