'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeCtx, G, A, B, C, DAY } = require('./helpers/ctx');

const rich = (ctx, n = '10000000') => ctx.settings.set(G, 'economy.startingWallet', n);
const mkStock = (ctx, extra = {}) => ctx.market.createStock(G, 'adm', { symbol: 'TST', name: 'Test Corp', shares: 10000, capital: 1_000_000, volatility: 2, dividendYield: 1, ...extra });

test('marché : actifs par défaut (6 actions, 4 cryptos) créés une seule fois', async () => {
  const ctx = await makeCtx();
  assert.equal((await ctx.market.list(G, 'stock')).length, 6);
  assert.equal((await ctx.market.list(G, 'crypto')).length, 4);
  await ctx.market.ensureSeed(G);
  assert.equal((await ctx.market.list(G, 'crypto')).length, 4);
  const btc = await ctx.market.get(G, 'btc');
  assert.equal(btc.decimals, 6);
  assert.equal(btc.float_units, btc.total_units);
});

test('achat / vente : frais, impact de prix, flottant, P&L, pas d\'arbitrage aller-retour', async () => {
  const ctx = await makeCtx(); await rich(ctx);
  const a0 = await ctx.market.get(G, 'NVT');
  const b = await ctx.market.buy(G, A, 'nvt', 100);
  assert.equal(b.fee, Math.ceil(b.value * 0.01));
  assert.equal((await ctx.accounts.getAccount(G, A)).wallet, 10_000_000 - b.total);
  const a1 = await ctx.market.get(G, 'NVT');
  assert.equal(a1.float_units, a0.float_units - 100);
  assert.ok(a1.price >= a0.price);
  const s = await ctx.market.sell(G, A, 'NVT', 100);
  assert.ok(s.net < b.total && s.pnl < 0, 'un aller-retour immédiat coûte de l\'argent');
  assert.equal((await ctx.market.get(G, 'NVT')).float_units, a0.float_units);
  await assert.rejects(ctx.market.sell(G, A, 'NVT', 1), /pas assez/);
  await assert.rejects(ctx.market.buy(G, A, 'NVT', 99999999), /disponibles/);
});

test('achat : fonds insuffisants annule tout', async () => {
  const ctx = await makeCtx();
  await assert.rejects(ctx.market.buy(G, A, 'LUX', 1000), /pas assez/);
  assert.equal((await ctx.market.get(G, 'LUX')).float_units, 40000);
  assert.equal((await ctx.db.all('SELECT * FROM holdings')).length, 0);
});

test('crypto : décimales, quantité saisie, achat par budget', async () => {
  const ctx = await makeCtx(); await rich(ctx);
  const btc = await ctx.market.get(G, 'BTC');
  assert.equal(ctx.market.parseUnits('0,5', btc), 500000);
  assert.equal(ctx.market.parseUnits('0.000001', btc), 1);
  assert.throws(() => ctx.market.parseUnits('0.0000001', btc), /décimales/);
  assert.throws(() => ctx.market.parseUnits('1.5', { decimals: 0 }), /entier/);
  const r = await ctx.market.buyWithBudget(G, A, 'BTC', 5000);
  assert.ok(r.total <= 5000 && r.total > 4500);
  const p = await ctx.market.portfolio(G, A);
  assert.equal(p.positions[0].asset.symbol, 'BTC');
  assert.ok(p.value > 0);
});

test('bloqué si endetté', async () => {
  const ctx = await makeCtx();
  await ctx.settings.set(G, 'market.blockWhileIndebted', 'oui');
  await ctx.loans.take(G, A, 500);
  await assert.rejects(ctx.market.buy(G, A, 'AGR', 1), /prêt/);
});

test('ordres limites : réservation, remboursement, exécution, annulation', async () => {
  const ctx = await makeCtx(); await rich(ctx);
  const a = await ctx.market.get(G, 'AGR');
  await assert.rejects(ctx.market.placeOrder(G, A, 'AGR', 'buy', 10, a.price * 1.1), /inférieur/);
  const w0 = (await ctx.accounts.getAccount(G, A)).wallet;
  const o = await ctx.market.placeOrder(G, A, 'AGR', 'buy', 10, a.price * 0.97);
  assert.equal((await ctx.accounts.getAccount(G, A)).wallet, w0 - o.reserved);
  await ctx.market.cancelOrder(G, A, o.id);
  assert.equal((await ctx.accounts.getAccount(G, A)).wallet, w0);
  await assert.rejects(ctx.market.cancelOrder(G, B, o.id), /introuvable/);

  const o2 = await ctx.market.placeOrder(G, A, 'AGR', 'buy', 10, a.price * 0.99);
  await ctx.db.run('UPDATE assets SET price = ?, volatility_pct = 0 WHERE id = ?', [a.price * 0.98, a.id]);
  const events = await ctx.market.tick(G);
  const filled = events.find((e) => e.type === 'order_filled');
  assert.ok(filled && filled.userId === A && filled.side === 'buy');
  assert.equal((await ctx.db.get('SELECT status FROM orders WHERE id = ?', [o2.id])).status, 'filled');
  assert.ok((await ctx.accounts.getAccount(G, A)).wallet > w0 - o2.reserved, 'l\'écart de réservation est remboursé');
  assert.equal((await ctx.market.portfolio(G, A)).positions[0].units, 10);

  const cur = await ctx.market.get(G, 'AGR');
  const so = await ctx.market.placeOrder(G, A, 'AGR', 'sell', 10, cur.price * 1.2);
  assert.equal((await ctx.market.portfolio(G, A)).positions.length, 0);
  await ctx.db.run('UPDATE assets SET price = ?, anchor = ? WHERE id = ?', [cur.price * 1.25, cur.price * 1.25, cur.id]);
  assert.ok((await ctx.market.tick(G)).some((e) => e.type === 'order_filled' && e.side === 'sell'));
  assert.equal((await ctx.db.get('SELECT status FROM orders WHERE id = ?', [so.id])).status, 'filled');
});

test('ordres : expiration rembourse, limite par membre', async () => {
  const ctx = await makeCtx(); await rich(ctx);
  await ctx.settings.set(G, 'market.maxOpenOrders', '2');
  const a = await ctx.market.get(G, 'ENX');
  const w0 = (await ctx.accounts.getAccount(G, A)).wallet;
  await ctx.market.placeOrder(G, A, 'ENX', 'buy', 5, a.price * 0.9);
  await ctx.market.placeOrder(G, A, 'ENX', 'buy', 5, a.price * 0.8);
  await assert.rejects(ctx.market.placeOrder(G, A, 'ENX', 'buy', 5, a.price * 0.7), /déjà 2 ordres/);
  ctx.advance(8 * DAY);
  const ev = await ctx.market.tick(G);
  assert.equal(ev.filter((e) => e.type === 'order_expired').length, 2);
  assert.equal((await ctx.accounts.getAccount(G, A)).wallet, w0);
});

test('simulation : cours bornés, historique, ouverture du jour, graphique', async () => {
  const ctx = await makeCtx();
  const before = await ctx.market.get(G, 'MEME');
  for (let i = 0; i < 300; i += 1) { ctx.advance(5 * 60_000); await ctx.market.tick(G); }
  const after = await ctx.market.get(G, 'MEME');
  assert.ok(after.price > 0 && Number.isFinite(after.price));
  assert.notEqual(after.price, before.price);
  assert.ok(after.day_open_at > before.day_open_at, 'ouverture journalière renouvelée');
  assert.ok((await ctx.market.chartPoints(G, 'MEME', DAY)).points.length > 250);
  const st = await ctx.market.stats(G, 'MEME');
  assert.ok(st.high24 >= st.low24);
});

test('événements de marché : krach et bull run déplacent les cours', async () => {
  const ctx = await makeCtx();
  await ctx.market.ensureSeed(G);
  await ctx.db.run('UPDATE assets SET volatility_pct = 0 WHERE guild_id = ?', [G]);
  const p0 = (await ctx.market.get(G, 'BTC')).price;
  await ctx.market.startEvent(G, 'adm', { name: 'Krach', kind: 'crash', scope: 'crypto', totalPct: -40, durationH: 1 });
  for (let i = 0; i < 12; i += 1) { ctx.advance(5 * 60_000); await ctx.market.tick(G); }
  const ratio = (await ctx.market.get(G, 'BTC')).price / p0;
  assert.ok(ratio < 0.65 && ratio > 0.55, `chute attendue ≈ −40 % (obtenu ${(ratio - 1) * 100})`);
  assert.equal((await ctx.market.get(G, 'NVT')).price, 120, 'les actions ne sont pas touchées');
  assert.equal((await ctx.market.activeEvents(G)).length, 0);
  await ctx.market.startEvent(G, 'adm', { kind: 'bull', scope: 'asset', symbol: 'ETH', totalPct: 50, durationH: 2 });
  assert.equal((await ctx.market.activeEvents(G)).length, 1);
});

test('dividendes : versés en banque au prorata, limités à la trésorerie', async () => {
  const ctx = await makeCtx(); await rich(ctx);
  await ctx.market.ensureSeed(G);
  await ctx.db.run('UPDATE assets SET volatility_pct = 0, dividend_yield_pct = 2 WHERE symbol = ?', ['AGR']);
  await ctx.market.buy(G, A, 'AGR', 300); await ctx.market.buy(G, B, 'AGR', 100);
  const bankA = (await ctx.accounts.getAccount(G, A)).bank;
  ctx.advance(DAY + 1);
  const ev = await ctx.market.tick(G);
  const d = ev.find((e) => e.type === 'dividend' && e.symbol === 'AGR');
  assert.ok(d && d.total > 0);
  const gainA = (await ctx.accounts.getAccount(G, A)).bank - bankA;
  const gainB = (await ctx.accounts.getAccount(G, B)).bank;
  assert.ok(Math.abs(gainA / gainB - 3) < 0.1, 'A détient 3× plus que B');
  await ctx.db.run('UPDATE assets SET treasury = 0, profit_margin_pct = 0 WHERE symbol = ?', ['AGR']);
  ctx.advance(DAY + 1);
  assert.ok(!(await ctx.market.tick(G)).some((e) => e.type === 'dividend' && e.symbol === 'AGR'));
});

test('administration : création, IPO, prix, suspension, faillite, retrait de cote', async () => {
  const ctx = await makeCtx(); await rich(ctx);
  const s = await mkStock(ctx);
  assert.deepEqual([s.status, s.price], ['private', 100]);
  await assert.rejects(ctx.market.buy(G, A, 'TST', 1), /pas encore coté/);
  await assert.rejects(mkStock(ctx), /existe déjà/);
  await assert.rejects(ctx.market.createStock(G, 'adm', { symbol: '12', name: 'X', shares: 1000, capital: 5000 }), /symbole/);
  assert.equal((await ctx.market.ipo(G, 'adm', 'TST', { floatPct: 25 })).floatUnits, 2500);
  await assert.rejects(ctx.market.ipo(G, 'adm', 'TST'), /déjà coté/);
  await ctx.market.buy(G, A, 'TST', 50);
  await ctx.market.setStatus(G, 'adm', 'TST', 'halted');
  await assert.rejects(ctx.market.buy(G, A, 'TST', 1), /suspendue/);
  await ctx.market.setStatus(G, 'adm', 'TST', 'listed');
  assert.equal((await ctx.market.adminSetPrice(G, 'adm', 'TST', 150)).to, 150);
  const e = await ctx.market.edit(G, 'adm', 'TST', { volatility: 5, dividendYield: 0.5, name: 'Test Group' });
  assert.deepEqual([e.volatility_pct, e.name], [5, 'Test Group']);
  const w = (await ctx.accounts.getAccount(G, A)).wallet;
  assert.equal((await ctx.market.bankrupt(G, 'adm', 'TST')).holders, 1);
  assert.equal((await ctx.market.portfolio(G, A)).positions.length, 0);
  assert.equal((await ctx.accounts.getAccount(G, A)).wallet, w);
  await assert.rejects(ctx.market.buy(G, A, 'TST', 1), /faillite/);
  await ctx.market.createCrypto(G, 'adm', { symbol: 'ZZZ', name: 'Zed Coin', price: 2, supply: 1000000, volatility: 9 });
  await ctx.market.buy(G, B, 'ZZZ', 5_000_000);
  assert.ok((await ctx.market.delist(G, 'adm', 'ZZZ')).paid > 0);
  assert.equal(await ctx.market.get(G, 'ZZZ', { required: false }), null);
});

test('faillite automatique quand le cours s\'effondre', async () => {
  const ctx = await makeCtx(); await rich(ctx);
  await ctx.market.buy(G, A, 'MEME', 1_000_000_000);
  await ctx.db.run('UPDATE assets SET price = price / 5000, volatility_pct = 0 WHERE symbol = ?', ['MEME']);
  assert.ok((await ctx.market.tick(G)).some((e) => e.type === 'market_bankrupt' && e.symbol === 'MEME'));
  assert.equal((await ctx.market.get(G, 'MEME')).status, 'bankrupt');
});

test('classement des investisseurs et historique', async () => {
  const ctx = await makeCtx(); await rich(ctx);
  await ctx.market.buy(G, A, 'BNK', 100); await ctx.market.buy(G, B, 'BNK', 100);
  await ctx.db.run('UPDATE assets SET price = price * 1.5 WHERE symbol = ?', ['BNK']);
  await ctx.market.buy(G, C, 'BNK', 10);
  const top = await ctx.market.traders(G, 'stock');
  assert.equal(top.rows.length, 3);
  assert.ok(top.rows[0].total >= top.rows[1].total);
  assert.equal((await ctx.market.trades(G, A)).total, 1);
});

test('liquidation : saisie du prêt sur les positions ; faillite efface positions et ordres', async () => {
  const ctx = await makeCtx();
  await ctx.settings.set(G, 'economy.startingWallet', '20000');
  await ctx.market.buy(G, A, 'LUX', 40);
  const w = (await ctx.accounts.getAccount(G, A)).wallet;
  await ctx.accounts.adjust(G, A, { wallet: -w + 100 }, { type: 'purchase' });
  await ctx.db.run('INSERT INTO loans(guild_id,user_id,principal,balance,interest_pct,due_at,created_at) VALUES(?,?,?,?,?,?,?)', [G, A, 5000, 5000, 1, 1, 1]);
  const [s] = await ctx.loans.processOverdue(G);
  assert.equal(s.remaining, 0);
  assert.equal(s.holdings[0].symbol, 'LUX');
  const left = (await ctx.market.portfolio(G, A)).positions[0].units;
  assert.ok(left > 0 && left < 40, 'seule la part nécessaire est saisie');

  const ctx2 = await makeCtx();
  await ctx2.settings.set(G, 'economy.startingWallet', '3000');
  await ctx2.market.buy(G, B, 'AGR', 5);
  await ctx2.db.run('INSERT INTO loans(guild_id,user_id,principal,balance,interest_pct,due_at,created_at) VALUES(?,?,?,?,?,?,?)', [G, B, 90000, 90000, 1, 9e15, 1]);
  assert.equal((await ctx2.bankruptcy.status(G, B)).canDeclare, true);
  assert.equal((await ctx2.bankruptcy.declare(G, B)).clearedDebt, 90000);
  assert.equal((await ctx2.market.portfolio(G, B)).positions.length, 0);
});
