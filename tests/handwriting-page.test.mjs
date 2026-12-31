// "My handwriting": the user's letters on the rendered page.
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { findChrome, serve, launch, setText, pageCount, inkExtent } from './helpers/browser.mjs';
import { reset, click, pageHash, backup, useBackup } from './helpers/handwriting.mjs';

const chrome = findChrome();
const skip = !chrome && 'Chrome not found';
let server, page;

before(async () => {
  if (!chrome) return;
  server = await serve();
  page = await launch(chrome);
  await page.goto(server.url);
});
beforeEach(async () => {
  if (chrome) await reset(page, server.url);
});
after(async () => {
  await page?.close();
  server?.close();
});

test('characters not written use the fallback font', { skip }, async () => {
  await useBackup(page, backup('a'));
  await setText(page, 'a');
  const onlyA = (await inkExtent(page)).n;
  await setText(page, 'aZ');
  assert.ok((await inkExtent(page)).n > onlyA, 'Z is drawn');
  assert.equal(await page.eval(`document.querySelector('#padFallbackSelect').value`), 'caveat');
});

test('curly quotes from pasted text use the straight quotes the user wrote', { skip }, async () => {
  await useBackup(page, backup(`'"`));
  await setText(page, `'"`);
  const straight = await pageHash(page);
  await setText(page, '\u2019\u201d');
  assert.equal(await pageHash(page), straight);
});

test('letters survive a reload and render the same', { skip }, async () => {
  await useBackup(page, backup('abc', 3));
  await setText(page, 'abc cab aaa');
  const hash = await pageHash(page);
  await page.goto(server.url);
  await page.sleep(500);
  assert.equal(await page.eval(`document.querySelector('.font-swatch.active').dataset.id`), 'mine');
  assert.equal(await pageHash(page), hash);
});

test('a letter with several versions never repeats one twice in a row', { skip }, async () => {
  await useBackup(page, backup('a', 3));
  const picks = await page.eval(`(() => {
    const pick = Handwriting.createPicker(7, (i, s, k) => { const v = Math.sin(i * 12.9898 + k * 78.233 + s * 0.1103) * 43758.5453; return v - Math.floor(v); });
    return Array.from({ length: 200 }, () => Handwriting.versionsOf('a').indexOf(pick('a')));
  })()`);
  assert.ok(picks.every((p, i) => p >= 0 && p !== picks[i - 1]));
  assert.equal(new Set(picks).size, 3);
});

test('long words stay inside the margin and the PDF has every page', { skip }, async () => {
  await useBackup(page, backup('abcdefghijklmnopqrstuvwxyz', 2));
  await setText(page, 'w'.repeat(300));
  const { maxX, width } = await inkExtent(page);
  assert.ok(maxX > width / 2 && maxX <= width - 0.8 * 150 + 2, `ink ends at ${maxX} of ${width}`);
  await setText(page, Array(200).fill('the quick brown fox jumps over the lazy dog').join(' '));
  const canvases = await pageCount(page);
  assert.ok(canvases > 1);
  const pdfPages = await page.eval(`new Promise(resolve => {
    const api = window.jspdf.jsPDF.API, save = api.save;
    api.save = function () { api.save = save; resolve(this.getNumberOfPages()); };
    document.querySelector('#downloadPdfBtn').click();
  })`);
  assert.equal(pdfPages, canvases);
});

test('selected text alone can use my handwriting', { skip }, async () => {
  await useBackup(page, backup('ab'));
  await page.eval(`document.querySelector('.font-swatch[data-id="reenie"]').click()`);
  await setText(page, 'ab ab');
  const plain = await pageHash(page);
  await page.eval(`(() => {
    const t = document.querySelector('#textInput'); t.setSelectionRange(0, 2); t.dispatchEvent(new Event('select'));
    const c = document.querySelector('#ovFontToggle'); c.click();
    document.querySelector('#ovFontSelect').value = 'mine';
    document.querySelector('#applySelectionBtn').click();
  })()`);
  await page.sleep(500);
  assert.notEqual(await pageHash(page), plain);
});
