'use strict';
const D = require('./draw');
const { UNICODE_EMOJI } = require('../utils/emojis');

const { F, text } = D;

// Palette sombre façon Discord.
const T = {
  bg: '#232428', panel: '#2b2d31', cell: '#1e1f22', cellHi: '#313338', head: '#f2f3f5', muted: '#b5bac1', faint: '#80848e',
  msg: '#3ba55d', voice: '#eb459e', gold: '#f0b232', blue: '#5865f2',
};

/** Retire ce que la police ne sait pas dessiner (émojis, symboles décoratifs) d'un nom de salon ou de membre. */
function clean(str, fallback = '—') {
  const s = String(str ?? '')
    .replace(/[^\p{Script=Latin}\p{Script=Common}\p{M}]/gu, '')
    .replace(/[\p{Extended_Pictographic}\p{So}\p{Sk}\u2500-\u259F\u2190-\u21FF\u{1F1E6}-\u{1F1FF}\uFE0F\u200D]/gu, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s|:・·•\-_.]+|[\s|:・·•\-_]+$/g, '')
    .trim();
  return s || fallback;
}

/**
 * Écrit un nom (salon, membre, serveur) avec ses émojis en images ; un émoji sans image est simplement omis.
 * Retourne la largeur occupée.
 */
function name(x, str, X, Y, { font, size, color, baseline = 'alphabetic', maxWidth, imgs = {}, prefix = '', fallback = '—' }) {
  const parts = [];
  let last = 0;
  const words = (s) => { const t = clean(s, ''); if (t) parts.push({ t }); };
  const raw = String(str ?? '');
  for (const m of raw.matchAll(UNICODE_EMOJI)) {
    words(raw.slice(last, m.index));
    const e = m[0].replace(/\uFE0F/g, '');
    if (imgs[`x:${e}`]) parts.push({ img: imgs[`x:${e}`] });
    last = m.index + m[0].length;
  }
  words(raw.slice(last));
  if (!parts.length) parts.push({ t: fallback });
  if (prefix) { if (parts[0].t) parts[0].t = prefix + parts[0].t; else parts.unshift({ t: prefix }); }
  const gap = size * 0.24;
  const mid = baseline === 'middle' ? Y - 1 : Y - size * 0.35;
  let cx = X;
  for (const part of parts) {
    const room = X + maxWidth - cx;
    if (room < size) break;
    if (part.img) { x.drawImage(part.img, cx, mid - size / 2, size, size); cx += size + gap; continue; }
    text(x, part.t, cx, Y, { font, color, baseline, maxWidth: room });
    cx += Math.min(room, D.measure(x, part.t, font)) + gap;
  }
  return cx - gap - X;
}

const nf2 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
const nb = (n) => nf2.format(n).replace(/\u202f|\u00a0/g, ' ');
/** 1 234 · 12,3 k · 1,25 M */
function compact(n) {
  const v = Math.round(n);
  if (Math.abs(v) < 10_000) return D.fmt(v);
  if (Math.abs(v) < 1_000_000) return `${nb(Math.round(v / 10) / 100)} k`;
  if (Math.abs(v) < 1e9) return `${nb(Math.round(v / 10_000) / 100)} M`;
  return `${nb(Math.round(v / 1e7) / 100)} Md`;
}
const hours = (sec) => nb(Math.round((sec / 3600) * 100) / 100);

function box(x, X, Y, w, h, { r = 14, fill = T.panel } = {}) {
  D.roundRect(x, X, Y, w, h, r);
  x.fillStyle = fill;
  x.fill();
}

/** Icônes vectorielles simples. */
function icon(x, kind, cx, cy, size, color = T.muted) {
  x.save();
  x.fillStyle = color;
  x.strokeStyle = color;
  x.lineCap = 'round';
  x.lineJoin = 'round';
  const s = size;
  if (kind === 'msg') {
    text(x, '#', cx, cy + s * 0.36, { font: F(Math.round(s * 1.15), 'bold'), color, align: 'center' });
  } else if (kind === 'voice') {
    x.beginPath();
    x.moveTo(cx - s * 0.45, cy - s * 0.18); x.lineTo(cx - s * 0.2, cy - s * 0.18); x.lineTo(cx + s * 0.08, cy - s * 0.42);
    x.lineTo(cx + s * 0.08, cy + s * 0.42); x.lineTo(cx - s * 0.2, cy + s * 0.18); x.lineTo(cx - s * 0.45, cy + s * 0.18); x.closePath(); x.fill();
    x.lineWidth = Math.max(2, s * 0.09);
    for (const r of [0.28, 0.48]) { x.beginPath(); x.arc(cx + s * 0.1, cy, s * r, -0.8, 0.8); x.stroke(); }
  } else if (kind === 'trophy') {
    x.beginPath(); x.moveTo(cx - s * 0.3, cy - s * 0.42); x.lineTo(cx + s * 0.3, cy - s * 0.42); x.lineTo(cx + s * 0.24, cy - s * 0.02);
    x.quadraticCurveTo(cx, cy + s * 0.22, cx - s * 0.24, cy - s * 0.02); x.closePath(); x.fill();
    x.lineWidth = Math.max(2, s * 0.08);
    x.beginPath(); x.arc(cx - s * 0.3, cy - s * 0.2, s * 0.14, Math.PI * 0.5, Math.PI * 1.5); x.stroke();
    x.beginPath(); x.arc(cx + s * 0.3, cy - s * 0.2, s * 0.14, -Math.PI * 0.5, Math.PI * 0.5); x.stroke();
    x.fillRect(cx - s * 0.06, cy + s * 0.12, s * 0.12, s * 0.16);
    x.fillRect(cx - s * 0.24, cy + s * 0.28, s * 0.48, s * 0.12);
  } else if (kind === 'chart') {
    x.lineWidth = Math.max(2, s * 0.1);
    x.beginPath(); x.moveTo(cx - s * 0.45, cy - s * 0.45); x.lineTo(cx - s * 0.45, cy + s * 0.42); x.lineTo(cx + s * 0.45, cy + s * 0.42); x.stroke();
    x.beginPath(); x.moveTo(cx - s * 0.3, cy + s * 0.15); x.lineTo(cx - s * 0.05, cy - s * 0.1); x.lineTo(cx + s * 0.12, cy + s * 0.05); x.lineTo(cx + s * 0.42, cy - s * 0.3); x.stroke();
  } else if (kind === 'people') {
    x.beginPath(); x.arc(cx - s * 0.12, cy - s * 0.16, s * 0.18, 0, Math.PI * 2); x.fill();
    x.beginPath(); x.ellipse(cx - s * 0.12, cy + s * 0.32, s * 0.32, s * 0.2, 0, Math.PI, 0); x.fill();
    x.globalAlpha = 0.7;
    x.beginPath(); x.arc(cx + s * 0.24, cy - s * 0.1, s * 0.14, 0, Math.PI * 2); x.fill();
    x.beginPath(); x.ellipse(cx + s * 0.26, cy + s * 0.3, s * 0.22, s * 0.16, 0, Math.PI, 0); x.fill();
  } else if (kind === 'emoji') {
    x.lineWidth = Math.max(2, s * 0.09);
    x.beginPath(); x.arc(cx, cy, s * 0.42, 0, Math.PI * 2); x.stroke();
    x.beginPath(); x.arc(cx - s * 0.14, cy - s * 0.1, s * 0.05, 0, Math.PI * 2); x.arc(cx + s * 0.14, cy - s * 0.1, s * 0.05, 0, Math.PI * 2); x.fill();
    x.beginPath(); x.arc(cx, cy + s * 0.02, s * 0.22, 0.3, Math.PI - 0.3); x.stroke();
  } else if (kind === 'coin') {
    x.lineWidth = Math.max(2, s * 0.09);
    x.beginPath(); x.arc(cx, cy, s * 0.42, 0, Math.PI * 2); x.stroke();
    text(x, '$', cx, cy + s * 0.2, { font: F(Math.round(s * 0.62), 'bold'), color, align: 'center' });
  }
  x.restore();
}

/** Carré arrondi (icône de serveur ou avatar). */
function squareImg(x, img, X, Y, size, { r = 18, name: label = '?' } = {}) {
  x.save();
  D.roundRect(x, X, Y, size, size, r);
  x.clip();
  if (img) x.drawImage(img, X, Y, size, size);
  else {
    x.fillStyle = T.blue; x.fillRect(X, Y, size, size);
    text(x, clean(label, '?').charAt(0).toUpperCase(), X + size / 2, Y + size / 2 + 2, { font: F(Math.round(size * 0.5), 'bold'), color: '#fff', align: 'center', baseline: 'middle' });
  }
  x.restore();
}

function panelTitle(x, X, Y, w, title, ic) {
  text(x, title, X + 18, Y + 38, { font: F(25, 'bold'), color: T.head });
  if (ic) icon(x, ic, X + w - 32, Y + 28, 30, T.head);
}

/** Ligne « étiquette | valeur » à deux cases (style tableau). */
function kvRow(x, X, Y, w, h, label, value, { unit = '', labelW = 92, valueColor = T.head, labelFont = F(24, 'bold') } = {}) {
  box(x, X, Y, w, h, { r: 8, fill: T.cell });
  D.roundRect(x, X, Y, labelW, h, 8); x.fillStyle = T.cellHi; x.fill();
  text(x, label, X + labelW / 2, Y + h / 2 + 1, { font: labelFont, color: T.head, align: 'center', baseline: 'middle', maxWidth: labelW - 10 });
  const vf = F(24, 'medium');
  text(x, value, X + labelW + 16, Y + h / 2 + 1, { font: vf, color: valueColor, baseline: 'middle' });
  if (unit) {
    const vw = D.measure(x, value, vf);
    text(x, unit, X + labelW + 16 + vw + 8, Y + h / 2 + 2, { font: F(18), color: T.muted, baseline: 'middle', maxWidth: w - labelW - vw - 40 });
  }
}

function dateBadge(x, X, Y, w, label, value) {
  box(x, X, Y + 18, w, 58, { r: 10, fill: T.panel });
  const lw = D.measure(x, label, F(17, 'bold')) + 26;
  box(x, X + 10, Y, lw, 32, { r: 8, fill: '#4e5058' });
  text(x, label, X + 10 + lw / 2, Y + 17, { font: F(17, 'bold'), color: T.head, align: 'center', baseline: 'middle' });
  text(x, value, X + w / 2, Y + 58, { font: F(23), color: T.head, align: 'center', baseline: 'middle', maxWidth: w - 20 });
}

/** Courbes lissées messages / vocal (échelles indépendantes). */
function chart(x, X, Y, w, h, series) {
  box(x, X, Y, w, h, { fill: T.panel });
  panelTitle(x, X, Y, w, 'Graphique', null);
  const legend = [['Messages', T.msg], ['Vocal', T.voice]];
  let lx = X + w - 18;
  for (const [label, col] of legend.reverse()) {
    const lw = D.measure(x, label, F(21, 'bold'));
    text(x, label, lx, Y + 36, { font: F(21, 'bold'), color: T.head, align: 'right' });
    x.beginPath(); x.arc(lx - lw - 16, Y + 29, 9, 0, Math.PI * 2); x.fillStyle = col; x.fill();
    lx -= lw + 48;
  }
  const PX = X + 14; const PW = w - 28; const PY = Y + 58; const PH = h - 90;
  const n = series.length;
  if (n < 2) return;
  const line = (vals, col) => {
    const max = Math.max(...vals);
    const pts = vals.map((v, i) => [PX + (i / (n - 1)) * PW, PY + PH - (max > 0 ? (v / max) * (PH - 8) : 0)]);
    x.save();
    x.beginPath();
    x.moveTo(pts[0][0], pts[0][1]);
    for (let i = 0; i < n - 1; i += 1) {
      const [x0, y0] = pts[i];
      const [x1, y1] = pts[i + 1];
      const mx = (x0 + x1) / 2;
      x.bezierCurveTo(mx, y0, mx, y1, x1, y1);
    }
    x.strokeStyle = col; x.lineWidth = 4; x.shadowColor = col; x.shadowBlur = 8; x.stroke();
    x.shadowBlur = 0;
    x.lineTo(PX + PW, PY + PH); x.lineTo(PX, PY + PH); x.closePath();
    const g = x.createLinearGradient(0, PY, 0, PY + PH);
    g.addColorStop(0, `${col}55`); g.addColorStop(1, `${col}00`);
    x.fillStyle = g; x.fill();
    x.restore();
  };
  line(series.map((d) => d.voiceHours), T.voice);
  line(series.map((d) => d.messages), T.msg);
  const step = n > 16 ? Math.ceil(n / 8) : n > 8 ? 2 : 1;
  series.forEach((d, i) => {
    if (i !== n - 1 && (i % step || n - 1 - i < Math.ceil(step * 0.7))) return;
    const [, mm, dd] = d.day.split('-');
    text(x, `${dd}/${mm}`, PX + (i / (n - 1)) * PW, PY + PH + 22, { font: F(13), color: T.faint, align: i === 0 ? 'left' : i === n - 1 ? 'right' : 'center' });
  });
}

function footer(x, W, H, p) {
  text(x, `Période : ${p.days} derniers jours — Fuseau : Europe/Paris`, 24, H - 22, { font: F(19, 'medium'), color: T.muted });
  text(x, clean(p.brand, ''), W - 24, H - 22, { font: F(19, 'medium'), color: T.muted, align: 'right', maxWidth: 420 });
}

function frame(x, W, H) {
  x.clearRect(0, 0, W, H);
  box(x, 0, 0, W, H, { r: 26, fill: T.bg });
}

/** Ligne de classement (rang | nom | valeur). */
function rankRow(x, X, Y, w, h, row) {
  box(x, X, Y, w, h, { r: 8, fill: T.cell });
  D.roundRect(x, X, Y, 54, h, 8); x.fillStyle = T.cellHi; x.fill();
  text(x, String(row.rank), X + 27, Y + h / 2 + 1, { font: F(22, 'bold'), color: row.rank <= 3 ? T.gold : T.head, align: 'center', baseline: 'middle' });
  let nx = X + 70;
  if (row.img) { x.drawImage(row.img, nx, Y + (h - 30) / 2, 30, 30); nx += 40; } else if (row.emojiChar && D.emoji(x, row.emojiChar, nx + 15, Y + h / 2, 30)) nx += 40;
  const vf = F(21, 'bold');
  const vw = D.measure(x, row.value, vf) + 24;
  D.roundRect(x, X + w - vw - 8, Y + 7, vw, h - 14, 7); x.fillStyle = T.cellHi; x.fill();
  text(x, row.value, X + w - 8 - vw / 2, Y + h / 2 + 1, { font: vf, color: T.head, align: 'center', baseline: 'middle' });
  if (!row.label) return; // émoji seul : son image suffit
  name(x, row.label, nx, Y + h / 2 + 1, { font: F(22), size: 24, color: T.head, baseline: 'middle', maxWidth: w - (nx - X) - vw - 24, imgs: row.imgs, prefix: row.prefix, fallback: row.prefix ? 'salon' : 'Membre' });
}

/** En-tête commun : image carrée, titre, sous-titre (avec petite icône). */
function head(x, p, { img, title, subtitle, subImg, badges = [] }) {
  squareImg(x, img, 22, 20, 92, { name: title });
  const tf = F(42, 'bold');
  const tw = name(x, title, 130, 66, { font: tf, size: 42, color: T.head, maxWidth: p.handle ? 400 : 480, imgs: p.imgs, fallback: 'Membre' });
  if (p.handle) {
    text(x, p.handle, 130 + tw + 14, 66, { font: F(27), color: T.muted, maxWidth: 470 - tw });
  }
  let sx = 132;
  if (subImg !== undefined) { squareImg(x, subImg, sx, 80, 30, { r: 8, name: subtitle }); sx += 40; }
  name(x, subtitle, sx, 104, { font: F(24), size: 26, color: T.muted, maxWidth: 440, imgs: p.imgs, fallback: '' });
  let bx = p.W - 22;
  for (const [label, value] of badges.slice().reverse()) {
    const w = 270;
    dateBadge(x, bx - w, 22, w, label, value);
    bx -= w + 16;
  }
}

// ── Carte d'un membre ──
function statsUser(x, p) {
  const W = 1200; const H = 860;
  p.W = W;
  frame(x, W, H);
  head(x, p, { img: p.avatarImg, title: p.displayName, subtitle: p.guildName, subImg: p.iconImg ?? null, badges: [['Compte créé', p.createdOn], ['Arrivé le', p.joinedOn]] });
  const Y1 = 140; const PH = 232; const PW = 376; const G = 16;
  // Classements
  box(x, 22, Y1, PW, PH); panelTitle(x, 22, Y1, PW, 'Classements', 'trophy');
  kvRow(x, 38, Y1 + 66, PW - 32, 66, 'Messages', p.rank.messages ? `#${p.rank.messages}` : '—', { labelW: 170 });
  kvRow(x, 38, Y1 + 146, PW - 32, 66, 'Vocal', p.rank.voice ? `#${p.rank.voice}` : '—', { labelW: 170 });
  // Messages
  const X2 = 22 + PW + G;
  box(x, X2, Y1, PW, PH); panelTitle(x, X2, Y1, PW, 'Messages', 'msg');
  [[1, '1j'], [7, '7j'], [14, '14j']].forEach(([d, l], i) => kvRow(x, X2 + 16, Y1 + 62 + i * 54, PW - 32, 46, l, compact(p.win.messages[d]), { unit: 'messages', labelW: 78 }));
  // Vocal
  const X3 = X2 + PW + G;
  box(x, X3, Y1, PW, PH); panelTitle(x, X3, Y1, PW, 'Activité vocale', 'voice');
  [[1, '1j'], [7, '7j'], [14, '14j']].forEach(([d, l], i) => kvRow(x, X3 + 16, Y1 + 62 + i * 54, PW - 32, 46, l, hours(p.win.voice[d]), { unit: 'heures', labelW: 78 }));
  // Salons favoris / émojis
  const Y2 = Y1 + PH + G; const PH2 = 200; const W2a = 580;
  box(x, 22, Y2, W2a, PH2); panelTitle(x, 22, Y2, W2a, 'Salons favoris', 'chart');
  const chRow = (iy, ic, ch, val) => {
    icon(x, ic, 62, iy + 30, 34, T.muted);
    if (!ch) { box(x, 100, iy, W2a - 96, 60, { r: 8, fill: T.cell }); text(x, 'Aucune activité', 120, iy + 31, { font: F(21), color: T.faint, baseline: 'middle' }); return; }
    kvRow(x, 100, iy, W2a - 96, 60, '', val.v, { unit: val.u, labelW: 270 });
    name(x, ch, 116, iy + 31, { font: F(22, 'bold'), size: 24, color: T.head, baseline: 'middle', maxWidth: 240, imgs: p.imgs, prefix: ic === 'msg' ? '#' : '', fallback: 'salon' });
  };
  chRow(Y2 + 60, 'msg', p.topText?.name, { v: compact(p.topText?.n ?? 0), u: 'messages' });
  chRow(Y2 + 130, 'voice', p.topVoice?.name, { v: hours(p.topVoice?.n ?? 0), u: 'heures' });
  const X2b = 22 + W2a + G; const W2b = W - 22 - X2b;
  box(x, X2b, Y2, W2b, PH2); panelTitle(x, X2b, Y2, W2b, 'Émojis et régularité', 'emoji');
  box(x, X2b + 16, Y2 + 60, W2b - 32, 60, { r: 8, fill: T.cell });
  if (p.emojis?.length) {
    let ex = X2b + 32;
    const shown = p.emojis.map((e) => ({ ...e, eimg: e.img ?? p.imgs?.[e.imgKey] })).filter((e) => e.eimg || (e.emojiChar && D.hasEmoji(e.emojiChar))).slice(0, 4);
    if (!shown.length) text(x, `${p.emojis.length} émoji(s) favori(s)`, X2b + 36, Y2 + 91, { font: F(21), color: T.faint, baseline: 'middle' });
    for (const e of shown) {
      if (e.eimg) x.drawImage(e.eimg, ex, Y2 + 74, 32, 32); else D.emoji(x, e.emojiChar, ex + 16, Y2 + 90, 32);
      text(x, `×${compact(e.n)}`, ex + 40, Y2 + 91, { font: F(20, 'medium'), color: T.muted, baseline: 'middle' });
      ex += 40 + D.measure(x, `×${compact(e.n)}`, F(20, 'medium')) + 26;
    }
  } else text(x, 'Aucun émoji utilisé', X2b + 36, Y2 + 91, { font: F(21), color: T.faint, baseline: 'middle' });
  kvRow(x, X2b + 16, Y2 + 130, W2b - 32, 60, 'Jours actifs', `${p.activeDays} / ${p.days}`, { labelW: 190 });
  chart(x, 22, Y2 + PH2 + G, W - 44, 214, p.series);
  footer(x, W, H, p);
}

// ── Vue d'ensemble du serveur ──
function statsServer(x, p) {
  const W = 1200; const H = 860;
  p.W = W;
  frame(x, W, H);
  head(x, p, { img: p.iconImg, title: p.guildName, subtitle: `${D.fmt(p.memberCount)} membres`, badges: [['Créé le', p.createdOn], ['Membres actifs', `${D.fmt(p.community.active)} sur ${p.days} j`]] });
  const Y1 = 140; const PH = 232; const PW = 376; const G = 16;
  box(x, 22, Y1, PW, PH); panelTitle(x, 22, Y1, PW, 'Messages', 'msg');
  [[1, '1j'], [7, '7j'], [14, '14j']].forEach(([d, l], i) => kvRow(x, 38, Y1 + 62 + i * 54, PW - 32, 46, l, compact(p.win.messages[d]), { unit: 'messages', labelW: 78 }));
  const X2 = 22 + PW + G;
  box(x, X2, Y1, PW, PH); panelTitle(x, X2, Y1, PW, 'Activité vocale', 'voice');
  [[1, '1j'], [7, '7j'], [14, '14j']].forEach(([d, l], i) => kvRow(x, X2 + 16, Y1 + 62 + i * 54, PW - 32, 46, l, hours(p.win.voice[d]), { unit: 'heures', labelW: 78 }));
  const X3 = X2 + PW + G;
  box(x, X3, Y1, PW, PH); panelTitle(x, X3, Y1, PW, 'Membres', 'people');
  [['Arrivées', `+${D.fmt(p.community.joins)}`], ['Départs', `−${D.fmt(p.community.leaves)}`], ['En vocal', D.fmt(p.community.voiceActive)]]
    .forEach(([l, v], i) => kvRow(x, X3 + 16, Y1 + 62 + i * 54, PW - 32, 46, l, v, { labelW: 150, labelFont: F(21, 'bold') }));
  const Y2 = Y1 + PH + G; const PH2 = 200; const Wh = (W - 44 - G) / 2;
  const half = (X, title, ic, rows) => {
    box(x, X, Y2, Wh, PH2); panelTitle(x, X, Y2, Wh, title, ic);
    rows.forEach((r, i) => {
      icon(x, r.kind, X + 40, Y2 + 90 + i * 70, 34, T.muted);
      if (!r.label) { box(x, X + 78, Y2 + 60 + i * 70, Wh - 94, 60, { r: 8, fill: T.cell }); text(x, 'Aucune activité', X + 98, Y2 + 91 + i * 70, { font: F(21), color: T.faint, baseline: 'middle' }); return; }
      kvRow(x, X + 78, Y2 + 60 + i * 70, Wh - 94, 60, '', r.value, { unit: r.unit, labelW: 250 });
      name(x, r.label, X + 94, Y2 + 91 + i * 70, { font: F(22, 'bold'), size: 24, color: T.head, baseline: 'middle', maxWidth: 222, imgs: p.imgs, prefix: r.prefix, fallback: r.fallback });
    });
  };
  half(22, 'Membres les plus actifs', 'trophy', [
    { kind: 'msg', label: p.topUserMsg?.name, fallback: 'membre', value: compact(p.topUserMsg?.n ?? 0), unit: 'messages' },
    { kind: 'voice', label: p.topUserVoice?.name, fallback: 'membre', value: hours(p.topUserVoice?.n ?? 0), unit: 'heures' },
  ]);
  half(22 + Wh + G, 'Salons les plus actifs', 'chart', [
    { kind: 'msg', label: p.topText?.name, prefix: '#', fallback: 'salon', value: compact(p.topText?.n ?? 0), unit: 'messages' },
    { kind: 'voice', label: p.topVoice?.name, fallback: 'salon', value: hours(p.topVoice?.n ?? 0), unit: 'heures' },
  ]);
  chart(x, 22, Y2 + PH2 + G, W - 44, 214, p.series);
  footer(x, W, H, p);
}

/** Hauteur d'une carte de classement selon ses sections. */
function topHeight(p) {
  return 140 + p.sections.reduce((a, s) => a + 56 + Math.max(1, ...s.cols.map((c) => c.length)) * 58, 0) + 50;
}

// ── Classements (une ou plusieurs sections en deux colonnes) ──
function statsTop(x, p) {
  const W = 1200; const H = topHeight(p);
  p.W = W;
  frame(x, W, H);
  squareImg(x, p.iconImg, 22, 20, 80, { name: p.guildName });
  name(x, p.guildName, 118, 58, { font: F(38, 'bold'), size: 38, color: T.head, maxWidth: 900, imgs: p.imgs, fallback: 'Serveur' });
  icon(x, 'trophy', 134, 86, 26, T.muted);
  text(x, p.subtitle, 156, 95, { font: F(24), color: T.muted, maxWidth: 900 });
  let y = 130;
  for (const s of p.sections) {
    if (s.icon) icon(x, s.icon, 40, y + 22, 28, T.head);
    text(x, s.title, s.icon ? 62 : 24, y + 34, { font: F(27, 'bold'), color: T.head });
    y += 52;
    const cw = (W - 44 - 16) / 2;
    const rows = Math.max(1, ...s.cols.map((c) => c.length));
    s.cols.forEach((col, ci) => {
      const cx = 22 + ci * (cw + 16);
      if (!col.length && ci === 0) { box(x, cx, y, cw, 50, { r: 8, fill: T.cell }); text(x, 'Aucune activité sur la période', cx + 20, y + 26, { font: F(21), color: T.faint, baseline: 'middle' }); }
      col.forEach((r, i) => rankRow(x, cx, y + i * 58, cw, 50, { ...r, img: r.img ?? p.imgs?.[r.imgKey] ?? null, imgs: p.imgs }));
    });
    y += rows * 58 + 4;
  }
  footer(x, W, H, p);
}

/** Hauteur d'une carte de tuiles. */
const tilesHeight = (p) => 140 + p.groups.reduce((a, g) => a + 52 + Math.ceil(g.tiles.length / 4) * 122, 0) + 46;

// ── Tuiles de chiffres clés (économie, communauté) ──
function statsTiles(x, p) {
  const W = 1200; const H = tilesHeight(p);
  p.W = W;
  frame(x, W, H);
  squareImg(x, p.iconImg, 22, 20, 80, { name: p.guildName });
  name(x, p.guildName, 118, 58, { font: F(38, 'bold'), size: 38, color: T.head, maxWidth: 900, imgs: p.imgs, fallback: 'Serveur' });
  text(x, p.subtitle, 120, 95, { font: F(24), color: T.muted, maxWidth: 900 });
  let y = 130;
  const tw = (W - 44 - 3 * 14) / 4;
  for (const g of p.groups) {
    if (g.icon) icon(x, g.icon, 40, y + 22, 28, T.head);
    text(x, g.title, g.icon ? 62 : 24, y + 34, { font: F(27, 'bold'), color: T.head });
    y += 52;
    g.tiles.forEach((t, i) => {
      const tx = 22 + (i % 4) * (tw + 14);
      const ty = y + Math.floor(i / 4) * 122;
      box(x, tx, ty, tw, 108, { r: 12, fill: T.panel });
      D.roundRect(x, tx, ty, 6, 108, 3); x.fillStyle = t.color ?? T.blue; x.fill();
      text(x, t.label, tx + 22, ty + 34, { font: F(18, 'medium'), color: T.muted, maxWidth: tw - 34 });
      text(x, t.value, tx + 22, ty + 76, { font: F(32, 'bold'), color: t.valueColor ?? T.head, maxWidth: tw - 34 });
      if (t.sub) text(x, t.sub, tx + tw - 14, ty + 96, { font: F(15), color: T.faint, align: 'right', maxWidth: tw - 30 });
    });
    y += Math.ceil(g.tiles.length / 4) * 122;
  }
  text(x, p.footerLeft ?? '', 24, H - 20, { font: F(19, 'medium'), color: T.muted });
  text(x, clean(p.brand, ''), W - 24, H - 20, { font: F(19, 'medium'), color: T.muted, align: 'right', maxWidth: 420 });
}

module.exports = { statsUser, statsServer, statsTop, statsTiles, topHeight, tilesHeight, clean, compact, hours, T, box, icon, squareImg, panelTitle, kvRow, head, frame, rankRow };
