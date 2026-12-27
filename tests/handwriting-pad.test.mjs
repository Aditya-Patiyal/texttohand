// "My handwriting": the writing page, saving and backup.
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { findChrome, serve, launch, setText, inkExtent } from './helpers/browser.mjs';
import { reset, click, saved, pageHash, write, pickChar, line, backup, importFile, useBackup } from './helpers/handwriting.mjs';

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

test('a letter written on the pad is saved, selected and drawn on the page', { skip }, async () => {
  await setText(page, 'a');
  const before = await pageHash(page);
  await click(page, 'myHandwritingBtn');
  assert.equal(await page.eval(`document.querySelector('#padNextBtn').textContent`), 'Skip');
  await write(page, line);
  assert.equal(await page.eval(`document.querySelector('#padNextBtn').textContent`), 'Next');
  await click(page, 'padCloseBtn');
  await page.sleep(500);
  const { glyphs } = await saved(page);
  assert.deepEqual(Object.keys(glyphs), ['a']);
  assert.equal(glyphs.a[0].s.length, 1);
  assert.equal(await page.eval(`document.querySelector('.font-swatch.active').dataset.id`), 'mine');
  assert.ok((await inkExtent(page)).n > 0);
  assert.notEqual(await pageHash(page), before);
});

test('undo, clear and extra versions', { skip }, async () => {
  const count = async () => ((await saved(page)).glyphs.a ?? []).map((g) => g.s.length);
  await click(page, 'myHandwritingBtn');
  await write(page, line);
  await write(page, [[0.3, 0.5], [0.7, 0.5]]);
  assert.deepEqual(await count(), [2]);
  await click(page, 'padUndoBtn');
  assert.deepEqual(await count(), [1]);
  await click(page, 'padClearBtn');
  assert.deepEqual(await count(), []);
  await click(page, 'padUndoBtn');
  assert.deepEqual(await count(), [1], 'undo brings a cleared letter back');
  for (const n of [2, 3]) {
    await click(page, 'padAddVersionBtn');
    await write(page, line);
    assert.equal((await count()).length, n);
  }
  assert.equal(await page.eval(`document.querySelector('#padAddVersionBtn').disabled`), true);
});

test('stylus pressure is recorded; a mouse is neutral', { skip }, async () => {
  await click(page, 'myHandwritingBtn');
  await write(page, line);
  await pickChar(page, 'b');
  await write(page, line, { pointerType: 'pen', force: (x, y) => 0.2 + (y % 100) / 200 });
  const { glyphs } = await saved(page);
  const pressures = (ch) => new Set(glyphs[ch][0].s[0].filter((_, i) => i % 3 === 2));
  assert.deepEqual([...pressures('a')], [0.5]);
  assert.ok(pressures('b').size > 1);
});

test('a backup round-trips, and bad files change nothing', { skip }, async () => {
  await useBackup(page, backup('ab', 2));
  const original = await saved(page);
  assert.deepEqual(JSON.parse(await page.eval('Handwriting.serialize()')), original);
  await click(page, 'myHandwritingBtn');
  const bad = [
    'not json',
    '{}',
    backup(''),
    backup('a').replace('0.06', '"x"'),
    backup('a').replace('0.06', '1e9'),
    backup('a', 4),
  ];
  for (const text of bad) {
    await page.eval(`document.querySelector('#padStatus').textContent = ''`);
    await importFile(page, text);
    assert.match(await page.eval(`document.querySelector('#padStatus').textContent`), /not a handwriting backup/);
    assert.deepEqual(await saved(page), original);
  }
});

test('delete all removes the letters and goes back to a normal font', { skip }, async () => {
  await useBackup(page, backup('ab'));
  await click(page, 'myHandwritingBtn');
  await click(page, 'padDeleteAllBtn');
  await click(page, 'padCloseBtn');
  await page.sleep(500);
  assert.equal(await saved(page), null);
  assert.equal(await page.eval(`document.querySelector('.font-swatch.active').dataset.id`), 'reenie');
  assert.equal(await page.eval(`document.querySelector('.font-swatch[data-id="mine"]')`), null);
});

test('a full disk is reported and the letter still works', { skip }, async () => {
  await click(page, 'myHandwritingBtn');
  await page.eval(`Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); }`);
  await write(page, line);
  assert.match(await page.eval(`document.querySelector('#padStatus').textContent`), /could not save/);
  assert.equal(await page.eval('Handwriting.doneCount()'), 1);
});
