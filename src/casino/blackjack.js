'use strict';
const { newShoe } = require('./cards');

/** Valeur d'une main : { total, soft } (l'as vaut 11 tant que ça ne dépasse pas 21). */
function value(cards) {
  let total = 0;
  let aces = 0;
  for (const c of cards) {
    if (c.r === 0) { aces += 1; total += 11; } else total += Math.min(10, c.r + 1);
  }
  while (total > 21 && aces > 0) { total -= 10; aces -= 1; }
  return { total, soft: aces > 0 };
}
const isBlackjack = (cards) => cards.length === 2 && value(cards).total === 21;

/** Nouvelle partie. Un « naturel » (chez le joueur ou le croupier) résout immédiatement la main. */
function start(rng, bet, cfg) {
  const shoe = newShoe(rng, 6);
  const g = { bet, shoe, player: [shoe.pop(), shoe.pop()], dealer: [shoe.pop(), shoe.pop()], doubled: false, done: false, outcome: null, payout: 0 };
  const pbj = isBlackjack(g.player);
  const dbj = isBlackjack(g.dealer);
  if (pbj || dbj) {
    g.done = true;
    if (pbj && dbj) { g.outcome = 'push'; g.payout = bet; } else if (pbj) { g.outcome = 'blackjack'; g.payout = bet + Math.floor(bet * cfg.blackjackPayout); } else { g.outcome = 'lose'; g.payout = 0; }
  }
  return g;
}

function dealerPlay(g, cfg) {
  for (;;) {
    const v = value(g.dealer);
    if (v.total < 17 || (v.total === 17 && v.soft && cfg.blackjackDealerHitsSoft17)) g.dealer.push(g.shoe.pop()); else break;
  }
}

/** `g.bet` est la mise initiale ; en cas de double, la mise totale engagée est 2 × g.bet. */
function settle(g, cfg) {
  const p = value(g.player).total;
  g.done = true;
  if (p > 21) { g.outcome = 'bust'; g.payout = 0; return g; }
  dealerPlay(g, cfg);
  const d = value(g.dealer).total;
  const stake = g.doubled ? g.bet * 2 : g.bet;
  if (d > 21 || p > d) { g.outcome = 'win'; g.payout = stake * 2; } else if (p === d) { g.outcome = 'push'; g.payout = stake; } else { g.outcome = 'lose'; g.payout = 0; }
  return g;
}

function hit(g, cfg) {
  g.player.push(g.shoe.pop());
  return value(g.player).total >= 21 ? settle(g, cfg) : g;
}
const stand = (g, cfg) => settle(g, cfg);
function double(g, cfg) {
  g.doubled = true;
  g.player.push(g.shoe.pop());
  return settle(g, cfg);
}

module.exports = { value, isBlackjack, start, hit, stand, double };
