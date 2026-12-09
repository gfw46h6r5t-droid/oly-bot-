'use strict';
const SUITS = ['♠️', '♥️', '♦️', '♣️'];
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

/** Sabot de `decks` paquets mélangés. Carte = { r: 0..12 (0 = As), s: 0..3 }. */
function newShoe(rng, decks = 1) {
  const cards = [];
  for (let d = 0; d < decks; d += 1) for (let s = 0; s < 4; s += 1) for (let r = 0; r < 13; r += 1) cards.push({ r, s });
  return rng.shuffle(cards);
}
const label = (c) => `${RANKS[c.r]}${SUITS[c.s]}`;
const show = (cards) => cards.map(label).join(' ');

module.exports = { newShoe, label, show, RANKS, SUITS };
