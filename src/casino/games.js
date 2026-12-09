'use strict';
const rngDefault = require('./rng');

// ── Pile ou face ──────────────────────────────────────────────────────────
function coinflip(cfg, choice, rng = rngDefault) {
  const win = rng.float() * 100 < cfg.coinflipWinChancePct;
  const side = win ? choice : choice === 'pile' ? 'face' : 'pile';
  return { win, side, multiplier: win ? 2 : 0 };
}

// ── Dés : deux dés, pari sur bas (2-6), sept ou haut (8-12) ────────────────
function dice(cfg, choice, rng = rngDefault) {
  const d1 = rng.int(1, 6);
  const d2 = rng.int(1, 6);
  const sum = d1 + d2;
  const result = sum < 7 ? 'low' : sum > 7 ? 'high' : 'seven';
  const win = result === choice;
  return { d1, d2, sum, result, win, multiplier: win ? (choice === 'seven' ? cfg.dicePayoutSeven : cfg.dicePayoutRange) : 0 };
}

// ── Roulette (le 00 américain est représenté par 37) ───────────────────────
const RED = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
const colorOf = (n) => (n === 0 || n === 37 ? 'green' : RED.has(n) ? 'red' : 'black');
const BETS = ['number', 'red', 'black', 'even', 'odd', 'low', 'high', 'dozen1', 'dozen2', 'dozen3'];

function roulette(cfg, type, number, rng = rngDefault) {
  const pockets = cfg.rouletteDoubleZero ? 38 : 37;
  const n = rng.int(0, pockets - 1);
  const zero = n === 0 || n === 37;
  let win = false;
  let payout = 0; // multiplicateur total restitué (mise comprise)
  switch (type) {
    case 'number': win = n === number; payout = 36; break;
    case 'red': win = !zero && colorOf(n) === 'red'; payout = 2; break;
    case 'black': win = !zero && colorOf(n) === 'black'; payout = 2; break;
    case 'even': win = !zero && n % 2 === 0; payout = 2; break;
    case 'odd': win = !zero && n % 2 === 1; payout = 2; break;
    case 'low': win = n >= 1 && n <= 18; payout = 2; break;
    case 'high': win = n >= 19 && n <= 36; payout = 2; break;
    case 'dozen1': win = n >= 1 && n <= 12; payout = 3; break;
    case 'dozen2': win = n >= 13 && n <= 24; payout = 3; break;
    case 'dozen3': win = n >= 25 && n <= 36; payout = 3; break;
    default: throw new Error('Pari de roulette inconnu');
  }
  return { n, label: n === 37 ? '00' : String(n), color: colorOf(n), win, multiplier: win ? payout : 0 };
}

// ── Machine à sous ────────────────────────────────────────────────────────
const SYMBOLS = [
  { s: '🍒', w: 30, x3: 7 }, { s: '🍋', w: 25, x3: 10 }, { s: '🍊', w: 20, x3: 16 }, { s: '🍇', w: 12, x3: 30 },
  { s: '🔔', w: 8, x3: 60 }, { s: '⭐', w: 4, x3: 120 }, { s: '7️⃣', w: 2, x3: 300 }, { s: '💎', w: 1, x3: 0 },
];
const JACKPOT_SYMBOL = '💎';

/** 3 symboles identiques = gain ; 2 cerises = ×1 ; 1 cerise = ×0,5 ; trois 💎 = ×100 + jackpot communautaire. */
function slots(cfg, rng = rngDefault) {
  const reels = [0, 1, 2].map(() => SYMBOLS[rng.weighted(SYMBOLS.map((x) => x.w))]);
  const [a, b, c] = reels;
  let base = 0;
  let jackpot = false;
  if (a.s === b.s && b.s === c.s) {
    if (a.s === JACKPOT_SYMBOL) { jackpot = true; base = 100; } else base = a.x3;
  } else {
    const cherries = reels.filter((r) => r.s === '🍒').length;
    base = cherries === 2 ? 1 : cherries === 1 ? 0.5 : 0;
  }
  return { reels: reels.map((r) => r.s), jackpot, multiplier: (base * cfg.slotsPayoutScalePct) / 100, base };
}

/** Taux de retour théorique (hors jackpot communautaire). */
function slotsRtp(scalePct = 100) {
  const T = SYMBOLS.reduce((s, x) => s + x.w, 0);
  let rtp = 0;
  for (const a of SYMBOLS) for (const b of SYMBOLS) for (const c of SYMBOLS) {
    const p = (a.w * b.w * c.w) / T ** 3;
    let base;
    if (a === b && b === c) base = a.s === JACKPOT_SYMBOL ? 100 : a.x3;
    else { const ch = [a, b, c].filter((x) => x.s === '🍒').length; base = ch === 2 ? 1 : ch === 1 ? 0.5 : 0; }
    rtp += p * base * (scalePct / 100);
  }
  return rtp;
}

// ── Crash ─────────────────────────────────────────────────────────────────
/** P(X ≥ x) = (1 − edge) / x : l'espérance d'un retrait à x vaut (1 − edge), quel que soit x. */
function crashPoint(cfg, rng = rngDefault) {
  const u = rng.float();
  const x = Math.floor(((1 - cfg.crashHouseEdgePct / 100) / (1 - u)) * 100) / 100;
  return Math.min(cfg.crashMaxMultiplier, Math.max(1, x));
}
/** Multiplicateur affiché au bout de `seconds` secondes (croissance exponentielle). */
const crashMultiplier = (seconds) => Math.floor(Math.exp(0.08 * seconds) * 100) / 100;

// ── Courses de chevaux ────────────────────────────────────────────────────
const HORSES = [
  { name: 'Éclair', w: 30 }, { name: 'Tempête', w: 24 }, { name: 'Galaxie', w: 20 },
  { name: 'Mirage', w: 14 }, { name: 'Outsider', w: 8 }, { name: 'Miracle', w: 4 },
];
function horseOdds(cfg) {
  const T = HORSES.reduce((s, h) => s + h.w, 0);
  return HORSES.map((h) => Math.floor(((1 - cfg.horsesEdgePct / 100) / (h.w / T)) * 100) / 100);
}
/** Classement final : tirage sans remise selon les poids (le premier est le vainqueur). */
function race(rng = rngDefault) {
  const pool = HORSES.map((h, i) => ({ i, w: h.w }));
  const order = [];
  while (pool.length) order.push(pool.splice(rng.weighted(pool.map((p) => p.w)), 1)[0].i);
  return order;
}

// ── Coffres mystères ──────────────────────────────────────────────────────
const CHESTS = {
  bronze: { label: '🟫 Coffre de bronze', price: 'chestBronzePrice', prizes: [[0, 35], [0.5, 30], [1, 20], [2, 10], [5, 4], [20, 1]] },
  silver: { label: '⬜ Coffre d\'argent', price: 'chestSilverPrice', prizes: [[0, 35], [0.5, 30], [1, 20], [2, 10], [5, 4], [20, 1]] },
  gold: { label: '🟨 Coffre d\'or', price: 'chestGoldPrice', prizes: [[0, 58], [0.5, 26], [1, 12], [2, 6], [5, 3], [10, 2], [30, 1]] },
};
function chest(tier, rng = rngDefault) {
  const prizes = CHESTS[tier].prizes;
  return { multiplier: prizes[rng.weighted(prizes.map((p) => p[1]))][0] };
}
const chestRtp = (tier) => { const p = CHESTS[tier].prizes; return p.reduce((s, [m, w]) => s + m * w, 0) / p.reduce((s, [, w]) => s + w, 0); };

module.exports = { coinflip, dice, roulette, BETS, colorOf, slots, slotsRtp, SYMBOLS, crashPoint, crashMultiplier, HORSES, horseOdds, race, CHESTS, chest, chestRtp };
