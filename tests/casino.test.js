'use strict';
require('./helpers/discordStub');
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeCtx, G, A, B, DAY, H } = require('./helpers/ctx');
const { makeInteraction } = require('./helpers/fakeInteraction');
const { loadCommands } = require('../src/systems/commandLoader');
const games = require('../src/casino/games');
const bj = require('../src/casino/blackjack');
const pk = require('../src/casino/poker');
const real = require('../src/casino/rng');

const commands = loadCommands();
const wallet = async (ctx, u = A) => (await ctx.accounts.getAccount(G, u)).wallet;
const rich = (ctx, n = '1000000') => ctx.settings.set(G, 'economy.startingWallet', n);

/** Aléa déterministe : float / int / weighted pilotés par des files, mélange = identité. */
function stub({ floats = [], ints = [], weights = [] } = {}) {
  return { float: () => (floats.length ? floats.shift() : 0.5), int: (a) => (ints.length ? ints.shift() : a), weighted: () => (weights.length ? weights.shift() : 0), shuffle: (x) => x };
}
const card = (r, s = 0) => ({ r, s });

test('pile ou face : mise débitée, gain crédité, historique et jackpot', async () => {
  const ctx = await makeCtx(); await rich(ctx, '10000');
  ctx.rng = stub({ floats: [0.1, 0.9] });
  const w = await ctx.casino.coinflip(G, A, 1000, 'pile');
  assert.equal(w.win, true); assert.equal(w.payout, 2000); assert.equal(await wallet(ctx), 11000);
  const l = await ctx.casino.coinflip(G, A, 1000, 'pile');
  assert.equal(l.win, false); assert.equal(l.payout, 0); assert.equal(await wallet(ctx), 10000);
  assert.equal((await ctx.casino.jackpot(G)).pool, 20, '2 % de la perte de 1000');
  const h = await ctx.casino.history(G, A);
  assert.equal(h.total, 2);
  const tx = await ctx.db.all("SELECT type FROM transactions WHERE user_id = ? AND type LIKE 'casino%'", [A]);
  assert.equal(tx.length, 3, 'deux mises + un gain');
});

test('limites : mise min/max, fonds insuffisants (atomique), limite de mises et de pertes sur 24 h', async () => {
  const ctx = await makeCtx(); await rich(ctx, '5000');
  await assert.rejects(ctx.casino.coinflip(G, A, 5, 'pile'), /minimale/);
  await assert.rejects(ctx.casino.coinflip(G, A, 200000, 'pile'), /maximale/);
  await assert.rejects(ctx.casino.coinflip(G, A, 6000, 'pile'));
  assert.equal(await wallet(ctx), 5000);
  assert.equal((await ctx.casino.history(G, A)).total, 0);

  await rich(ctx, '1000000');
  await ctx.settings.set(G, 'casino.dailyWagerLimit', '3000');
  ctx.rng = stub({ floats: [0.1, 0.1, 0.1] });
  await ctx.casino.coinflip(G, B, 1000, 'pile'); await ctx.casino.coinflip(G, B, 1000, 'pile');
  await assert.rejects(ctx.casino.coinflip(G, B, 1500, 'pile'), /Limite de mises/);
  ctx.advance(DAY + H);
  await ctx.casino.coinflip(G, B, 1500, 'pile');

  await ctx.settings.set(G, 'casino.dailyWagerLimit', '0');
  await ctx.settings.set(G, 'casino.dailyLossLimit', '1500');
  ctx.rng = stub({ floats: [0.99, 0.99] });
  await ctx.casino.coinflip(G, 'userD', 1000, 'pile'); await ctx.casino.coinflip(G, 'userD', 1000, 'pile');
  await assert.rejects(ctx.casino.coinflip(G, 'userD', 100, 'pile'), /Limite de pertes/);
});

test('prêt en cours : casino interdit', async () => {
  const ctx = await makeCtx(); await rich(ctx, '20000');
  await ctx.loans.take(G, A, 2000);
  assert.ok(await ctx.casino.coinflip(G, A, 100, 'pile'), 'autorisé par défaut');
  await ctx.settings.set(G, 'casino.blockWhileIndebted', 'oui');
  await assert.rejects(ctx.casino.coinflip(G, A, 100, 'pile'), /prêt/);
});

test('dés, roulette, chevaux, coffres : résultats déterministes', async () => {
  const ctx = await makeCtx(); await rich(ctx, '100000');
  ctx.rng = stub({ ints: [3, 4] });
  const d = await ctx.casino.dice(G, A, 100, 'seven');
  assert.equal(d.sum, 7); assert.equal(d.payout, 550);
  ctx.rng = stub({ ints: [17] });
  const r = await ctx.casino.roulette(G, A, 100, 'number', 17);
  assert.equal(r.payout, 3600);
  await assert.rejects(ctx.casino.roulette(G, A, 100, 'number', 99), /0 et 36/);
  ctx.rng = stub({ ints: [14] });
  assert.equal((await ctx.casino.roulette(G, A, 100, 'red')).win, true);
  const before = await wallet(ctx);
  ctx.rng = stub({ weights: [5] });
  const c = await ctx.casino.chest(G, A, 'bronze');
  assert.equal(c.multiplier, 20); assert.equal(c.payout, 2000);
  assert.equal(await wallet(ctx), before - 100 + 2000);
  await assert.rejects(ctx.casino.chest(G, A, 'diamond'), /inconnu/);
  const h = await ctx.casino.horses(G, A, 100, 1);
  assert.ok([0, Math.floor(100 * h.odds[0])].includes(h.payout));
  await assert.rejects(ctx.casino.horses(G, A, 100, 9));
});

test('machines à sous : 💎💎💎 remporte la cagnotte communautaire', async () => {
  const ctx = await makeCtx(); await rich(ctx, '100000');
  await ctx.casino.addJackpot(G, 'adm', 5000);
  ctx.rng = stub({ weights: [7, 7, 7] });
  const r = await ctx.casino.slots(G, A, 100);
  assert.equal(r.jackpot, 5000);
  assert.equal(r.payout, 100 * 100 + 5000);
  assert.equal((await ctx.casino.jackpot(G)).pool, 0);
  assert.equal((await ctx.casino.jackpot(G)).last_winner_id, A);
});

test('blackjack : logique (naturels, as, double, croupier)', () => {
  const cfg = { blackjackPayout: 1.5, blackjackDealerHitsSoft17: false };
  assert.equal(bj.value([card(0), card(12)]).total, 21);
  assert.equal(bj.value([card(0), card(0), card(8)]).total, 21);
  const mk = (player, dealer, shoe = []) => { const g = bj.start(stub(), 100, cfg); g.player = player; g.dealer = dealer; g.shoe = shoe; g.done = false; g.outcome = null; return g; };
  let g = mk([card(9), card(9)], [card(9), card(7)]); bj.stand(g, cfg);
  assert.deepEqual([g.outcome, g.payout], ['win', 200]);
  g = mk([card(9), card(9)], [card(9), card(9)]); bj.stand(g, cfg);
  assert.deepEqual([g.outcome, g.payout], ['push', 100]);
  g = mk([card(9), card(5)], [card(9), card(8)], [card(9)]); bj.hit(g, cfg);
  assert.deepEqual([g.outcome, g.payout], ['bust', 0]);
  g = mk([card(4), card(5)], [card(9), card(6)], [card(4), card(9)]); bj.double(g, cfg);
  assert.equal(g.doubled, true); assert.equal(g.payout, 400, 'double gagné : 2 × 2 × mise');
  g = mk([card(9), card(8)], [card(5), card(0)], [card(1)]); bj.stand(g, cfg);
  assert.ok(g.done);
});

test('blackjack : partie complète via le service (push rembourse, une seule partie ouverte)', async () => {
  const ctx = await makeCtx(); await rich(ctx, '10000');
  ctx.rng = stub(); // sabot non mélangé : joueur R♣ Q♣ = 20, croupier J♣ 10♣ = 20
  const v = await ctx.live.blackjackStart(G, A, 1000);
  assert.equal(v.done, false); assert.equal(await wallet(ctx), 9000);
  await assert.rejects(ctx.live.blackjackStart(G, A, 1000), /déjà une partie/);
  await assert.rejects(ctx.live.blackjackAction(v.id, B, 'hit'), /pas la tienne/);
  const end = await ctx.live.blackjackAction(v.id, A, 'stand');
  assert.equal(end.outcome, 'push'); assert.equal(await wallet(ctx), 10000);
  await assert.rejects(ctx.live.blackjackAction(v.id, A, 'stand'), /terminée/);
  assert.equal((await ctx.db.get("SELECT COUNT(*) c FROM casino_sessions WHERE status = 'open'")).c, 0);
  assert.equal((await ctx.casino.history(G, A)).total, 1);
});

test('blackjack : doubler débite la mise supplémentaire et refuse sans fonds', async () => {
  const ctx = await makeCtx(); await rich(ctx, '1500');
  ctx.rng = stub();
  const v = await ctx.live.blackjackStart(G, A, 1000);
  await assert.rejects(ctx.live.blackjackAction(v.id, A, 'double'));
  assert.equal(await wallet(ctx), 500, 'rien n\'a été débité en plus');
  assert.equal(ctx.live.isOpen(v.id), true, 'la partie continue');
  await ctx.live.blackjackAction(v.id, A, 'stand');
  assert.equal(await wallet(ctx), 1500);
});

test('poker : évaluation des mains et gain après tirage', () => {
  const H5 = (...rs) => rs.map(([r, s]) => card(r, s));
  assert.equal(pk.evaluate(H5([0, 0], [12, 0], [11, 0], [10, 0], [9, 0])), 'royal');
  assert.equal(pk.evaluate(H5([4, 0], [5, 0], [6, 0], [7, 0], [8, 0])), 'straightFlush');
  assert.equal(pk.evaluate(H5([3, 0], [3, 1], [3, 2], [3, 3], [8, 0])), 'four');
  assert.equal(pk.evaluate(H5([3, 0], [3, 1], [3, 2], [8, 3], [8, 0])), 'fullHouse');
  assert.equal(pk.evaluate(H5([0, 0], [12, 1], [11, 2], [10, 3], [9, 0])), 'straight');
  assert.equal(pk.evaluate(H5([10, 0], [10, 1], [2, 2], [5, 3], [8, 0])), 'jacks');
  assert.equal(pk.evaluate(H5([9, 0], [9, 1], [2, 2], [5, 3], [8, 0])), null, 'paire de 10 : rien');
  const g = pk.start(stub(), 100);
  g.hand = H5([10, 0], [10, 1], [2, 2], [5, 3], [8, 0]); g.held = [true, true, false, false, false]; g.deck = [card(1, 0), card(4, 1), card(6, 2)];
  pk.draw(g, { pokerPayoutScalePct: 100 });
  assert.equal(g.result, 'jacks'); assert.equal(g.payout, 100);
});

test('poker : partie complète via le service', async () => {
  const ctx = await makeCtx(); await rich(ctx, '10000');
  ctx.rng = stub();
  const v = await ctx.live.pokerStart(G, A, 500);
  assert.equal(await wallet(ctx), 9500);
  await assert.rejects(ctx.live.pokerToggle(v.id, A, 7), /invalide/);
  const t = await ctx.live.pokerToggle(v.id, A, 0);
  assert.equal(t.held[0], true);
  const end = await ctx.live.pokerDraw(v.id, A);
  assert.equal(end.done, true);
  assert.equal(await wallet(ctx), 9500 + end.payout);
  assert.equal((await ctx.casino.history(G, A)).total, 1);
});

test('crash : point de crash, encaissement côté serveur, perte si trop tard', async () => {
  const ctx = await makeCtx(); await rich(ctx, '10000');
  ctx.rng = stub({ floats: [0.5, 0.5, 0.5] }); // point de crash = 0,96 / 0,5 = 1,92
  const s = await ctx.live.crashStart(G, A, 1000);
  assert.equal(await wallet(ctx), 9000);
  const t = await ctx.live.crashTick(s.id, A, ctx.now() + 2000);
  assert.equal(t.done, false); assert.ok(t.multiplier > 1 && t.multiplier < 1.92);
  const out = await ctx.live.crashCashout(s.id, A, ctx.now() + 5000); // ×1,49
  assert.equal(out.crashed, false); assert.equal(out.payout, Math.floor(1000 * games.crashMultiplier(5)));
  assert.equal(await wallet(ctx), 9000 + out.payout);

  const s2 = await ctx.live.crashStart(G, A, 1000);
  const late = await ctx.live.crashCashout(s2.id, A, ctx.now() + 20_000); // ×4,95 > 1,92
  assert.equal(late.crashed, true); assert.equal(late.payout, 0);
  const s3 = await ctx.live.crashStart(G, A, 1000);
  const tick = await ctx.live.crashTick(s3.id, A, ctx.now() + 30_000);
  assert.equal(tick.crashed, true);
  await assert.rejects(ctx.live.crashCashout(s3.id, A), /terminée/);
});

test('parties interrompues par un redémarrage : mises remboursées', async () => {
  const ctx = await makeCtx(); await rich(ctx, '10000');
  await ctx.live.crashStart(G, A, 1000);
  await ctx.live.pokerStart(G, B, 700);
  assert.equal(await ctx.casino.recoverSessions(), 2);
  assert.equal(await wallet(ctx, A), 10000); assert.equal(await wallet(ctx, B), 10000);
  assert.equal(await ctx.casino.recoverSessions(), 0);
});

test('loterie : achat, plafond de tickets, tirage, frais de la maison, report sans ticket', async () => {
  const ctx = await makeCtx(); await rich(ctx, '100000');
  const info = await ctx.casino.lotteryInfo(G, A);
  assert.equal(info.mine, 0);
  assert.equal(await ctx.casino.lotteryDraw(G), null, 'avant l\'échéance : rien');
  await ctx.casino.lotteryBuy(G, A, 30); await ctx.casino.lotteryBuy(G, B, 10);
  await assert.rejects(ctx.casino.lotteryBuy(G, A, 21), /Maximum/);
  assert.equal(await ctx.casino.lotteryDraw(G), null);
  ctx.advance(25 * H);
  ctx.rng = stub({ weights: [1] }); // 2e participant (B)
  const bankB = (await ctx.accounts.getAccount(G, B)).bank;
  const d = await ctx.casino.lotteryDraw(G);
  assert.equal(d.winnerId, B); assert.equal(d.pool, 4000); assert.equal(d.prize, 3600);
  assert.equal((await ctx.accounts.getAccount(G, B)).bank, bankB + 3600);
  assert.equal((await ctx.casino.lotteryInfo(G, A)).tickets, 0, 'nouveau tirage ouvert');
  ctx.advance(25 * H);
  assert.equal(await ctx.casino.lotteryDraw(G), null, 'sans ticket : repoussé');
  assert.equal(await ctx.casino.lotteryDraw(G), null);
});

test('planificateur : le tirage de la loterie est déclenché automatiquement', async () => {
  const ctx = await makeCtx(); await rich(ctx, '100000');
  await ctx.casino.lotteryBuy(G, A, 5);
  ctx.advance(25 * H);
  const d = await ctx.casino.lotteryDraw(G);
  assert.equal(d.type, 'lottery'); assert.equal(d.winnerId, A);
});

test('statistiques et classement', async () => {
  const ctx = await makeCtx(); await rich(ctx, '100000');
  ctx.rng = stub({ floats: [0.1, 0.9] });
  await ctx.casino.coinflip(G, A, 1000, 'pile'); await ctx.casino.coinflip(G, B, 1000, 'pile');
  const s = await ctx.casino.stats(G);
  assert.equal(s.games, 2); assert.equal(s.wagered, 2000); assert.equal(s.paid, 2000); assert.equal(s.profit, 0);
  const top = await ctx.casino.leaderboard(G);
  assert.equal(top.rows[0].user_id, A); assert.equal(top.rows[0].net, 1000);
});

test('équilibrage : espérance de gain (RTP) sous 100 % pour chaque jeu', async () => {
  const cfg = (await (await makeCtx()).settings.get(G)).casino;
  const N = 60000;
  const sim = (fn) => { let paid = 0; for (let i = 0; i < N; i += 1) paid += fn().multiplier; return paid / N; };
  const coin = sim(() => games.coinflip(cfg, 'pile', real));
  assert.ok(coin > 0.93 && coin < 0.99, `pile ou face ${coin}`);
  assert.ok(sim(() => games.roulette(cfg, 'red', null, real)) < 1.0);
  assert.ok(sim(() => games.dice(cfg, 'low', real)) < 1.0);
  assert.ok(games.slotsRtp(100) > 0.85 && games.slotsRtp(100) < 1);
  for (const t of Object.keys(games.CHESTS)) assert.ok(games.chestRtp(t) < 1 && games.chestRtp(t) > 0.85, `coffre ${t}`);
  const crash = sim(() => ({ multiplier: games.crashPoint(cfg, real) >= 2 ? 2 : 0 }));
  assert.ok(crash > 0.9 && crash < 1.0, `crash ${crash}`);
  assert.ok(sim(() => ({ multiplier: games.slots(cfg, real).multiplier })) < 1.1, 'slots simulé proche de la théorie');
});

// ── Commandes ───────────────────────────────────────────────────────────────
async function run(ctx, name, opts) {
  const i = makeInteraction(ctx, opts); i.client.commands = commands;
  await commands.get(name).execute(i, ctx);
  return i;
}

test('/casino : parcours des commandes', async () => {
  const ctx = await makeCtx(); await rich(ctx, '50000');
  for (const [sub, options] of [
    ['coinflip', { bet: '100', side: 'pile' }], ['dice', { bet: '100', choice: 'high' }], ['roulette', { bet: '100', type: 'number', number: 7 }],
    ['slots', { bet: '100' }], ['horses', { bet: '100', horse: 2 }], ['chest', { tier: 'gold' }],
  ]) {
    const i = await run(ctx, 'casino', { user: A, sub, options });
    assert.match(i.text(), /Mise/, sub);
  }
  assert.equal((await ctx.casino.history(G, A)).total, 6);
  for (const sub of ['jackpot', 'stats', 'history', 'top', 'lottery-info']) {
    const i = await run(ctx, 'casino', { user: A, sub });
    assert.ok(i.last().embeds.length, sub);
  }
  const buy = await run(ctx, 'casino', { user: A, sub: 'lottery-buy', options: { tickets: 3 } });
  assert.match(buy.text(), /ticket/);
  const bad = commands.get('casino').execute(makeInteraction(ctx, { user: A, sub: 'coinflip', options: { bet: '1', side: 'pile' } }), ctx);
  await assert.rejects(bad, /minimale/);
});

test('/casino : blackjack, poker et crash affichent leurs boutons', async () => {
  const ctx = await makeCtx(); await rich(ctx, '50000');
  ctx.rng = stub();
  const b = await run(ctx, 'casino', { user: A, sub: 'blackjack', options: { bet: '200' } });
  assert.ok(b.last().components.length, 'boutons Tirer / Rester / Doubler');
  await ctx.casino.recoverSessions();
  const p = await run(ctx, 'casino', { user: A, sub: 'poker', options: { bet: '200' } });
  assert.equal(p.last().components.length, 2);
  await ctx.casino.recoverSessions();
  const c = await run(ctx, 'casino', { user: A, sub: 'crash', options: { bet: '200' } });
  assert.ok(c.last().components.length);
  await ctx.casino.recoverSessions();
});

test('/admin-casino : jackpot et tirage forcé (administrateurs uniquement)', async () => {
  const ctx = await makeCtx(); await rich(ctx, '50000');
  await assert.rejects(run(ctx, 'admin-casino', { user: A, sub: 'jackpot-add', options: { amount: '1000' } }), /administrateurs/);
  await run(ctx, 'admin-casino', { user: A, admin: true, sub: 'jackpot-add', options: { amount: '1k' } });
  assert.equal((await ctx.casino.jackpot(G)).pool, 1000);
  const none = await run(ctx, 'admin-casino', { user: A, admin: true, sub: 'lottery-draw' });
  assert.match(none.text(), /Aucun tirage/);
  await ctx.casino.lotteryBuy(G, A, 2);
  const d = await run(ctx, 'admin-casino', { user: A, admin: true, sub: 'lottery-draw' });
  assert.match(d.text(), /Tirage effectué/);
});
