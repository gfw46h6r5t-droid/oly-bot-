'use strict';
const fs = require('node:fs');
const path = require('node:path');
const log = require('../utils/logger');
const { fileOf } = require('./emoji');

const ASSETS = path.join(__dirname, '..', '..', 'assets');
const W = 1200;
const H = 540;

let lib = null;
let loadError = null;
/** Charge @napi-rs/canvas et les polices une seule fois. Retourne null si indisponible (le bot reste fonctionnel). */
function canvasLib() {
  if (lib || loadError) return lib;
  try {
    lib = require('@napi-rs/canvas');
    for (const [file, family] of [['Poppins-Regular.ttf', 'Poppins'], ['Poppins-Medium.ttf', 'PoppinsMedium'], ['Poppins-Bold.ttf', 'PoppinsBold']]) {
      lib.GlobalFonts.registerFromPath(path.join(ASSETS, 'fonts', file), family);
    }
  } catch (err) {
    loadError = err;
    lib = null;
    log.warn(`Images désactivées : @napi-rs/canvas indisponible (${err.message})`);
  }
  return lib;
}

const C = {
  bg1: '#0b1020', bg2: '#151a35', text: '#f3f5ff', muted: '#8b93b8', faint: 'rgba(255,255,255,0.06)',
  green: '#22c55e', red: '#ef4444', gold: '#f5b83d', purple: '#a855f7', pink: '#ec4899', cyan: '#22d3ee', blue: '#3b82f6',
  panel: 'rgba(16,20,42,0.82)', border: 'rgba(255,255,255,0.10)',
};

const F = (size, weight = 'regular') => `${size}px ${weight === 'bold' ? 'PoppinsBold' : weight === 'medium' ? 'PoppinsMedium' : 'Poppins'}`;

function roundRect(x, X, Y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  x.beginPath();
  x.moveTo(X + rr, Y);
  x.arcTo(X + w, Y, X + w, Y + h, rr);
  x.arcTo(X + w, Y + h, X, Y + h, rr);
  x.arcTo(X, Y + h, X, Y, rr);
  x.arcTo(X, Y, X + w, Y, rr);
  x.closePath();
}

function text(x, str, X, Y, { font = F(24), color = C.text, align = 'left', baseline = 'alphabetic', glow = null, blur = 18, spacing = 0, maxWidth } = {}) {
  x.save();
  x.font = font;
  x.fillStyle = color;
  x.textAlign = align;
  x.textBaseline = baseline;
  if (spacing) x.letterSpacing = `${spacing}px`;
  if (glow) { x.shadowColor = glow; x.shadowBlur = blur; }
  if (maxWidth) {
    let s = String(str);
    while (s.length > 1 && x.measureText(s).width > maxWidth) s = s.slice(0, -1);
    if (s !== String(str)) s = `${s.slice(0, -1)}…`;
    x.fillText(s, X, Y);
  } else x.fillText(String(str), X, Y);
  x.restore();
}

function measure(x, str, font, spacing = 0) {
  x.save();
  x.font = font;
  if (spacing) x.letterSpacing = `${spacing}px`;
  const w = x.measureText(String(str)).width;
  x.restore();
  return w;
}

/** Fond sombre avec halos colorés et grille discrète. */
function background(x, { a = 'rgba(34,197,94,0.30)', b = 'rgba(168,85,247,0.28)', w = W, h = H } = {}) {
  const g = x.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, C.bg1);
  g.addColorStop(1, C.bg2);
  x.fillStyle = g;
  x.fillRect(0, 0, w, h);
  for (const [cx, cy, r, col] of [[0, 0, w * 0.55, a], [w, h, w * 0.6, b]]) {
    const rg = x.createRadialGradient(cx, cy, 0, cx, cy, r);
    rg.addColorStop(0, col);
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = rg;
    x.fillRect(0, 0, w, h);
  }
  x.strokeStyle = 'rgba(255,255,255,0.035)';
  x.lineWidth = 1;
  for (let i = 0; i <= w; i += 40) { x.beginPath(); x.moveTo(i + 0.5, 0); x.lineTo(i + 0.5, h); x.stroke(); }
  for (let j = 0; j <= h; j += 40) { x.beginPath(); x.moveTo(0, j + 0.5); x.lineTo(w, j + 0.5); x.stroke(); }
}

// ── Images externes (avatars) et émojis ──────────────────────────────────
const avatarCache = new Map();
async function loadAvatar(url) {
  const L = canvasLib();
  if (!L || !url) return null;
  const hit = avatarCache.get(url);
  if (hit && hit.t > Date.now() - 3_600_000) return hit.img;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(2500) });
    if (!res.ok) return null;
    const img = await L.loadImage(Buffer.from(await res.arrayBuffer()));
    avatarCache.set(url, { img, t: Date.now() });
    if (avatarCache.size > 300) avatarCache.delete(avatarCache.keys().next().value);
    return img;
  } catch { return null; }
}

const emojiCache = new Map();
let preloaded = null;
/** Charge (une fois) toutes les images d'émojis : le décodage est asynchrone. */
function preloadEmoji() {
  const L = canvasLib();
  if (!L) return Promise.resolve();
  if (!preloaded) {
    const { EMOJI } = require('./emoji');
    preloaded = Promise.all(EMOJI.map(async (e) => {
      const file = path.join(ASSETS, 'emoji', fileOf(e));
      try { emojiCache.set(fileOf(e), await L.loadImage(fs.readFileSync(file))); } catch { /* émoji absent */ }
    }));
  }
  return preloaded;
}
const emojiImage = (e) => (e ? emojiCache.get(fileOf(e)) ?? null : null);
const hasEmoji = (e) => !!emojiImage(e);

function emoji(x, e, cx, cy, size) {
  const img = emojiImage(e);
  if (img) { x.drawImage(img, cx - size / 2, cy - size / 2, size, size); return true; }
  return false;
}

/** Avatar rond avec anneau dégradé (ou initiale si l'image n'a pas pu être chargée). */
function avatar(x, img, cx, cy, r, { name = '?', ring = [C.pink, C.purple], ringWidth = 4 } = {}) {
  x.save();
  const g = x.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
  g.addColorStop(0, ring[0]);
  g.addColorStop(1, ring[1]);
  x.beginPath(); x.arc(cx, cy, r + ringWidth, 0, Math.PI * 2); x.fillStyle = g; x.shadowColor = ring[0]; x.shadowBlur = 16; x.fill();
  x.shadowBlur = 0;
  x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); x.closePath(); x.clip();
  if (img) x.drawImage(img, cx - r, cy - r, r * 2, r * 2);
  else {
    x.fillStyle = '#2a2f55'; x.fillRect(cx - r, cy - r, r * 2, r * 2);
    text(x, String(name).trim().charAt(0).toUpperCase() || '?', cx, cy + 2, { font: F(Math.round(r), 'bold'), align: 'center', baseline: 'middle' });
  }
  x.restore();
}

/** Pièce de monnaie (émoji de la monnaie si disponible, sinon pièce dorée avec initiale). */
function coin(x, cx, cy, r, eco) {
  if (eco?.currencySymbol && emoji(x, eco.currencySymbol, cx, cy, r * 2.2)) return;
  x.save();
  const g = x.createRadialGradient(cx - r * 0.3, cy - r * 0.3, r * 0.1, cx, cy, r);
  g.addColorStop(0, '#ffe08a'); g.addColorStop(1, '#d98b0b');
  x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); x.fillStyle = g; x.shadowColor = 'rgba(245,184,61,0.7)'; x.shadowBlur = 12; x.fill();
  x.lineWidth = Math.max(1.5, r * 0.12); x.strokeStyle = '#b36b00'; x.shadowBlur = 0; x.stroke();
  const letter = (eco?.currencyName || 'S').trim().charAt(0).toUpperCase();
  text(x, letter, cx, cy + 1, { font: F(Math.round(r * 1.1), 'bold'), color: '#8a4b00', align: 'center', baseline: 'middle' });
  x.restore();
}

/** Pastille arrondie (ex. « MISE 10 000 »). */
function pill(x, str, X, Y, { align = 'right', font = F(24, 'bold'), color = C.text, border = C.gold, fill = 'rgba(60,45,10,0.55)', padX = 18, h = 44 } = {}) {
  const w = measure(x, str, font) + padX * 2;
  const left = align === 'right' ? X - w : align === 'center' ? X - w / 2 : X;
  x.save();
  roundRect(x, left, Y, w, h, h / 2);
  x.fillStyle = fill; x.fill();
  x.lineWidth = 2; x.strokeStyle = border; x.stroke();
  x.restore();
  text(x, str, left + w / 2, Y + h / 2 + 1, { font, color, align: 'center', baseline: 'middle' });
  return { left, w };
}

function panel(x, X, Y, w, h, { r = 22, fill = C.panel, border = C.border, topBar = false } = {}) {
  x.save();
  roundRect(x, X, Y, w, h, r);
  x.fillStyle = fill; x.fill();
  x.lineWidth = 1.5; x.strokeStyle = border; x.stroke();
  if (topBar) {
    x.clip();
    const g = x.createLinearGradient(X, 0, X + w, 0);
    g.addColorStop(0, C.cyan); g.addColorStop(0.5, C.purple); g.addColorStop(1, C.pink);
    x.fillStyle = g; x.fillRect(X, Y, w, 4);
  }
  x.restore();
}

/** En-tête : avatar + titre du jeu + pseudo, et pastille de mise à droite. */
function header(x, { title, username, avatarImg, bet = null, eco }) {
  avatar(x, avatarImg, 76, 72, 34, { name: username });
  text(x, title.toUpperCase(), 128, 70, { font: F(34, 'medium'), spacing: 4 });
  text(x, username, 130, 102, { font: F(20), color: C.muted, maxWidth: 520 });
  if (bet != null) pill(x, `MISE ${fmt(bet)}`, W - 40, 44, { eco });
}

/** Pied de page : solde à gauche, signature à droite. */
function footer(x, { balance = null, eco, brand }) {
  if (balance != null) {
    coin(x, 58, H - 38, 15, eco);
    text(x, fmt(balance), 84, H - 37, { font: F(24, 'bold'), baseline: 'middle' });
  }
  if (brand) text(x, brand.toUpperCase(), W - 40, H - 28, { font: F(15, 'medium'), color: 'rgba(255,255,255,0.35)', align: 'right', spacing: 3, maxWidth: 420 });
}

const nf = new Intl.NumberFormat('fr-FR');
const fmt = (n) => nf.format(Math.round(n)).replace(/ | /g, ' ');
const signed = (n) => `${n >= 0 ? '+' : '−'}${fmt(Math.abs(n))}`;

/** Verdict (GAGNÉ / PERDU / ÉGALITÉ) et montant net. */
function verdict(x, X, Y, { net, label, width = 620, sub = null }) {
  const color = net > 0 ? C.green : net < 0 ? C.red : C.muted;
  const word = label ?? (net > 0 ? 'GAGNÉ' : net < 0 ? 'PERDU' : 'ÉGALITÉ');
  text(x, word, X, Y, { font: F(46, 'medium'), color, spacing: 5, glow: color, blur: 22 });
  text(x, signed(net), X + width, Y, { font: F(48, 'bold'), color, align: 'right', glow: color, blur: 18 });
  if (sub) text(x, sub, X, Y + 40, { font: F(20), color: C.muted, maxWidth: width });
}

function suitPath(x, s, cx, cy, size) {
  const k = size;
  x.beginPath();
  if (s === 1) { // cœur
    x.moveTo(cx, cy + k * 0.42);
    x.bezierCurveTo(cx - k * 0.95, cy - k * 0.12, cx - k * 0.42, cy - k * 0.78, cx, cy - k * 0.28);
    x.bezierCurveTo(cx + k * 0.42, cy - k * 0.78, cx + k * 0.95, cy - k * 0.12, cx, cy + k * 0.42);
  } else if (s === 2) { // carreau
    x.moveTo(cx, cy - k * 0.55);
    x.quadraticCurveTo(cx + k * 0.18, cy - k * 0.18, cx + k * 0.42, cy);
    x.quadraticCurveTo(cx + k * 0.18, cy + k * 0.18, cx, cy + k * 0.55);
    x.quadraticCurveTo(cx - k * 0.18, cy + k * 0.18, cx - k * 0.42, cy);
    x.quadraticCurveTo(cx - k * 0.18, cy - k * 0.18, cx, cy - k * 0.55);
  } else if (s === 0) { // pique
    x.moveTo(cx, cy - k * 0.52);
    x.bezierCurveTo(cx + k * 0.95, cy + k * 0.02, cx + k * 0.42, cy + k * 0.62, cx, cy + k * 0.2);
    x.bezierCurveTo(cx - k * 0.42, cy + k * 0.62, cx - k * 0.95, cy + k * 0.02, cx, cy - k * 0.52);
    x.moveTo(cx, cy + k * 0.08); x.lineTo(cx + k * 0.2, cy + k * 0.56); x.lineTo(cx - k * 0.2, cy + k * 0.56); x.closePath();
  } else { // trèfle
    for (const [dx, dy] of [[0, -0.25], [-0.26, 0.08], [0.26, 0.08]]) { x.moveTo(cx + dx * k + k * 0.23, cy + dy * k); x.arc(cx + dx * k, cy + dy * k, k * 0.23, 0, Math.PI * 2); }
    x.moveTo(cx, cy); x.lineTo(cx + k * 0.17, cy + k * 0.56); x.lineTo(cx - k * 0.17, cy + k * 0.56); x.closePath();
  }
  x.fill();
}

const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
/** Carte à jouer (face visible ou dos si `card` est null). */
function playingCard(x, card, X, Y, w = 118, h = 166, { glow = 'rgba(34,197,94,0.55)', tilt = 0, tag = null } = {}) {
  x.save();
  x.translate(X + w / 2, Y + h / 2);
  x.rotate(tilt);
  x.translate(-w / 2, -h / 2);
  roundRect(x, 0, 0, w, h, 12);
  x.shadowColor = glow; x.shadowBlur = 24;
  if (!card) {
    const g = x.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, '#5b21b6'); g.addColorStop(1, '#1e3a8a');
    x.fillStyle = g; x.fill();
    x.shadowBlur = 0;
    x.save(); x.clip();
    x.strokeStyle = 'rgba(255,255,255,0.12)'; x.lineWidth = 3;
    for (let i = -h; i < w + h; i += 14) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i - h, h); x.stroke(); }
    x.restore();
    roundRect(x, 8, 8, w - 16, h - 16, 8); x.strokeStyle = 'rgba(255,255,255,0.45)'; x.lineWidth = 2; x.stroke();
  } else {
    const g = x.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#ffffff'); g.addColorStop(1, '#e7ebf3');
    x.fillStyle = g; x.fill();
    x.shadowBlur = 0;
    const red = card.s === 1 || card.s === 2;
    const col = red ? '#dc2626' : '#111827';
    x.fillStyle = col;
    text(x, RANKS[card.r], 12, 36, { font: F(card.r === 9 ? 26 : 30, 'bold'), color: col });
    x.fillStyle = col; suitPath(x, card.s, 24, 56, 22);
    x.fillStyle = col; suitPath(x, card.s, w / 2 + 6, h / 2 + 14, 62);
    x.save(); x.translate(w - 14, h - 14); x.rotate(Math.PI);
    text(x, RANKS[card.r], 0, 22, { font: F(20, 'bold'), color: col });
    x.restore();
  }
  x.restore();
  if (tag) pill(x, tag, X + w / 2, Y + h + 10, { align: 'center', font: F(16, 'bold'), h: 30, padX: 12, border: C.cyan, fill: 'rgba(10,40,60,0.8)' });
}

/** Dé (faces 1 à 6). */
function die(x, value, cx, cy, size, { tilt = 0, glow = 'rgba(34,197,94,0.6)' } = {}) {
  x.save();
  x.translate(cx, cy); x.rotate(tilt);
  roundRect(x, -size / 2, -size / 2, size, size, size * 0.18);
  const g = x.createLinearGradient(-size / 2, -size / 2, size / 2, size / 2);
  g.addColorStop(0, '#ffffff'); g.addColorStop(1, '#dfe4ee');
  x.fillStyle = g; x.shadowColor = glow; x.shadowBlur = 28; x.fill();
  x.shadowBlur = 0; x.fillStyle = '#0f172a';
  const o = size * 0.26;
  const P = { 1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]], 4: [[-1, -1], [1, -1], [-1, 1], [1, 1]], 5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]], 6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]] }[value] ?? [];
  for (const [a, b] of P) { x.beginPath(); x.arc(a * o, b * o, size * 0.085, 0, Math.PI * 2); x.fill(); }
  x.restore();
}

module.exports = {
  W, H, C, F, canvasLib, preloadEmoji, hasEmoji, roundRect, text, measure, background, loadAvatar, emoji, avatar, coin, pill, panel, header, footer, verdict,
  playingCard, die, suitPath, fmt, signed,
};
