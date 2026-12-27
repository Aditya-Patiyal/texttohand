// Full-screen page where the user writes each character once (or up to three times).
// Every finished stroke is saved straight away, so closing never loses letters.
window.LetterPad = (() => {
"use strict";

const HW = window.Handwriting;

// The square drawing box in ems: 0.8 above the baseline, 0.32 below it.
const BOX = 1.12, ABOVE = 0.8;
const CAP_LINE = 0.62, MID_LINE = 0.45;
const GUIDE_FONT_SIZE = 0.866; // makes Arial's capitals and small letters meet those lines
const MIN_STEP = 0.008;        // ignore pointer moves smaller than this
const SAMPLE = "The quick brown fox jumps over 12 lazy dogs";

const $ = id => document.getElementById(id);
const el = {
  dialog: $("letterPad"), close: $("padCloseBtn"), progress: $("padProgress"), strip: $("padStrip"),
  current: $("padCurrent"), canvas: $("padCanvas"), versions: $("padVersions"), addVersion: $("padAddVersionBtn"),
  undo: $("padUndoBtn"), clear: $("padClearBtn"), back: $("padBackBtn"), next: $("padNextBtn"),
  preview: $("padPreview"), fallback: $("padFallbackSelect"), status: $("padStatus"),
  exportBtn: $("padExportBtn"), importBtn: $("padImportBtn"), importFile: $("padImportFile"), deleteAll: $("padDeleteAllBtn"),
};
const ctx = el.canvas.getContext("2d");

let opts = null;       // { fonts, ensureFont, fallbackFont, onClose } from app.js
let changed = false;
let index = 0;         // position in HW.CHARS
let versions = [[]];   // strokes of each version of the current character, in box coordinates
let version = 0;
let history = [];      // earlier strokes of the version on screen, for Undo
let active = null;     // { id, stroke, isPen } while the pointer is down

const char = () => HW.CHARS[index];
const strokes = () => versions[version];

// ---------- saving ----------

function report(saved) {
  changed = true;
  el.status.textContent = saved ? "" : "This browser could not save your letters. Download a backup before you close the page.";
}

function commit() {
  const drawn = versions.filter(v => v.length > 0);
  report(HW.setVersions(char(), drawn.map(HW.makeGlyph)));
  refresh();
}

function loadChar(i) {
  index = i;
  versions = HW.versionsOf(char()).map(g => {
    const offset = (BOX - g.w) / 2; // saved letters start at the left edge; show them centred
    return g.s.map(s => s.map((v, k) => (k % 3 === 0 ? v + offset : v)));
  });
  if (versions.length === 0) versions = [[]];
  showVersion(0);
  const btn = el.strip.children[i];
  el.strip.scrollLeft = btn.offsetLeft - (el.strip.clientWidth - btn.offsetWidth) / 2;
}

function showVersion(v) {
  version = v;
  history = [];
  active = null;
  refresh();
}

// ---------- screen ----------

function buildStrip() {
  el.strip.innerHTML = "";
  HW.CHARS.forEach((ch, i) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "pad-char";
    btn.textContent = ch;
    btn.addEventListener("click", () => loadChar(i));
    el.strip.appendChild(btn);
  });
}

function refresh() {
  HW.CHARS.forEach((ch, i) => {
    const btn = el.strip.children[i];
    const done = HW.versionsOf(ch).length > 0;
    btn.classList.toggle("done", done);
    btn.classList.toggle("active", i === index);
    btn.setAttribute("aria-label", `${ch}${done ? ", done" : ", not written yet"}`);
    if (i === index) btn.setAttribute("aria-current", "true"); else btn.removeAttribute("aria-current");
  });
  el.progress.textContent = `${HW.doneCount()} of ${HW.CHARS.length} written`;
  el.current.textContent = char();

  el.versions.innerHTML = "";
  if (versions.length > 1) versions.forEach((_, v) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "pad-version" + (v === version ? " active" : "");
    btn.textContent = v + 1;
    btn.setAttribute("aria-label", `Version ${v + 1}`);
    btn.setAttribute("aria-pressed", String(v === version));
    btn.addEventListener("click", () => showVersion(v));
    el.versions.appendChild(btn);
  });
  const empty = strokes().length === 0;
  el.addVersion.disabled = versions.length >= HW.MAX_VERSIONS || versions.some(v => v.length === 0);
  el.undo.disabled = empty && history.length === 0;
  el.clear.disabled = empty;
  el.back.disabled = index === 0;
  el.next.textContent = index === HW.CHARS.length - 1 ? "Finish" : empty ? "Skip" : "Next";
  el.exportBtn.disabled = el.deleteAll.disabled = !HW.hasAny();
  drawPad();
  drawPreview();
}

// Matches a canvas's pixels to its size on screen; returns its CSS size.
function fitCanvas(canvas, context) {
  const w = canvas.clientWidth, h = canvas.clientHeight, dpr = window.devicePixelRatio || 1;
  const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
  if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
  context.setTransform(dpr, 0, 0, dpr, 0, 0);
  context.clearRect(0, 0, w, h);
  return { w, h };
}

const cssVar = name => getComputedStyle(document.body).getPropertyValue(name).trim();

function drawPad() {
  const { w } = fitCanvas(el.canvas, ctx);
  if (!w) return;
  const scale = w / BOX;
  const text = cssVar("--text");
  ctx.save();
  ctx.scale(scale, scale);
  ctx.translate(0, ABOVE);

  [[-CAP_LINE, 0.18], [-MID_LINE, 0.18], [0, 0.6]].forEach(([y, alpha], i) => {
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = i === 2 ? cssVar("--accent") : text;
    ctx.lineWidth = (i === 2 ? 2 : 1) / scale;
    ctx.setLineDash(i === 1 ? [0.02, 0.02] : []);
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(BOX, y); ctx.stroke();
  });
  ctx.setLineDash([]);
  ctx.restore();

  // The guide only shows size and position, so it fades once writing starts.
  // Drawn at pixel scale because browsers handle sub-pixel font sizes poorly.
  ctx.save();
  ctx.globalAlpha = strokes().length || active ? 0.05 : 0.16;
  ctx.fillStyle = text;
  ctx.font = `${GUIDE_FONT_SIZE * scale}px Arial, Helvetica, sans-serif`;
  ctx.textAlign = "center";
  ctx.fillText(char(), w / 2, ABOVE * scale);
  ctx.restore();

  const all = active ? [...strokes(), active.stroke] : strokes();
  if (all.length) {
    ctx.save();
    ctx.translate(0, ABOVE * scale);
    HW.draw(ctx, { s: all }, scale, text, { boldness: 0.5 });
    ctx.restore();
  }
}

// A sample line in the user's letters; characters still missing are shown faintly
// in the fallback font.
function drawPreview() {
  const pctx = el.preview.getContext("2d");
  const { w, h } = fitCanvas(el.preview, pctx);
  if (!w) return;
  const font = opts.fallbackFont();
  const color = cssVar("--text");
  const pick = HW.createPicker(1, () => 0.5);
  const setFont = size => { pctx.font = `${font.weight} ${size}px "${font.family}", cursive`; };
  setFont(100);
  const items = [...SAMPLE].map(ch => {
    const glyph = pick(ch);
    return { ch, glyph, w: ch === " " ? HW.SPACE_WIDTH : glyph ? glyph.w : pctx.measureText(ch).width / 100 };
  });
  const size = Math.min(h / BOX, w / items.reduce((sum, it) => sum + it.w, 0));
  setFont(size);
  pctx.fillStyle = color;
  let x = 0;
  const y = h / 2 + size * 0.24;
  items.forEach(it => {
    pctx.save();
    pctx.translate(x, y);
    if (it.glyph) HW.draw(pctx, it.glyph, size, color, { boldness: 0.5 });
    else { pctx.globalAlpha = 0.3; pctx.fillText(it.ch, 0, 0); }
    pctx.restore();
    x += it.w * size;
  });
}

// ---------- drawing with finger, stylus or mouse ----------

function addPoint(e) {
  const rect = el.canvas.getBoundingClientRect();
  const clamp = v => Math.min(1, Math.max(0, v));
  const x = clamp((e.clientX - rect.left) / rect.width) * BOX;
  const y = clamp((e.clientY - rect.top) / rect.height) * BOX - ABOVE;
  const s = active.stroke, n = s.length;
  if (n >= HW.MAX_POINTS * 3) return;
  if (n && Math.hypot(x - s[n - 3], y - s[n - 2]) < MIN_STEP) return;
  s.push(x, y, active.isPen ? clamp(e.pressure) : 0.5);
}

el.canvas.addEventListener("pointerdown", e => {
  if (active || e.button !== 0 || strokes().length >= HW.MAX_STROKES) return;
  e.preventDefault();
  el.canvas.setPointerCapture(e.pointerId);
  active = { id: e.pointerId, stroke: [], isPen: e.pointerType === "pen" };
  addPoint(e);
  drawPad();
});
el.canvas.addEventListener("pointermove", e => {
  if (!active || e.pointerId !== active.id) return;
  const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
  (events.length ? events : [e]).forEach(addPoint);
  drawPad();
});
el.canvas.addEventListener("pointerup", e => {
  if (!active || e.pointerId !== active.id) return;
  const { stroke } = active;
  active = null;
  history.push(strokes());
  versions[version] = [...strokes(), stroke];
  commit();
});
// The system took the gesture over (a call, a swipe from the edge): drop the stroke.
el.canvas.addEventListener("pointercancel", e => {
  if (!active || e.pointerId !== active.id) return;
  active = null;
  drawPad();
});

// ---------- buttons ----------

function undo() {
  if (el.undo.disabled || active) return;
  versions[version] = history.length ? history.pop() : strokes().slice(0, -1);
  commit();
}
el.undo.addEventListener("click", undo);
el.dialog.addEventListener("keydown", e => {
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") { e.preventDefault(); undo(); }
});
el.clear.addEventListener("click", () => {
  history.push(strokes());
  versions[version] = [];
  commit();
});
el.addVersion.addEventListener("click", () => {
  versions.push([]);
  showVersion(versions.length - 1);
});
el.back.addEventListener("click", () => loadChar(index - 1));
el.next.addEventListener("click", () => {
  if (index === HW.CHARS.length - 1) el.dialog.close();
  else loadChar(index + 1);
});
el.close.addEventListener("click", () => el.dialog.close());
el.dialog.addEventListener("close", () => { active = null; opts.onClose(changed); });

el.fallback.addEventListener("change", () => {
  report(HW.setFallbackFontId(el.fallback.value));
  opts.ensureFont(opts.fallbackFont()).then(drawPreview);
});

// ---------- backup ----------

el.exportBtn.addEventListener("click", () => {
  const url = URL.createObjectURL(new Blob([HW.serialize()], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "my-handwriting.json";
  el.dialog.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
});
el.importBtn.addEventListener("click", () => el.importFile.click());
el.importFile.addEventListener("change", async () => {
  const file = el.importFile.files[0];
  el.importFile.value = ""; // so the same file can be chosen again
  if (!file) return;
  try {
    if (file.size > HW.MAX_FILE_BYTES) throw new Error("That file is too large to be a handwriting backup.");
    const backup = HW.parseBackup(await file.text());
    if (HW.hasAny() && !window.confirm("Replace the letters on this device with the ones in this backup?")) return;
    report(HW.replaceAll(backup));
    el.fallback.value = opts.fallbackFont().id;
    opts.ensureFont(opts.fallbackFont()).then(drawPreview);
    loadChar(0);
  } catch (err) {
    el.status.textContent = err.message;
  }
});
el.deleteAll.addEventListener("click", () => {
  if (!window.confirm("Delete all your letters from this device? Without a backup they cannot be recovered.")) return;
  report(HW.clearAll());
  loadChar(0);
});

// ---------- open ----------

new ResizeObserver(() => { if (el.dialog.open) { drawPad(); drawPreview(); } }).observe(el.canvas);

function open(options) {
  opts = options;
  changed = false;
  el.status.textContent = "";
  if (!el.strip.children.length) buildStrip();
  el.fallback.innerHTML = opts.fonts.map(f => `<option value="${f.id}">${f.label}</option>`).join("");
  el.fallback.value = opts.fallbackFont().id;
  el.dialog.showModal();
  const firstMissing = HW.CHARS.findIndex(ch => HW.versionsOf(ch).length === 0);
  loadChar(Math.max(0, firstMissing));
  opts.ensureFont(opts.fallbackFont()).then(drawPreview);
}

return { open };
})();
