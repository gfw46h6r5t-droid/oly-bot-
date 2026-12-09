'use strict';
const { newShoe } = require('./cards');

/** Tableau des gains (vidéo-poker « Valets ou mieux »). Multiplicateurs de la mise, mise comprise. */
const PAYTABLE = [
  ['royal', 'Quinte flush royale', 800], ['straightFlush', 'Quinte flush', 50], ['four', 'Carré', 25], ['fullHouse', 'Full', 8],
  ['flush', 'Couleur', 5], ['straight', 'Quinte', 4], ['three', 'Brelan', 3], ['twoPair', 'Double paire', 2], ['jacks', 'Paire de valets ou mieux', 1],
];

/** Évalue une main de 5 cartes → clé de combinaison ou null. */
function evaluate(cards) {
  const flush = cards.every((c) => c.s === cards[0].s);
  const counts = new Map();
  cards.forEach((c) => counts.set(c.r, (counts.get(c.r) || 0) + 1));
  const groups = [...counts.values()].sort((a, b) => b - a);
  const uniq = [...counts.keys()].sort((a, b) => a - b);
  const broadway = uniq.join() === '0,9,10,11,12'; // 10-J-Q-K-As
  const straight = uniq.length === 5 && (uniq[4] - uniq[0] === 4 || broadway);
  if (straight && flush && broadway) return 'royal';
  if (straight && flush) return 'straightFlush';
  if (groups[0] === 4) return 'four';
  if (groups[0] === 3 && groups[1] === 2) return 'fullHouse';
  if (flush) return 'flush';
  if (straight) return 'straight';
  if (groups[0] === 3) return 'three';
  if (groups[0] === 2 && groups[1] === 2) return 'twoPair';
  if (groups[0] === 2) {
    const pair = [...counts.entries()].find(([, n]) => n === 2)[0];
    if (pair === 0 || pair >= 10) return 'jacks';
  }
  return null;
}

function start(rng, bet) {
  const deck = newShoe(rng, 1);
  return { bet, deck, hand: [deck.pop(), deck.pop(), deck.pop(), deck.pop(), deck.pop()], held: [false, false, false, false, false], done: false, result: null, payout: 0 };
}

/** Remplace les cartes non gardées puis calcule le gain. */
function draw(g, cfg) {
  g.hand = g.hand.map((c, i) => (g.held[i] ? c : g.deck.pop()));
  g.done = true;
  g.result = evaluate(g.hand);
  const row = PAYTABLE.find((p) => p[0] === g.result);
  g.payout = row ? Math.floor((g.bet * row[2] * cfg.pokerPayoutScalePct) / 100) : 0;
  return g;
}

module.exports = { PAYTABLE, evaluate, start, draw };
