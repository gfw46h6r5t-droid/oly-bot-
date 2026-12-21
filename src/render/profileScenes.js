'use strict';
const D = require('./draw');
const S = require('./statsScenes');

const { F, text } = D;
const { T, box, icon, panelTitle, clean, compact } = S;
const RED = '#ed4245';
const SHARE_COLORS = ['#f0b232', '#5865f2', '#3ba55d', '#eb459e', '#00a8fc', '#a855f7', '#80848e'];

function tile(x, X, Y, w, h, t) {
  box(x, X, Y, w, h, { r: 12, fill: T.panel });
  D.roundRect(x, X, Y, 6, h, 3); x.fillStyle = t.color ?? T.blue; x.fill();
  text(x, t.label, X + 22, Y + 34, { font: F(18, 'medium'), color: T.muted, maxWidth: w - 34 });
  text(x, t.value, X + 22, Y + 76, { font: F(32, 'bold'), color: t.valueColor ?? T.head, maxWidth: w - 34 });
  if (t.sub) text(x, t.sub, X + w - 14, Y + h - 12, { font: F(15), color: T.faint, align: 'right', maxWidth: w - 30 });
}

function lineChart(x, X, Y, w, h, { title, right, series, color = '#f0b232' }) {
  box(x, X, Y, w, h, { fill: T.panel });
  panelTitle(x, X, Y, w, title, null);
  if (right) text(x, right, X + w - 18, Y + 36, { font: F(19, 'medium'), color: T.muted, align: 'right', maxWidth: w / 2 });
  const PX = X + 70; const PW = w - 90; const PY = Y + 60; const PH = h - 92;
  const vals = series.map((d) => d.value);
  const lo = Math.min(...vals); const hi = Math.max(...vals);
  const span = hi - lo || Math.max(1, hi);
  const min = hi === lo ? Math.max(0, lo - span / 2) : lo - span * 0.08;
  const max = hi === lo ? hi + span / 2 : hi + span * 0.08;
  const yOf = (v) => PY + PH - ((v - min) / (max - min)) * PH;
  x.save();
  x.strokeStyle = 'rgba(255,255,255,0.06)'; x.lineWidth = 1;
  for (let k = 0; k <= 3; k += 1) {
    const v = min + ((max - min) * k) / 3;
    const y = yOf(v);
    x.beginPath(); x.moveTo(PX, y + 0.5); x.lineTo(PX + PW, y + 0.5); x.stroke();
    text(x, compact(Math.max(0, v)), PX - 10, y + 5, { font: F(13), color: T.faint, align: 'right' });
  }
  const n = series.length;
  const pts = vals.map((v, i) => [PX + (n > 1 ? (i / (n - 1)) * PW : PW / 2), yOf(v)]);
  x.beginPath(); x.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < n; i += 1) x.lineTo(pts[i][0], pts[i][1]);
  x.strokeStyle = color; x.lineWidth = 4; x.lineJoin = 'round'; x.shadowColor = color; x.shadowBlur = 10; x.stroke();
  x.shadowBlur = 0;
  x.lineTo(pts[n - 1][0], PY + PH); x.lineTo(pts[0][0], PY + PH); x.closePath();
  const g = x.createLinearGradient(0, PY, 0, PY + PH);
  g.addColorStop(0, `${color}55`); g.addColorStop(1, `${color}00`);
  x.fillStyle = g; x.fill();
  x.restore();
  const step = n > 16 ? Math.ceil(n / 8) : 1;
  series.forEach((d, i) => {
    if (i !== n - 1 && (i % step || n - 1 - i < Math.ceil(step * 0.7))) return;
    const [, mm, dd] = d.day.split('-');
    text(x, `${dd}/${mm}`, pts[i][0], PY + PH + 22, { font: F(13), color: T.faint, align: i === 0 ? 'left' : i === n - 1 ? 'right' : 'center' });
  });
}

// ── Profil : vue générale ──
function profileCard(x, p) {
  const W = 1200; const H = 900;
  p.W = W;
  S.frame(x, W, H);
  S.head(x, p, { img: p.avatarImg, title: p.displayName, subtitle: p.subtitle, badges: [['Fortune totale', p.totalLabel], ['Classement', p.rankLabel]] });
  const tw = (W - 44 - 3 * 14) / 4;
  p.tiles.forEach((t, i) => tile(x, 22 + (i % 4) * (tw + 14), 140 + Math.floor(i / 4) * 122, tw, 108, t));
  // Niveau
  const Y3 = 390; const Wl = 470; const H3 = 170;
  box(x, 22, Y3, Wl, H3); panelTitle(x, 22, Y3, Wl, `Niveau ${p.level.level}`, 'trophy');
  D.roundRect(x, 40, Y3 + 72, Wl - 36, 18, 9); x.fillStyle = T.cell; x.fill();
  if (p.level.pct > 0) {
    const g = x.createLinearGradient(40, 0, 40 + Wl - 36, 0);
    g.addColorStop(0, '#5865f2'); g.addColorStop(1, '#eb459e');
    D.roundRect(x, 40, Y3 + 72, Math.max(18, ((Wl - 36) * p.level.pct) / 100), 18, 9); x.fillStyle = g; x.fill();
  }
  text(x, p.level.maxed ? 'Niveau maximum' : `${D.fmt(p.level.into)} / ${D.fmt(p.level.need)} XP`, 40, Y3 + 122, { font: F(20, 'medium'), color: T.head });
  text(x, `${D.fmt(p.level.xp)} XP au total`, 22 + Wl - 18, Y3 + 122, { font: F(18), color: T.muted, align: 'right' });
  text(x, p.level.rank ? `Rang XP #${p.level.rank} sur ${p.level.total}` : 'Pas encore classé', 40, Y3 + 152, { font: F(18), color: T.faint });
  // Répartition de la fortune
  const Xr = 22 + Wl + 16; const Wr = W - 22 - Xr;
  box(x, Xr, Y3, Wr, H3); panelTitle(x, Xr, Y3, Wr, 'Répartition de la fortune', 'coin');
  const parts = p.shares.filter((s) => s.value > 0);
  const total = parts.reduce((a, s) => a + s.value, 0);
  const BX = Xr + 18; const BW = Wr - 36;
  D.roundRect(x, BX, Y3 + 66, BW, 22, 11); x.fillStyle = T.cell; x.fill();
  if (total > 0) {
    x.save(); D.roundRect(x, BX, Y3 + 66, BW, 22, 11); x.clip();
    let cx = BX;
    parts.forEach((s) => { const w = (s.value / total) * BW; x.fillStyle = s.color; x.fillRect(cx, Y3 + 66, w + 1, 22); cx += w; });
    x.restore();
    let lx = BX; let ly = Y3 + 118;
    for (const s of parts) {
      const label = `${s.label} ${Math.round((s.value / total) * 100)} %`;
      const lw = D.measure(x, label, F(17, 'medium')) + 34;
      if (lx + lw > BX + BW) { lx = BX; ly += 30; }
      x.beginPath(); x.arc(lx + 8, ly - 6, 7, 0, Math.PI * 2); x.fillStyle = s.color; x.fill();
      text(x, label, lx + 22, ly, { font: F(17, 'medium'), color: T.muted });
      lx += lw;
    }
  } else text(x, 'Aucun avoir pour le moment', BX, Y3 + 126, { font: F(20), color: T.faint });
  lineChart(x, 22, Y3 + H3 + 16, W - 44, 268, { title: 'Argent (liquide + banque) · 30 jours', right: p.flowsLabel, series: p.series });
  text(x, p.footerLeft ?? '', 24, H - 22, { font: F(19, 'medium'), color: T.muted });
  text(x, clean(p.brand, ''), W - 24, H - 22, { font: F(19, 'medium'), color: T.muted, align: 'right', maxWidth: 420 });
}

const listHeight = (p) => 140 + p.sections.reduce((a, s) => a + 56 + Math.max(1, s.rows.length) * 62, 0) + 46;

// ── Profil : listes (portefeuille, patrimoine, historique) ──
function profileList(x, p) {
  const W = 1200; const H = listHeight(p);
  p.W = W;
  S.frame(x, W, H);
  S.head(x, p, { img: p.avatarImg, title: p.displayName, subtitle: p.subtitle, badges: p.badges ?? [] });
  let y = 132;
  for (const s of p.sections) {
    if (s.icon) icon(x, s.icon, 40, y + 22, 28, T.head);
    text(x, s.title, s.icon ? 62 : 24, y + 34, { font: F(27, 'bold'), color: T.head });
    if (s.right) text(x, s.right, W - 24, y + 34, { font: F(20, 'medium'), color: T.muted, align: 'right' });
    y += 52;
    if (!s.rows.length) {
      box(x, 22, y, W - 44, 54, { r: 8, fill: T.cell });
      text(x, s.empty ?? 'Rien pour le moment', 42, y + 28, { font: F(21), color: T.faint, baseline: 'middle' });
      y += 62;
    }
    for (const r of s.rows) {
      box(x, 22, y, W - 44, 54, { r: 8, fill: T.cell });
      let lx = 40;
      if (r.tag) {
        const tw2 = D.measure(x, r.tag, F(18, 'bold')) + 22;
        D.roundRect(x, lx, y + 11, tw2, 32, 7); x.fillStyle = r.tagColor ?? T.cellHi; x.fill();
        text(x, r.tag, lx + tw2 / 2, y + 28, { font: F(18, 'bold'), color: T.head, align: 'center', baseline: 'middle' });
        lx += tw2 + 14;
      }
      text(x, clean(r.left, '—'), lx, y + 28, { font: F(22, 'medium'), color: T.head, baseline: 'middle', maxWidth: 520 - (lx - 40) });
      if (r.sub) text(x, r.sub, 600, y + 28, { font: F(19), color: T.muted, baseline: 'middle', maxWidth: 260 });
      if (r.extra) text(x, r.extra, 1000, y + 28, { font: F(19, 'medium'), color: r.extraColor ?? T.muted, align: 'right', baseline: 'middle', maxWidth: 140 });
      text(x, r.right, W - 40, y + 28, { font: F(23, 'bold'), color: r.rightColor ?? T.head, align: 'right', baseline: 'middle', maxWidth: 160 });
      y += 62;
    }
    y += 4;
  }
  text(x, p.footerLeft ?? '', 24, H - 20, { font: F(19, 'medium'), color: T.muted });
  text(x, clean(p.brand, ''), W - 24, H - 20, { font: F(19, 'medium'), color: T.muted, align: 'right', maxWidth: 420 });
}

module.exports = { profileCard, profileList, listHeight, SHARE_COLORS, RED };
