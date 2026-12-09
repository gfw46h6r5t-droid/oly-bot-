'use strict';
const { UserError } = require('../utils/errors');
const { KeyedLock } = require('../utils/mutex');
const defaultRng = require('./rng');
const bj = require('./blackjack');
const pk = require('./poker');
const games = require('./games');

/**
 * Parties interactives (blackjack, poker, crash). L'état de jeu vit en mémoire ; la mise, elle, est
 * déjà débitée et enregistrée en base (casino_sessions). Si le bot redémarre, recoverSessions() rembourse.
 * Chaque action sur une partie est sérialisée (double-clics inoffensifs).
 */
module.exports = function createLive(ctx) {
  const { casino } = ctx;
  const rng = () => ctx.rng ?? defaultRng;
  const live = new Map();
  const lock = new KeyedLock();

  const get = (id, userId, type) => {
    const s = live.get(id);
    if (!s || s.type !== type) throw new UserError('Cette partie est terminée ou introuvable.');
    if (s.userId !== userId) throw new UserError('Cette partie n\'est pas la tienne.');
    return s;
  };
  const close = (id) => live.delete(id);

  // ── Blackjack ──
  const bjView = (s) => ({ id: s.id, bet: s.game.doubled ? s.game.bet * 2 : s.game.bet, player: s.game.player, dealer: s.game.dealer, done: s.game.done, outcome: s.game.outcome,
    payout: s.game.payout, net: s.game.payout - (s.game.doubled ? s.game.bet * 2 : s.game.bet), playerValue: bj.value(s.game.player), dealerValue: bj.value(s.game.dealer) });

  async function bjFinishIfDone(s) {
    if (!s.game.done) return;
    close(s.id);
    await casino.finishSession(s.id, s.game.payout, { outcome: s.game.outcome, player: bj.value(s.game.player).total, dealer: bj.value(s.game.dealer).total, doubled: s.game.doubled });
  }

  async function blackjackStart(g, u, bet) {
    const id = await casino.startSession(g, u, 'blackjack', bet);
    try {
      const cfg = await casino.cfgOf(g);
      const s = { id, type: 'blackjack', guildId: g, userId: u, cfg, game: bj.start(rng(), bet, cfg) };
      live.set(id, s);
      await bjFinishIfDone(s);
      return bjView(s);
    } catch (err) { close(id); throw err; }
  }

  function blackjackAction(id, userId, action) {
    return lock.run(`s${id}`, async () => {
      const s = get(id, userId, 'blackjack');
      if (action === 'hit') bj.hit(s.game, s.cfg);
      else if (action === 'stand') bj.stand(s.game, s.cfg);
      else if (action === 'double') {
        if (s.game.player.length !== 2) throw new UserError('Tu ne peux doubler qu\'avec tes deux premières cartes.');
        await casino.raiseSession(id, s.game.bet); // peut échouer (fonds, limites) : la partie continue alors
        bj.double(s.game, s.cfg);
      } else throw new UserError('Action inconnue.');
      await bjFinishIfDone(s);
      return bjView(s);
    });
  }

  // ── Poker ──
  const pkView = (s) => ({ id: s.id, bet: s.game.bet, hand: s.game.hand, held: [...s.game.held], done: s.game.done, result: s.game.result, payout: s.game.payout, net: s.game.payout - s.game.bet });

  async function pokerStart(g, u, bet) {
    const id = await casino.startSession(g, u, 'poker', bet);
    try {
      const cfg = await casino.cfgOf(g);
      const s = { id, type: 'poker', guildId: g, userId: u, cfg, game: pk.start(rng(), bet) };
      live.set(id, s);
      return pkView(s);
    } catch (err) { close(id); throw err; }
  }

  function pokerToggle(id, userId, index) {
    return lock.run(`s${id}`, async () => {
      const s = get(id, userId, 'poker');
      if (!Number.isInteger(index) || index < 0 || index > 4) throw new UserError('Carte invalide.');
      s.game.held[index] = !s.game.held[index];
      return pkView(s);
    });
  }

  function pokerDraw(id, userId) {
    return lock.run(`s${id}`, async () => {
      const s = get(id, userId, 'poker');
      pk.draw(s.game, s.cfg);
      close(id);
      await casino.finishSession(id, s.game.payout, { result: s.game.result, hand: s.game.hand.map((c) => `${c.r}/${c.s}`) });
      return pkView(s);
    });
  }

  // ── Crash ──
  async function crashStart(g, u, bet) {
    const id = await casino.startSession(g, u, 'crash', bet);
    try {
      const cfg = await casino.cfgOf(g);
      const s = { id, type: 'crash', guildId: g, userId: u, bet, crashPoint: games.crashPoint(cfg, rng()), startedAt: ctx.now() };
      live.set(id, s);
      return { id, bet, multiplier: 1 };
    } catch (err) { close(id); throw err; }
  }

  const crashMult = (s, now) => games.crashMultiplier((now - s.startedAt) / 1000);

  /** Avance la partie : retourne { crashed, multiplier } ; si le point de crash est atteint, la mise est perdue. */
  function crashTick(id, userId, now = ctx.now()) {
    return lock.run(`s${id}`, async () => {
      const s = get(id, userId, 'crash');
      const mult = crashMult(s, now);
      if (mult >= s.crashPoint) {
        close(id);
        await casino.finishSession(id, 0, { crashPoint: s.crashPoint, cashedOut: null });
        return { id, done: true, crashed: true, crashPoint: s.crashPoint, bet: s.bet, payout: 0, net: -s.bet };
      }
      return { id, done: false, multiplier: mult, bet: s.bet };
    });
  }

  /** Encaissement : le multiplicateur est calculé côté serveur à l'instant du clic (jamais fourni par le client). */
  function crashCashout(id, userId, now = ctx.now()) {
    return lock.run(`s${id}`, async () => {
      const s = get(id, userId, 'crash');
      const mult = crashMult(s, now);
      close(id);
      if (mult >= s.crashPoint) {
        await casino.finishSession(id, 0, { crashPoint: s.crashPoint, cashedOut: null });
        return { id, done: true, crashed: true, crashPoint: s.crashPoint, bet: s.bet, payout: 0, net: -s.bet };
      }
      const payout = Math.floor(s.bet * mult);
      await casino.finishSession(id, payout, { crashPoint: s.crashPoint, cashedOut: mult });
      return { id, done: true, crashed: false, multiplier: mult, crashPoint: s.crashPoint, bet: s.bet, payout, net: payout - s.bet };
    });
  }

  /** Expiration (inactivité) : le blackjack se termine en « rester », le poker tire avec les cartes gardées. */
  async function timeout(id) {
    const s = live.get(id);
    if (!s) return null;
    if (s.type === 'blackjack') return blackjackAction(id, s.userId, 'stand');
    if (s.type === 'poker') return pokerDraw(id, s.userId);
    return crashCashout(id, s.userId);
  }

  return { blackjackStart, blackjackAction, pokerStart, pokerToggle, pokerDraw, crashStart, crashTick, crashCashout, timeout, isOpen: (id) => live.has(id), _live: live };
};
