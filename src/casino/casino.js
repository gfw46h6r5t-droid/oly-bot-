'use strict';
const { UserError } = require('../utils/errors');
const { assertAmount } = require('../utils/amounts');
const games = require('./games');
const defaultRng = require('./rng');

const DAY = 86_400_000;
const H = 3_600_000;

module.exports = function createCasino(ctx) {
  const { db, settings, accounts } = ctx;
  const rng = () => ctx.rng ?? defaultRng;
  const cfgOf = async (g) => (await settings.get(g)).casino;

  async function ensureJackpot(g) {
    await accounts.ensureGuild(g);
    await db.run('INSERT INTO casino_jackpot(guild_id) VALUES(?) ON CONFLICT(guild_id) DO NOTHING', [g]);
  }

  // ── Contrôles préalables (limites, endettement) ─────────────────────────
  async function precheck(g, u, bet, cfg, { fixed = false } = {}) {
    await accounts.ensureAccount(g, u);
    assertAmount(bet, { label: 'La mise' });
    if (!fixed) {
      if (bet < cfg.minBet) throw new UserError(`Mise minimale : ${cfg.minBet}.`);
      if (bet > cfg.maxBet) throw new UserError(`Mise maximale : ${cfg.maxBet}.`);
    }
    if (cfg.blockWhileIndebted && (await accounts.debtOf(g, u))) throw new UserError('Le casino est interdit tant que tu as un prêt en cours.');
    const since = ctx.now() - DAY;
    const agg = await db.get('SELECT COALESCE(SUM(bet),0) AS wagered, COALESCE(SUM(bet - payout),0) AS lost FROM casino_games WHERE guild_id = ? AND user_id = ? AND created_at > ?', [g, u, since]);
    const open = await db.get(`SELECT COALESCE(SUM(bet),0) AS b FROM casino_sessions WHERE guild_id = ? AND user_id = ? AND status = 'open'`, [g, u]);
    if (cfg.dailyWagerLimit > 0 && agg.wagered + open.b + bet > cfg.dailyWagerLimit) {
      throw new UserError(`Limite de mises sur 24 h atteinte (${cfg.dailyWagerLimit}). Reviens plus tard.`);
    }
    if (cfg.dailyLossLimit > 0 && agg.lost >= cfg.dailyLossLimit) {
      throw new UserError(`Limite de pertes sur 24 h atteinte (${cfg.dailyLossLimit}). Fais une pause : le casino te rouvrira demain.`);
    }
  }

  async function recordGame(g, u, game, bet, payout, details) {
    await db.run('INSERT INTO casino_games(guild_id,user_id,game,bet,payout,details,created_at) VALUES(?,?,?,?,?,?,?)', [g, u, game, bet, payout, JSON.stringify(details ?? {}), ctx.now()]);
    const cfg = await cfgOf(g);
    const loss = bet - payout;
    if (loss > 0 && cfg.jackpotContributionPct > 0) {
      const part = Math.floor((loss * cfg.jackpotContributionPct) / 100);
      if (part > 0) { await ensureJackpot(g); await db.run('UPDATE casino_jackpot SET pool = pool + ? WHERE guild_id = ?', [part, g]); }
    }
  }

  async function awardJackpot(g, u) {
    await ensureJackpot(g);
    const j = await db.get('SELECT pool FROM casino_jackpot WHERE guild_id = ?', [g]);
    await db.run('UPDATE casino_jackpot SET pool = 0, last_winner_id = ?, last_win_amount = ?, last_win_at = ?, total_won = total_won + ? WHERE guild_id = ?', [u, j.pool, ctx.now(), j.pool, g]);
    return j.pool;
  }

  /** Partie instantanée atomique : mise débitée, résultat tiré, gain crédité, partie enregistrée. */
  async function play(g, u, game, bet, resolve, opts = {}) {
    const cfg = await cfgOf(g);
    return db.transaction(async () => {
      await precheck(g, u, bet, cfg, opts);
      await accounts.adjust(g, u, { wallet: -bet }, { type: 'casino_bet', note: game });
      const res = resolve(cfg);
      let payout = Math.floor(bet * res.multiplier);
      let jackpot = 0;
      if (res.jackpot) { jackpot = await awardJackpot(g, u); payout += jackpot; }
      if (payout > 0) await accounts.adjust(g, u, { wallet: payout }, { type: 'casino_win', note: game });
      await recordGame(g, u, game, bet, payout, { ...res.details, multiplier: res.multiplier, jackpot });
      return { ...res, game, bet, payout, net: payout - bet, jackpot };
    });
  }

  const coinflip = (g, u, bet, choice) => play(g, u, 'coinflip', bet, (cfg) => { const r = games.coinflip(cfg, choice, rng()); return { ...r, details: { choice, side: r.side } }; });
  const dice = (g, u, bet, choice) => play(g, u, 'dice', bet, (cfg) => { const r = games.dice(cfg, choice, rng()); return { ...r, details: { choice, sum: r.sum } }; });
  const roulette = (g, u, bet, type, number = null) => play(g, u, 'roulette', bet, (cfg) => {
    if (type === 'number' && !(Number.isInteger(number) && number >= 0 && number <= 36)) throw new UserError('Choisis un numéro entre 0 et 36.');
    const r = games.roulette(cfg, type, number, rng()); return { ...r, details: { type, number, n: r.label } };
  });
  const slots = (g, u, bet) => play(g, u, 'slots', bet, (cfg) => { const r = games.slots(cfg, rng()); return { ...r, details: { reels: r.reels } }; });
  async function horses(g, u, bet, horse) {
    if (!Number.isInteger(horse) || horse < 1 || horse > games.HORSES.length) throw new UserError(`Choisis un cheval entre 1 et ${games.HORSES.length}.`);
    return play(g, u, 'horses', bet, (cfg) => {
      const order = games.race(rng());
      const odds = games.horseOdds(cfg);
      const win = order[0] === horse - 1;
      return { order, odds, win, horse: horse - 1, multiplier: win ? odds[horse - 1] : 0, details: { horse, winner: order[0] + 1 } };
    });
  }
  async function chest(g, u, tier) {
    if (!games.CHESTS[tier]) throw new UserError('Coffre inconnu.');
    const cfg = await cfgOf(g);
    return play(g, u, `chest_${tier}`, cfg[games.CHESTS[tier].price], () => ({ ...games.chest(tier, rng()), details: { tier } }), { fixed: true });
  }

  // ── Parties interactives (blackjack, poker, crash) ─────────────────────
  async function startSession(g, u, game, bet) {
    const cfg = await cfgOf(g);
    return db.transaction(async () => {
      await precheck(g, u, bet, cfg);
      const open = await db.get(`SELECT id FROM casino_sessions WHERE guild_id = ? AND user_id = ? AND status = 'open'`, [g, u]);
      if (open) throw new UserError('Tu as déjà une partie en cours. Termine-la d\'abord.');
      await accounts.adjust(g, u, { wallet: -bet }, { type: 'casino_bet', note: game });
      return db.insert('INSERT INTO casino_sessions(guild_id,user_id,game,bet,created_at) VALUES(?,?,?,?,?)', [g, u, game, bet, ctx.now()]);
    });
  }

  /** Mise supplémentaire en cours de partie (double). */
  async function raiseSession(id, extra) {
    return db.transaction(async () => {
      const s = await db.get(`SELECT * FROM casino_sessions WHERE id = ? AND status = 'open'`, [id]);
      if (!s) throw new UserError('Partie introuvable.');
      const cfg = await cfgOf(s.guild_id);
      if (cfg.dailyWagerLimit > 0) {
        const agg = await db.get('SELECT COALESCE(SUM(bet),0) AS w FROM casino_games WHERE guild_id = ? AND user_id = ? AND created_at > ?', [s.guild_id, s.user_id, ctx.now() - DAY]);
        const open = await db.get(`SELECT COALESCE(SUM(bet),0) AS b FROM casino_sessions WHERE guild_id = ? AND user_id = ? AND status = 'open'`, [s.guild_id, s.user_id]);
        if (agg.w + open.b + extra > cfg.dailyWagerLimit) throw new UserError('Limite de mises sur 24 h atteinte : impossible de doubler.');
      }
      await accounts.adjust(s.guild_id, s.user_id, { wallet: -extra }, { type: 'casino_bet', note: `${s.game} (double)` });
      await db.run('UPDATE casino_sessions SET bet = bet + ? WHERE id = ?', [extra, id]);
    });
  }

  async function finishSession(id, payout, details = {}) {
    return db.transaction(async () => {
      const s = await db.get(`SELECT * FROM casino_sessions WHERE id = ? AND status = 'open'`, [id]);
      if (!s) throw new UserError('Cette partie est déjà terminée.');
      await db.run(`UPDATE casino_sessions SET status = 'closed' WHERE id = ?`, [id]);
      if (payout > 0) await accounts.adjust(s.guild_id, s.user_id, { wallet: payout }, { type: 'casino_win', note: s.game });
      await recordGame(s.guild_id, s.user_id, s.game, s.bet, payout, details);
      return { bet: s.bet, payout, net: payout - s.bet };
    });
  }

  /** Au démarrage : rembourse les parties interrompues (redémarrage, crash) — personne ne perd sa mise. */
  async function recoverSessions() {
    const open = await db.all(`SELECT * FROM casino_sessions WHERE status = 'open'`);
    for (const s of open) {
      await db.transaction(async () => {
        await db.run(`UPDATE casino_sessions SET status = 'closed' WHERE id = ?`, [s.id]);
        await accounts.adjust(s.guild_id, s.user_id, { wallet: s.bet }, { type: 'casino_refund', note: `${s.game} interrompu` });
      });
    }
    return open.length;
  }

  // ── Loterie ─────────────────────────────────────────────────────────────
  async function lotteryRound(g) {
    const cfg = await cfgOf(g);
    await accounts.ensureGuild(g);
    let r = await db.get(`SELECT * FROM lottery_rounds WHERE guild_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1`, [g]);
    if (!r) {
      const now = ctx.now();
      const id = await db.insert('INSERT INTO lottery_rounds(guild_id,ticket_price,ends_at,created_at) VALUES(?,?,?,?)', [g, cfg.lotteryTicketPrice, now + cfg.lotteryIntervalH * H, now]);
      r = await db.get('SELECT * FROM lottery_rounds WHERE id = ?', [id]);
    }
    return r;
  }

  async function lotteryInfo(g, u) {
    const r = await lotteryRound(g);
    const t = await db.get('SELECT COALESCE(SUM(qty),0) AS total, COUNT(*) AS players FROM lottery_tickets WHERE round_id = ?', [r.id]);
    const mine = await db.get('SELECT qty FROM lottery_tickets WHERE round_id = ? AND user_id = ?', [r.id, u]);
    const last = await db.get(`SELECT * FROM lottery_rounds WHERE guild_id = ? AND status = 'drawn' ORDER BY id DESC LIMIT 1`, [g]);
    return { round: r, tickets: t.total, players: t.players, mine: mine?.qty ?? 0, last };
  }

  async function lotteryBuy(g, u, qty) {
    const cfg = await cfgOf(g);
    if (!Number.isInteger(qty) || qty < 1) throw new UserError('Nombre de tickets invalide.');
    return db.transaction(async () => {
      const r = await lotteryRound(g);
      await accounts.ensureAccount(g, u);
      if (cfg.blockWhileIndebted && (await accounts.debtOf(g, u))) throw new UserError('Le casino est interdit tant que tu as un prêt en cours.');
      const mine = (await db.get('SELECT qty FROM lottery_tickets WHERE round_id = ? AND user_id = ?', [r.id, u]))?.qty ?? 0;
      if (mine + qty > cfg.lotteryMaxTickets) throw new UserError(`Maximum ${cfg.lotteryMaxTickets} tickets par tirage (tu en as ${mine}).`);
      const cost = qty * r.ticket_price;
      await accounts.adjust(g, u, { wallet: -cost }, { type: 'lottery_ticket', note: `Tirage #${r.id}` });
      await db.run('INSERT INTO lottery_tickets(round_id,user_id,qty) VALUES(?,?,?) ON CONFLICT(round_id,user_id) DO UPDATE SET qty = qty + excluded.qty', [r.id, u, qty]);
      await db.run('UPDATE lottery_rounds SET pool = pool + ? WHERE id = ?', [cost, r.id]);
      return { round: r, qty, cost, mine: mine + qty };
    });
  }

  /** Tirage si l'échéance est passée (ou `force`). Sans ticket, l'échéance est simplement repoussée. */
  async function lotteryDraw(g, { force = false } = {}) {
    const cfg = await cfgOf(g);
    return db.transaction(async () => {
      const r = await lotteryRound(g);
      if (!force && r.ends_at > ctx.now()) return null;
      const rows = await db.all('SELECT user_id, qty FROM lottery_tickets WHERE round_id = ? ORDER BY user_id', [r.id]);
      const now = ctx.now();
      if (!rows.length) {
        await db.run('UPDATE lottery_rounds SET ends_at = ?, ticket_price = ? WHERE id = ?', [now + cfg.lotteryIntervalH * H, cfg.lotteryTicketPrice, r.id]);
        return null;
      }
      const winner = rows[rng().weighted(rows.map((x) => x.qty))].user_id;
      const prize = Math.floor((r.pool * (100 - cfg.lotteryHouseFeePct)) / 100);
      if (prize > 0) await accounts.adjust(g, winner, { bank: prize }, { type: 'lottery_win', note: `Tirage #${r.id}` });
      await accounts.addTreasury(g, r.pool - prize);
      await db.run(`UPDATE lottery_rounds SET status = 'drawn', winner_id = ?, prize = ?, drawn_at = ? WHERE id = ?`, [winner, prize, now, r.id]);
      await lotteryRound(g);
      return { type: 'lottery', roundId: r.id, winnerId: winner, prize, pool: r.pool, tickets: rows.reduce((s, x) => s + x.qty, 0), players: rows.length };
    });
  }

  // ── Statistiques ────────────────────────────────────────────────────────
  async function jackpot(g) {
    await ensureJackpot(g);
    return db.get('SELECT * FROM casino_jackpot WHERE guild_id = ?', [g]);
  }

  async function stats(g) {
    await accounts.ensureGuild(g);
    const t = await db.get('SELECT COUNT(*) AS games, COALESCE(SUM(bet),0) AS wagered, COALESCE(SUM(payout),0) AS paid, COUNT(DISTINCT user_id) AS players FROM casino_games WHERE guild_id = ?', [g]);
    const d = await db.get('SELECT COALESCE(SUM(bet),0) AS wagered, COALESCE(SUM(payout),0) AS paid FROM casino_games WHERE guild_id = ? AND created_at > ?', [g, ctx.now() - DAY]);
    const byGame = await db.all('SELECT game, COUNT(*) AS n, SUM(bet) AS wagered, SUM(payout) AS paid FROM casino_games WHERE guild_id = ? GROUP BY game ORDER BY wagered DESC', [g]);
    const big = await db.get('SELECT user_id, game, payout - bet AS net FROM casino_games WHERE guild_id = ? ORDER BY payout - bet DESC LIMIT 1', [g]);
    return { ...t, profit: t.wagered - t.paid, day: { ...d, profit: d.wagered - d.paid }, byGame, biggest: big && big.net > 0 ? big : null, jackpot: await jackpot(g) };
  }

  const userStats = (g, u) => db.get('SELECT COUNT(*) AS games, COALESCE(SUM(bet),0) AS wagered, COALESCE(SUM(payout),0) AS paid FROM casino_games WHERE guild_id = ? AND user_id = ?', [g, u]);

  async function history(g, u, { page = 0, size = 10 } = {}) {
    const total = (await db.get('SELECT COUNT(*) AS c FROM casino_games WHERE guild_id = ? AND user_id = ?', [g, u])).c;
    const rows = await db.all('SELECT * FROM casino_games WHERE guild_id = ? AND user_id = ? ORDER BY id DESC LIMIT ? OFFSET ?', [g, u, size, page * size]);
    return { rows, total, pages: Math.max(1, Math.ceil(total / size)) };
  }

  async function leaderboard(g, { page = 0, size = 10 } = {}) {
    const all = await db.all('SELECT user_id, SUM(payout - bet) AS net, COUNT(*) AS games, SUM(bet) AS wagered FROM casino_games WHERE guild_id = ? GROUP BY user_id ORDER BY net DESC', [g]);
    return { rows: all.slice(page * size, (page + 1) * size), total: all.length, pages: Math.max(1, Math.ceil(all.length / size)) };
  }

  async function addJackpot(g, actor, amount) {
    assertAmount(amount, { label: 'Le montant' });
    await ensureJackpot(g);
    await db.run('UPDATE casino_jackpot SET pool = pool + ? WHERE guild_id = ?', [amount, g]);
    await ctx.audit.log(g, actor, 'casino.jackpot_add', { amount });
    return jackpot(g);
  }

  return { coinflip, dice, roulette, slots, horses, chest, startSession, raiseSession, finishSession, recoverSessions, lotteryInfo, lotteryBuy, lotteryDraw,
    jackpot, stats, userStats, history, leaderboard, addJackpot, cfgOf };
};
