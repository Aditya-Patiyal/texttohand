// The user's own handwriting: letter format, storage, backup and stroke drawing.
//
// A glyph is one drawn version of a character: { w, s }.
//   w  advance width
//   s  strokes, each a flat [x, y, pressure, x, y, pressure, ...]
// Units are ems (1 = the font size) with y = 0 on the baseline and y pointing down.
window.Handwriting = (() => {
"use strict";

const STORAGE_KEY = "tth_handwriting";
const FORMAT = "tth-handwriting";
const VERSION = 1;

const CHARS = [..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,?!'\"-:;()/&@"];
const CHAR_SET = new Set(CHARS);
// Typographic characters that pasted text often has, written like their plain version.
const ALIASES = { "\u2018": "'", "\u2019": "'", "\u201c": '"', "\u201d": '"', "\u2010": "-", "\u2011": "-", "\u2013": "-", "\u2014": "-" };

const MAX_VERSIONS = 3;
const MAX_STROKES = 60;
const MAX_POINTS = 1500; // per stroke
const MAX_FILE_BYTES = 5 * 1024 * 1024;

const SPACE_WIDTH = 0.28;
const BEARING = 0.06;    // blank space on each side of a letter
const PEN_WIDTH = 0.045; // line width at boldness 0

let data = load() || empty();

function empty() { return { fallbackFontId: null, glyphs: Object.create(null) }; }

// ---------- validation, storage, backup ----------

// Returns clean data, or null if `raw` is not a handwriting file. Used for both
// imported files and localStorage, so nothing unchecked reaches the renderer.
function sanitize(raw) {
  if (!raw || raw.format !== FORMAT || raw.version !== VERSION) return null;
  if (!raw.glyphs || typeof raw.glyphs !== "object") return null;
  const clean = empty();
  if (typeof raw.fallbackFontId === "string") clean.fallbackFontId = raw.fallbackFontId;
  for (const ch of CHARS) {
    if (!Object.prototype.hasOwnProperty.call(raw.glyphs, ch)) continue;
    const versions = raw.glyphs[ch];
    if (!Array.isArray(versions) || versions.length === 0 || versions.length > MAX_VERSIONS) return null;
    if (!versions.every(isGlyph)) return null;
    clean.glyphs[ch] = versions.map(g => ({ w: g.w, s: g.s.map(stroke => stroke.slice()) }));
  }
  return clean;
}

function isGlyph(g) {
  return !!g && Number.isFinite(g.w) && g.w > 0 && g.w <= 3
    && Array.isArray(g.s) && g.s.length > 0 && g.s.length <= MAX_STROKES
    && g.s.every(stroke => Array.isArray(stroke) && stroke.length >= 3 && stroke.length % 3 === 0
      && stroke.length <= MAX_POINTS * 3
      && stroke.every((v, i) => Number.isFinite(v) && (i % 3 === 2 ? v >= 0 && v <= 1 : v >= -3 && v <= 3)));
}

function serialize() {
  return JSON.stringify({ format: FORMAT, version: VERSION, fallbackFontId: data.fallbackFontId, glyphs: data.glyphs });
}

function load() {
  try { return sanitize(JSON.parse(localStorage.getItem(STORAGE_KEY))); }
  catch { return null; }
}

// False when the browser refuses to store it (full or disabled storage); the
// letters then still work until the page is closed.
function save() {
  try { localStorage.setItem(STORAGE_KEY, serialize()); return true; }
  catch { return false; }
}

// Parses a backup without applying it. Throws an Error with a message for the user.
function parseBackup(text) {
  if (text.length > MAX_FILE_BYTES) throw new Error("That file is too large to be a handwriting backup.");
  let clean = null;
  try { clean = sanitize(JSON.parse(text)); } catch {}
  if (!clean || Object.keys(clean.glyphs).length === 0) throw new Error("That file is not a handwriting backup from this app.");
  return clean;
}

function replaceAll(clean) { data = clean; return save(); }
function clearAll() {
  data = empty();
  try { localStorage.removeItem(STORAGE_KEY); return true; } catch { return false; }
}

// ---------- letters ----------

const versionsOf = ch => data.glyphs[ch] || [];
const hasAny = () => Object.keys(data.glyphs).length > 0;
const doneCount = () => Object.keys(data.glyphs).length;

function setVersions(ch, glyphs) {
  if (!CHAR_SET.has(ch)) return false;
  if (glyphs.length) data.glyphs[ch] = glyphs.slice(0, MAX_VERSIONS);
  else delete data.glyphs[ch];
  return save();
}

function setFallbackFontId(id) { data.fallbackFontId = id; return save(); }

// Moves strokes to the left edge and takes the letter's width from the drawing.
function makeGlyph(strokes) {
  let min = Infinity, max = -Infinity;
  strokes.forEach(s => { for (let i = 0; i < s.length; i += 3) { min = Math.min(min, s[i]); max = Math.max(max, s[i]); } });
  const round = v => Math.round(v * 1000) / 1000;
  return {
    w: round(max - min + BEARING * 2),
    s: strokes.map(s => s.map((v, i) => round(i % 3 === 0 ? v - min + BEARING : v))),
  };
}

// Returns a function giving the glyph for each next occurrence of a character
// (null if it was never drawn). Versions vary with the seed, and the same one is
// never used twice in a row for a letter that has several.
function createPicker(seed, random) {
  const seen = new Map();
  return ch => {
    const key = ALIASES[ch] || ch;
    const versions = data.glyphs[key];
    if (!versions) return null;
    const n = versions.length;
    if (n === 1) return versions[0];
    const prev = seen.get(key);
    const count = prev ? prev.count + 1 : 0;
    const r = random(count + key.charCodeAt(0) * 1000, seed, 30);
    const index = prev ? (prev.index + 1 + Math.floor(r * (n - 1))) % n : Math.floor(r * n);
    seen.set(key, { index, count });
    return versions[index];
  };
}

// ---------- drawing ----------

// Smooth path pieces for a glyph: one per stroke, or one per segment when stylus
// pressure varies along the stroke (each piece then gets its own line width).
function pieces(strokes) {
  const out = [];
  strokes.forEach(s => {
    const n = s.length / 3;
    const X = i => s[i * 3], Y = i => s[i * 3 + 1], P = i => s[i * 3 + 2];
    if (n === 1) { // a dot: canvas skips zero-length lines, so give it a tiny length
      out.push({ d: `M${X(0)} ${Y(0)}L${X(0) + 0.001} ${Y(0)}`, p: P(0) });
      return;
    }
    let varies = false;
    for (let i = 1; i < n; i++) if (P(i) !== P(0)) { varies = true; break; }
    let from = `${X(0)} ${Y(0)}`;
    let d = `M${from}`;
    for (let i = 1; i < n; i++) {
      const last = i === n - 1;
      const to = last ? `${X(i)} ${Y(i)}` : `${(X(i) + X(i + 1)) / 2} ${(Y(i) + Y(i + 1)) / 2}`;
      const seg = last ? `L${to}` : `Q${X(i)} ${Y(i)} ${to}`;
      if (varies) out.push({ d: `M${from}${seg}`, p: P(i) });
      else d += seg;
      from = to;
    }
    if (!varies) out.push({ d, p: P(0) });
  });
  return out;
}

const pathCache = new WeakMap();
function pathsFor(glyph) {
  let paths = pathCache.get(glyph);
  if (!paths) {
    paths = pieces(glyph.s).map(({ d, p }) => ({ path: new Path2D(d), p }));
    pathCache.set(glyph, paths);
  }
  return paths;
}

// Mouse and touch report no real pressure and are stored as 0.5, the neutral width.
const pressureFactor = p => 0.6 + p * 0.8;

// Draws a glyph with its left edge and baseline at the context's origin.
function draw(ctx, glyph, sizePx, color, { boldness = 0, pressure = true } = {}) {
  const width = PEN_WIDTH + boldness * 0.02; // same thickening per step as the fonts get
  ctx.save();
  ctx.scale(sizePx, sizePx);
  ctx.strokeStyle = color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  pathsFor(glyph).forEach(({ path, p }) => {
    ctx.lineWidth = pressure ? width * pressureFactor(p) : width;
    ctx.stroke(path);
  });
  ctx.restore();
}

// Small preview for the style list: "Ag", or the first letters that exist.
function previewSvg() {
  const drawn = ["A", "g"].every(c => data.glyphs[c]) ? ["A", "g"] : CHARS.filter(c => data.glyphs[c]).slice(0, 2);
  let x = 0, body = "";
  drawn.forEach(ch => {
    const g = data.glyphs[ch][0];
    body += `<g transform="translate(${x} 0)">${pieces(g.s).map(({ d }) => `<path d="${d}"/>`).join("")}</g>`;
    x += g.w;
  });
  return `<svg viewBox="0 -0.8 ${x} 1.12" height="26" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="0.055" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
}

return {
  CHARS, MAX_VERSIONS, MAX_STROKES, MAX_POINTS, MAX_FILE_BYTES, SPACE_WIDTH,
  hasAny, doneCount, versionsOf, setVersions, makeGlyph, createPicker, draw, previewSvg,
  serialize, parseBackup, replaceAll, clearAll,
  setFallbackFontId, get fallbackFontId() { return data.fallbackFontId; },
};
})();
