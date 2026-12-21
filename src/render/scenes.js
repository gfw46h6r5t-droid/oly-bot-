'use strict';
const D = require('./draw');

const { W, H, C, F, text } = D;

// Ordre des cases sur un cylindre de roulette (37 = « 00 »).
const WHEEL_EU = [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26];
const WHEEL_US = [0, 28, 9, 26, 30, 11, 7, 20, 32, 17, 5, 22, 34, 15, 3, 24, 36, 13, 1, 37, 27, 10, 25, 29, 12, 8, 19, 31, 18, 6, 21, 33, 16, 4, 23, 35, 14, 2];
const RED = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
const pocketColor = (n) => (n === 0 || n === 37 ? '#16a34a' : RED.has(n) ? '#dc2626' : '#111827');

const SIDES = { pile: 'PILE', face: 'FACE' };
const DICE_BETS = { low: 'BAS (2-6)', seven: 'SEPT', high: 'HAUT (8-12)' };
const ROULETTE_BETS = { number: 'NUMÉRO', red: 'ROUGE', black: 'NOIR', even: 'PAIR', odd: 'IMPAIR', low: 'MANQUE 1-18', high: 'PASSE 19-36', dozen1: '1re DOUZAINE', dozen2: '2e DOUZAINE', dozen3: '3e DOUZAINE' };
const ROULETTE_PAY = { number: 36, dozen1: 3, dozen2: 3, dozen3: 3 };
const POKER_NAMES = { royal: 'QUINTE FLUSH ROYALE', straightFlush: 'QUINTE FLUSH', four: 'CARRÉ', fullHouse: 'FULL', flush: 'COULEUR', straight: 'QUINTE', three: 'BRELAN', twoPair: 'DOUBLE PAIRE', jacks: 'PAIRE DE VALETS +' };
const OUTCOMES = { blackjack: 'BLACKJACK !', win: 'VICTOIRE', push: 'ÉGALITÉ', lose: 'DÉFAITE', bust: 'DÉPASSÉ' };

const tone = (net) => (net > 0 ? 'rgba(34,197,94,0.32)' : net < 0 ? 'rgba(239,68,68,0.28)' : 'rgba(59,130,246,0.28)');
const glowOf = (net) => (net > 0 ? 'rgba(34,197,94,0.6)' : net < 0 ? 'rgba(239,68,68,0.55)' : 'rgba(59,130,246,0.5)');

function base(x, p, { net = null, a, b } = {}) {
  D.background(x, { a: a ?? (net == null ? 'rgba(34,197,94,0.26)' : tone(net)), b: b ?? 'rgba(168,85,247,0.26)' });
  D.header(x, { title: p.title, username: p.username, avatarImg: p.avatarImg, bet: p.bet, eco: p.eco });
  D.footer(x, { balance: p.balance, eco: p.eco, brand: p.brand });
}

// ── Pile ou face ──
function coinflip(x, p) {
  base(x, { ...p, title: 'Pile ou face' }, { net: p.net });
  text(x, `TU AS CHOISI : ${SIDES[p.choice]}`, 80, 190, { font: F(20, 'medium'), color: C.muted, spacing: 3 });
  text(x, `La pièce tombe sur ${SIDES[p.side]}`, 80, 238, { font: F(36, 'bold') });
  D.verdict(x, 80, 380, { net: p.net, width: 560, sub: p.net > 0 ? `Tu remportes ${D.fmt(p.payout)} (×2).` : 'Retente ta chance !' });
  const cx = 900;
  const cy = 280;
  x.save();
  const g = x.createRadialGradient(cx - 50, cy - 60, 10, cx, cy, 150);
  g.addColorStop(0, '#fff1b8'); g.addColorStop(0.55, '#f5b83d'); g.addColorStop(1, '#b7700a');
  x.beginPath(); x.arc(cx, cy, 140, 0, Math.PI * 2); x.fillStyle = g; x.shadowColor = glowOf(p.net); x.shadowBlur = 50; x.fill();
  x.shadowBlur = 0; x.lineWidth = 10; x.strokeStyle = '#a55f05'; x.stroke();
  x.beginPath(); x.arc(cx, cy, 112, 0, Math.PI * 2); x.lineWidth = 4; x.strokeStyle = 'rgba(165,95,5,0.7)'; x.stroke();
  x.restore();
  text(x, SIDES[p.side], cx, cy + 4, { font: F(52, 'bold'), color: '#7a4300', align: 'center', baseline: 'middle', spacing: 4 });
}

// ── Dés ──
function dice(x, p) {
  base(x, { ...p, title: 'Dés' }, { net: p.net });
  text(x, `TU PARIES : ${DICE_BETS[p.choice]}`, 80, 180, { font: F(20, 'medium'), color: C.muted, spacing: 3 });
  text(x, `Total des dés : ${p.sum}`, 80, 226, { font: F(34, 'bold') });
  // Échelle 2 → 12 avec la zone pariée
  const X0 = 80; const X1 = 700; const Y = 290;
  const pos = (v) => X0 + ((v - 2) / 10) * (X1 - X0);
  D.roundRect(x, X0, Y, X1 - X0, 22, 11); x.fillStyle = 'rgba(255,255,255,0.08)'; x.fill();
  const zone = p.choice === 'low' ? [2, 6] : p.choice === 'high' ? [8, 12] : [6.6, 7.4];
  D.roundRect(x, pos(zone[0]) - 8, Y, pos(zone[1]) - pos(zone[0]) + 16, 22, 11);
  x.save(); x.fillStyle = p.net > 0 ? C.green : '#4b5563'; x.shadowColor = p.net > 0 ? C.green : 'transparent'; x.shadowBlur = 16; x.fill(); x.restore();
  for (const v of [2, 7, 12]) text(x, String(v), pos(v), Y + 50, { font: F(16), color: C.muted, align: 'center' });
  const mx = pos(p.sum);
  x.save(); x.fillStyle = p.net > 0 ? C.green : C.red; x.beginPath(); x.moveTo(mx - 10, Y - 16); x.lineTo(mx + 10, Y - 16); x.lineTo(mx, Y - 2); x.closePath(); x.fill(); x.restore();
  text(x, String(p.sum), mx, Y - 24, { font: F(24, 'bold'), color: p.net > 0 ? C.green : C.red, align: 'center' });
  D.verdict(x, 80, 420, { net: p.net, width: 620, sub: p.net > 0 ? `Tu remportes ${D.fmt(p.payout)} (×${p.multiplier}).` : null });
  D.die(x, p.d1, 870, 270, 150, { tilt: -0.12, glow: glowOf(p.net) });
  D.die(x, p.d2, 1050, 310, 130, { tilt: 0.2, glow: glowOf(p.net) });
}

// ── Roulette ──
function wheel(x, cx, cy, R, n, doubleZero) {
  const order = doubleZero ? WHEEL_US : WHEEL_EU;
  const N = order.length;
  const seg = (Math.PI * 2) / N;
  const idx = Math.max(0, order.indexOf(n));
  x.save();
  const rim = x.createRadialGradient(cx, cy, R * 0.85, cx, cy, R + 18);
  rim.addColorStop(0, '#7c4a03'); rim.addColorStop(1, '#d4a017');
  x.beginPath(); x.arc(cx, cy, R + 16, 0, Math.PI * 2); x.fillStyle = rim; x.shadowColor = 'rgba(245,184,61,0.35)'; x.shadowBlur = 30; x.fill();
  x.shadowBlur = 0;
  for (let i = 0; i < N; i += 1) {
    const num = order[i];
    const a0 = -Math.PI / 2 + (i - idx) * seg - seg / 2;
    x.beginPath(); x.moveTo(cx, cy); x.arc(cx, cy, R, a0, a0 + seg); x.closePath();
    x.fillStyle = i === idx ? '#9ca3af' : pocketColor(num); x.fill();
    x.strokeStyle = 'rgba(245,184,61,0.55)'; x.lineWidth = 1; x.stroke();
    x.save(); x.translate(cx, cy); x.rotate(a0 + seg / 2 + Math.PI / 2);
    text(x, num === 37 ? '00' : String(num), 0, -R + 22, { font: F(15, 'bold'), align: 'center', baseline: 'middle' });
    x.restore();
  }
  x.beginPath(); x.arc(cx, cy, R * 0.68, 0, Math.PI * 2); x.fillStyle = '#0f1424'; x.fill();
  x.lineWidth = 3; x.strokeStyle = 'rgba(245,184,61,0.6)'; x.stroke();
  x.beginPath(); x.arc(cx, cy, R * 0.45, 0, Math.PI * 2); x.fillStyle = '#1a2035'; x.fill();
  x.strokeStyle = 'rgba(212,160,23,0.8)'; x.lineWidth = 4;
  for (let k = 0; k < 8; k += 1) { const a = (k * Math.PI) / 4 + 0.2; x.beginPath(); x.moveTo(cx, cy); x.lineTo(cx + Math.cos(a) * R * 0.66, cy + Math.sin(a) * R * 0.66); x.stroke(); }
  const hub = x.createRadialGradient(cx - 6, cy - 6, 2, cx, cy, 22);
  hub.addColorStop(0, '#ffe08a'); hub.addColorStop(1, '#b7700a');
  x.beginPath(); x.arc(cx, cy, 20, 0, Math.PI * 2); x.fillStyle = hub; x.fill();
  // bille
  x.beginPath(); x.arc(cx, cy - R + 50, 10, 0, Math.PI * 2); x.fillStyle = '#ffffff'; x.shadowColor = '#ffffff'; x.shadowBlur = 14; x.fill();
  x.shadowBlur = 0;
  // pointeur
  x.fillStyle = C.gold; x.beginPath(); x.moveTo(cx - 14, cy - R - 30); x.lineTo(cx + 14, cy - R - 30); x.lineTo(cx, cy - R - 8); x.closePath(); x.fill();
  x.restore();
}

function roulette(x, p) {
  base(x, { ...p, title: 'Roulette' }, { net: p.net });
  wheel(x, 330, 318, 186, p.n, p.doubleZero);
  D.panel(x, 620, 140, 540, 330, { topBar: true });
  text(x, 'VOTRE PARI', 650, 190, { font: F(16, 'medium'), color: C.muted, spacing: 3 });
  text(x, p.type === 'number' ? `NUMÉRO ${p.number}` : ROULETTE_BETS[p.type], 650, 232, { font: F(34, 'bold') });
  D.pill(x, `×${ROULETTE_PAY[p.type] ?? 2}`, 1130, 204, { font: F(20, 'bold'), h: 36, padX: 14 });
  x.fillStyle = 'rgba(255,255,255,0.08)'; x.fillRect(650, 256, 480, 1);
  text(x, 'NUMÉRO SORTI', 650, 288, { font: F(16, 'medium'), color: C.muted, spacing: 3 });
  x.save(); x.beginPath(); x.arc(712, 346, 46, 0, Math.PI * 2); x.fillStyle = pocketColor(p.n); x.fill(); x.lineWidth = 3; x.strokeStyle = 'rgba(255,255,255,0.8)'; x.stroke(); x.restore();
  text(x, p.label, 712, 348, { font: F(38, 'bold'), align: 'center', baseline: 'middle' });
  const colorName = { red: 'ROUGE', black: 'NOIR', green: 'VERT' }[p.color];
  const n = p.n === 37 ? 0 : p.n;
  const parity = n === 0 ? 'Zéro' : `${n % 2 ? 'Impair' : 'Pair'} · ${n <= 12 ? '1-12' : n <= 24 ? '13-24' : '25-36'}`;
  text(x, colorName, 778, 340, { font: F(30, 'bold') });
  text(x, parity, 778, 372, { font: F(18), color: C.muted });
  D.verdict(x, 650, 440, { net: p.net, width: 480 });
}

// ── Machine à sous ──
const FILLERS = ['🍒', '🍋', '🍊', '🍇', '🔔', '⭐', '7️⃣', '💎'];
function slots(x, p) {
  base(x, { ...p, title: 'Machine à sous' }, { net: p.net, b: p.jackpot ? 'rgba(245,184,61,0.4)' : undefined });
  const X0 = 80; const Y0 = 140; const RW = 190; const RH = 300; const gap = 20;
  D.roundRect(x, X0 - 20, Y0 - 20, RW * 3 + gap * 2 + 40, RH + 40, 26);
  const frame = x.createLinearGradient(0, Y0 - 20, 0, Y0 + RH + 20);
  frame.addColorStop(0, '#7c4a03'); frame.addColorStop(1, '#d4a017');
  x.save(); x.fillStyle = frame; x.shadowColor = p.net > 0 ? 'rgba(34,197,94,0.6)' : 'rgba(245,184,61,0.3)'; x.shadowBlur = 30; x.fill(); x.restore();
  p.reels.forEach((sym, i) => {
    const rx = X0 + i * (RW + gap);
    D.roundRect(x, rx, Y0, RW, RH, 16);
    const g = x.createLinearGradient(0, Y0, 0, Y0 + RH);
    g.addColorStop(0, '#0b0f1c'); g.addColorStop(0.5, '#1f2640'); g.addColorStop(1, '#0b0f1c');
    x.fillStyle = g; x.fill();
    x.save(); x.globalAlpha = 0.28;
    D.emoji(x, FILLERS[(FILLERS.indexOf(sym) + 3 + i) % FILLERS.length], rx + RW / 2, Y0 + 50, 70);
    D.emoji(x, FILLERS[(FILLERS.indexOf(sym) + 5 + i * 2) % FILLERS.length], rx + RW / 2, Y0 + RH - 50, 70);
    x.restore();
    if (!D.emoji(x, sym, rx + RW / 2, Y0 + RH / 2, 120)) text(x, sym, rx + RW / 2, Y0 + RH / 2, { font: F(60, 'bold'), align: 'center', baseline: 'middle' });
  });
  x.save(); x.strokeStyle = p.net > 0 ? C.green : 'rgba(239,68,68,0.7)'; x.lineWidth = 3; x.setLineDash([10, 8]);
  x.beginPath(); x.moveTo(X0 - 10, Y0 + RH / 2); x.lineTo(X0 + RW * 3 + gap * 2 + 10, Y0 + RH / 2); x.stroke(); x.restore();
  D.panel(x, 790, 150, 370, 290, { topBar: true });
  text(x, p.jackpot ? 'JACKPOT !' : p.multiplier > 0 ? 'COMBINAISON' : 'PAS DE CHANCE', 820, 200, { font: F(18, 'medium'), color: p.jackpot ? C.gold : C.muted, spacing: 3 });
  text(x, p.multiplier > 0 ? `×${Math.round(p.multiplier * 100) / 100}` : '×0', 820, 262, { font: F(56, 'bold'), color: p.multiplier > 0 ? C.gold : C.muted, glow: p.multiplier > 0 ? C.gold : null });
  const sign = p.net > 0 ? C.green : p.net < 0 ? C.red : C.muted;
  text(x, p.net > 0 ? 'GAGNÉ' : p.net < 0 ? 'PERDU' : 'REMBOURSÉ', 820, 340, { font: F(32, 'medium'), color: sign, spacing: 4, glow: sign });
  text(x, D.signed(p.net), 1130, 400, { font: F(40, 'bold'), color: sign, align: 'right', glow: sign });
  if (p.jackpotWon) text(x, `+ cagnotte ${D.fmt(p.jackpotWon)}`, 820, 425, { font: F(18, 'bold'), color: C.gold });
}

// ── Courses de chevaux ──
function horses(x, p) {
  base(x, { ...p, title: 'Course de chevaux' }, { net: p.net });
  const X0 = 80; const X1 = 770; const Y0 = 135; const LH = 50;
  const rankOf = new Map(p.order.map((h, i) => [h, i]));
  p.names.forEach((name, i) => {
    const y = Y0 + i * LH;
    D.roundRect(x, X0, y, 820, LH - 8, 10);
    x.fillStyle = i === p.horse ? 'rgba(34,211,238,0.18)' : 'rgba(255,255,255,0.05)'; x.fill();
    if (i === p.horse) { x.lineWidth = 2; x.strokeStyle = C.cyan; x.stroke(); }
    text(x, `${i + 1}`, X0 + 18, y + LH / 2 - 2, { font: F(20, 'bold'), color: C.muted, baseline: 'middle' });
    text(x, name, X0 + 44, y + LH / 2 - 2, { font: F(18, 'medium'), baseline: 'middle', color: i === p.horse ? C.cyan : C.text });
    const r = rankOf.get(i);
    const hx = X1 - r * 85;
    D.emoji(x, '🏇', hx, y + LH / 2 - 4, 44);
    text(x, r < 3 ? ['1er', '2e', '3e'][r] : `${r + 1}e`, 888, y + LH / 2 - 2, { font: F(16, 'bold'), color: r === 0 ? C.gold : C.muted, align: 'right', baseline: 'middle' });
  });
  // ligne d'arrivée
  for (let j = 0; j < 30; j += 1) for (let c = 0; c < 2; c += 1) { x.fillStyle = (j + c) % 2 ? '#ffffff' : '#111827'; x.fillRect(X1 + 36 + c * 8, Y0 + j * 10, 8, 10); }
  D.panel(x, 940, 140, 220, 290, { topBar: true });
  text(x, 'TON CHEVAL', 960, 182, { font: F(15, 'medium'), color: C.muted, spacing: 2 });
  text(x, p.names[p.horse], 960, 216, { font: F(24, 'bold'), maxWidth: 190 });
  text(x, `Cote ×${p.odds[p.horse]}`, 960, 248, { font: F(18), color: C.gold });
  const sign = p.net > 0 ? C.green : C.red;
  text(x, p.net > 0 ? 'GAGNÉ' : 'PERDU', 960, 330, { font: F(30, 'medium'), color: sign, spacing: 3, glow: sign });
  text(x, D.signed(p.net), 1140, 390, { font: F(30, 'bold'), color: sign, align: 'right' });
}

// ── Coffre ──
const TIERS = { bronze: ['COFFRE DE BRONZE', '#cd7f32'], silver: ['COFFRE D\'ARGENT', '#d1d5db'], gold: ['COFFRE D\'OR', '#f5b83d'] };
function chest(x, p) {
  const [name, col] = TIERS[p.tier];
  base(x, { ...p, title: 'Coffre mystère' }, { net: p.net, b: 'rgba(245,184,61,0.25)' });
  text(x, name, 80, 200, { font: F(22, 'medium'), color: col, spacing: 4 });
  text(x, p.multiplier > 0 ? `×${p.multiplier} la mise` : 'Le coffre est vide…', 80, 258, { font: F(44, 'bold') });
  D.verdict(x, 80, 400, { net: p.net, width: 560 });
  x.save();
  const g = x.createRadialGradient(900, 290, 10, 900, 290, 210);
  g.addColorStop(0, col); g.addColorStop(1, 'rgba(0,0,0,0)');
  x.globalAlpha = 0.35; x.fillStyle = g; x.fillRect(680, 80, 440, 420); x.restore();
  D.emoji(x, p.multiplier > 0 ? '🎁' : '🧰', 900, 290, 230);
  if (p.multiplier >= 5) D.emoji(x, '✨', 1030, 170, 80);
}

// ── Blackjack ──
function hand(x, cards, cy, { hideSecond = false, glow }) {
  const w = 104; const step = 60;
  const total = w + step * (cards.length - 1);
  const X = W / 2 - total / 2;
  cards.forEach((c, i) => D.playingCard(x, hideSecond && i === 1 ? null : c, X + i * step, cy, w, 146, { glow, tilt: (i - (cards.length - 1) / 2) * 0.03 }));
}
function badge(x, str, cx, cy, color = C.text) {
  D.pill(x, str, cx, cy, { align: 'center', font: F(20, 'bold'), color, h: 34, padX: 16, border: 'rgba(255,255,255,0.25)', fill: 'rgba(10,15,30,0.9)' });
}
function blackjack(x, p) {
  const done = p.done;
  base(x, { ...p, title: 'Blackjack' }, { net: done ? p.net : null });
  const glow = done ? glowOf(p.net) : 'rgba(34,197,94,0.45)';
  text(x, 'CROUPIER', W / 2, 120, { font: F(16, 'medium'), color: C.muted, align: 'center', spacing: 4 });
  hand(x, p.dealer, 130, { hideSecond: !done, glow });
  badge(x, done ? String(p.dealerTotal) : '?', W / 2, 284);
  hand(x, p.player, 330, { glow });
  if (done) {
    const color = p.net > 0 ? C.green : p.net < 0 ? C.red : C.muted;
    badge(x, String(p.playerTotal), 260, 400);
    text(x, OUTCOMES[p.outcome] ?? 'TERMINÉ', 260, 382, { font: F(30, 'medium'), color, align: 'center', spacing: 4, glow: color });
    D.pill(x, D.signed(p.net), 960, 380, { align: 'center', font: F(34, 'bold'), color, h: 56, padX: 34, border: color, fill: 'rgba(5,30,15,0.75)' });
  } else {
    badge(x, String(p.playerTotal), 260, 400);
    text(x, 'À TOI DE JOUER', 960, 412, { font: F(24, 'medium'), color: C.cyan, align: 'center', spacing: 4, glow: C.cyan });
  }
  text(x, 'TOI', 260, 382 - (done ? 40 : 0), { font: F(16, 'medium'), color: C.muted, align: 'center', spacing: 4 });
}

// ── Vidéo poker ──
function poker(x, p) {
  base(x, { ...p, title: 'Vidéo poker' }, { net: p.done ? p.net : null });
  const w = 150; const h = 210; const gap = 26;
  const X = (W - (w * 5 + gap * 4)) / 2;
  p.hand.forEach((c, i) => D.playingCard(x, c, X + i * (w + gap), 140, w, h, { glow: p.done ? glowOf(p.net) : p.held[i] ? 'rgba(34,211,238,0.8)' : 'rgba(255,255,255,0.15)', tag: !p.done && p.held[i] ? 'GARDÉE' : null }));
  if (p.done) {
    const color = p.net > 0 ? C.green : C.red;
    text(x, p.result ? (POKER_NAMES[p.result] ?? p.result) : 'PAS DE COMBINAISON', W / 2, 410, { font: F(32, 'medium'), color, align: 'center', spacing: 3, glow: color });
    text(x, D.signed(p.net), W / 2, 462, { font: F(36, 'bold'), color, align: 'center' });
  } else {
    text(x, 'Choisis les cartes à garder, puis tire', W / 2, 420, { font: F(22, 'medium'), color: C.cyan, align: 'center' });
    text(x, 'Paire de valets ou mieux pour gagner', W / 2, 452, { font: F(17), color: C.muted, align: 'center' });
  }
}

// ── Crash ──
function crash(x, p) {
  const state = p.crashed ? 'crashed' : p.done ? 'out' : 'live';
  base(x, { ...p, title: 'Crash' }, { net: state === 'live' ? null : p.net, a: state === 'crashed' ? 'rgba(239,68,68,0.3)' : undefined });
  const X0 = 80; const Y0 = 140; const GW = 680; const GH = 300;
  D.panel(x, X0, Y0, GW, GH, { r: 18, fill: 'rgba(8,12,26,0.7)' });
  const m = Math.max(1, state === 'crashed' ? p.crashPoint : p.multiplier);
  const T = Math.max(1, Math.log(m) / 0.08);
  const maxM = Math.max(2, m * 1.15);
  const px = (t) => X0 + 30 + (t / T) * (GW - 90);
  const py = (v) => Y0 + GH - 30 - ((v - 1) / (maxM - 1)) * (GH - 70);
  x.save();
  x.strokeStyle = 'rgba(255,255,255,0.08)'; x.lineWidth = 1;
  for (let k = 0; k <= 4; k += 1) { const v = 1 + ((maxM - 1) * k) / 4; x.beginPath(); x.moveTo(X0 + 20, py(v)); x.lineTo(X0 + GW - 20, py(v)); x.stroke(); text(x, `×${v.toFixed(1)}`, X0 + GW - 24, py(v) - 6, { font: F(13), color: C.muted, align: 'right' }); }
  const col = state === 'crashed' ? C.red : C.green;
  const area = x.createLinearGradient(0, Y0, 0, Y0 + GH);
  area.addColorStop(0, state === 'crashed' ? 'rgba(239,68,68,0.35)' : 'rgba(34,197,94,0.35)'); area.addColorStop(1, 'rgba(0,0,0,0)');
  x.beginPath(); x.moveTo(px(0), py(1));
  for (let i = 1; i <= 60; i += 1) { const t = (T * i) / 60; x.lineTo(px(t), py(Math.exp(0.08 * t))); }
  x.lineTo(px(T), Y0 + GH - 30); x.lineTo(px(0), Y0 + GH - 30); x.closePath(); x.fillStyle = area; x.fill();
  x.beginPath(); x.moveTo(px(0), py(1));
  for (let i = 1; i <= 60; i += 1) { const t = (T * i) / 60; x.lineTo(px(t), py(Math.exp(0.08 * t))); }
  x.strokeStyle = col; x.lineWidth = 5; x.shadowColor = col; x.shadowBlur = 16; x.stroke();
  x.restore();
  D.emoji(x, state === 'crashed' ? '💥' : '🚀', px(T), py(m), 64);
  D.panel(x, 800, 140, 360, 300, { topBar: true });
  text(x, state === 'live' ? 'MULTIPLICATEUR' : state === 'crashed' ? 'EFFONDRÉ À' : 'ENCAISSÉ À', 830, 190, { font: F(16, 'medium'), color: C.muted, spacing: 3 });
  text(x, `×${(state === 'crashed' ? p.crashPoint : p.multiplier).toFixed(2)}`, 830, 262, { font: F(60, 'bold'), color: col, glow: col });
  if (state === 'live') {
    text(x, 'GAIN ACTUEL', 830, 320, { font: F(16, 'medium'), color: C.muted, spacing: 3 });
    text(x, D.fmt(Math.floor(p.bet * p.multiplier)), 830, 362, { font: F(34, 'bold'), color: C.gold });
    text(x, 'Encaisse avant le crash !', 830, 408, { font: F(17), color: C.cyan });
  } else {
    text(x, state === 'crashed' ? 'PERDU' : 'GAGNÉ', 830, 335, { font: F(32, 'medium'), color: col, spacing: 4, glow: col });
    text(x, D.signed(p.net), 1130, 395, { font: F(36, 'bold'), color: col, align: 'right' });
    if (state === 'out') text(x, `Le crash était à ×${p.crashPoint.toFixed(2)}`, 830, 425, { font: F(16), color: C.muted });
  }
}

// ── Récompenses quotidiennes / hebdomadaires / mensuelles ──
const REWARD_TITLES = { daily: 'Récompense journalière', weekly: 'Récompense hebdomadaire', monthly: 'Récompense mensuelle' };
const REWARD_NEXT = { daily: 'Reviens demain pour ta prochaine récompense !', weekly: 'Prochaine récompense dans 7 jours.', monthly: 'Prochaine récompense dans 30 jours.' };
function reward(x, p) {
  D.background(x, { a: 'rgba(245,184,61,0.30)', b: 'rgba(168,85,247,0.30)' });
  D.header(x, { title: REWARD_TITLES[p.kind], username: p.username, avatarImg: p.avatarImg, eco: p.eco });
  D.footer(x, { eco: p.eco, brand: p.brand });
  D.panel(x, 50, 150, 640, 270, { topBar: true, fill: 'rgba(40,38,40,0.55)' });
  const rows = [['coin', p.currencyName, `+${D.fmt(p.gross)}`, C.gold]];
  if (p.bonus) rows.push(['🔥', `Bonus de série (jour ${p.streak})`, `+${D.fmt(p.bonus)}`, C.pink]);
  if (p.tax) rows.push(['🏦', 'Taxe', `−${D.fmt(p.tax)}`, C.red]);
  if (p.xp) rows.push(['⚡', 'XP', `+${D.fmt(p.xp)}`, C.purple]);
  rows.push(['coin', 'Nouveau solde', D.fmt(p.balance), C.text]);
  const step = Math.min(62, 220 / rows.length);
  rows.forEach(([icon, label, value, col], i) => {
    const y = 210 + i * step;
    if (icon === 'coin') D.coin(x, 92, y - 8, 17, p.eco); else D.emoji(x, icon, 92, y - 8, 34);
    text(x, label, 128, y, { font: F(24, 'medium'), color: '#c9cde6', maxWidth: 360 });
    text(x, value, 660, y, { font: F(28, 'bold'), color: col, align: 'right' });
  });
  D.panel(x, 720, 150, 430, 270, { r: 26, fill: 'rgba(50,40,80,0.55)', border: 'rgba(245,184,61,0.7)' });
  text(x, String(p.currencyName).toUpperCase(), 935, 205, { font: F(18, 'medium'), color: '#c9cde6', align: 'center', spacing: 4, maxWidth: 380 });
  const g = x.createLinearGradient(0, 250, 0, 330);
  g.addColorStop(0, '#ffd66b'); g.addColorStop(1, '#f08a0c');
  text(x, `+${D.fmt(p.net)}`, 935, 318, { font: F(72, 'bold'), color: g, align: 'center', glow: 'rgba(245,184,61,0.7)', blur: 26, maxWidth: 400 });
  text(x, REWARD_NEXT[p.kind], W / 2, 470, { font: F(20, 'medium'), color: '#aab0d0', align: 'center' });
}

// ── Carte de rang ──
function rankCard(x, p) {
  D.background(x, { a: 'rgba(236,72,153,0.32)', b: 'rgba(168,85,247,0.35)' });
  // cadre néon
  x.save();
  D.roundRect(x, 8, 8, W - 16, H - 16, 28);
  const g = x.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, C.pink); g.addColorStop(1, C.purple);
  x.lineWidth = 5; x.strokeStyle = g; x.shadowColor = C.pink; x.shadowBlur = 22; x.stroke();
  x.restore();
  D.avatar(x, p.avatarImg, 150, 140, 84, { name: p.username, ringWidth: 6 });
  text(x, p.username, 60, 278, { font: F(40, 'bold'), color: '#f472b6', maxWidth: 440, glow: 'rgba(236,72,153,0.5)' });
  D.pill(x, p.title, 60, 300, { align: 'left', font: F(20, 'medium'), color: C.text, border: C.pink, fill: 'rgba(236,72,153,0.25)', h: 42 });
  D.roundRect(x, 250, 300, 250, 42, 21); x.fillStyle = 'rgba(10,10,25,0.6)'; x.fill(); x.lineWidth = 2; x.strokeStyle = 'rgba(236,72,153,0.6)'; x.stroke();
  text(x, 'NIVEAU', 272, 328, { font: F(15, 'medium'), color: C.muted, spacing: 3 });
  text(x, String(p.level), 484, 333, { font: F(32, 'bold'), align: 'right' });
  // barre d'XP
  D.roundRect(x, 60, 364, 440, 16, 8); x.fillStyle = 'rgba(255,255,255,0.1)'; x.fill();
  const bar = x.createLinearGradient(60, 0, 500, 0);
  bar.addColorStop(0, C.pink); bar.addColorStop(1, '#fb7185');
  if (p.pct > 0) { D.roundRect(x, 60, 364, Math.max(16, 4.4 * p.pct), 16, 8); x.save(); x.fillStyle = bar; x.shadowColor = C.pink; x.shadowBlur = 12; x.fill(); x.restore(); }
  text(x, p.maxed ? 'NIVEAU MAX' : `${D.fmt(p.into)} / ${D.fmt(p.need)} XP`, 60, 408, { font: F(18, 'medium') });
  text(x, `${D.fmt(p.xp)} XP total`, 500, 408, { font: F(18, 'medium'), color: '#c9cde6', align: 'right' });
  // statistiques
  const stats = [
    ['coin', p.currencyName.toUpperCase(), p.moneyRank ? `#${p.moneyRank}` : '', D.fmt(p.money), C.gold],
    ['🏆', 'CLASSEMENT XP', p.total ? `sur ${p.total}` : '', p.rank ? `#${p.rank}` : '—', C.purple],
    ['🎰', 'PARTIES DE CASINO', p.casinoNet != null ? `${D.signed(p.casinoNet)} net` : '', D.fmt(p.casinoGames), C.cyan],
    ['⚡', 'MESSAGES', '', D.fmt(p.messages), C.pink],
  ];
  stats.forEach(([icon, label, sub, value, col], i) => {
    const X = 560 + (i % 2) * 300; const Y = 96 + Math.floor(i / 2) * 128;
    D.panel(x, X, Y, 280, 108, { r: 18, fill: 'rgba(10,12,28,0.7)', border: col });
    if (icon === 'coin') D.coin(x, X + 34, Y + 36, 15, p.eco); else D.emoji(x, icon, X + 34, Y + 36, 30);
    text(x, label, X + 60, Y + 42, { font: F(15, 'medium'), color: '#c9cde6', spacing: 2, maxWidth: 210 });
    text(x, value, X + 24, Y + 88, { font: F(32, 'bold'), color: col, maxWidth: 170 });
    if (sub) text(x, sub, X + 262, Y + 86, { font: F(15), color: C.muted, align: 'right', maxWidth: 100 });
  });
  if (p.nextReward) text(x, `Prochaine récompense : ${p.nextReward}`, 560, 380, { font: F(18, 'medium'), color: '#c9cde6', maxWidth: 580 });
  if (p.brand) text(x, p.brand.toUpperCase(), W - 44, H - 30, { font: F(15, 'medium'), color: 'rgba(255,255,255,0.35)', align: 'right', spacing: 3, maxWidth: 420 });
}


module.exports = { coinflip, dice, roulette, slots, horses, chest, blackjack, poker, crash, reward, rankCard, WHEEL_EU, WHEEL_US };
