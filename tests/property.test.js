'use strict';
require('./helpers/discordStub');
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeCtx, G, A, B, DAY } = require('./helpers/ctx');
const { makeInteraction } = require('./helpers/fakeInteraction');
const { loadCommands } = require('../src/systems/commandLoader');

const commands = loadCommands();
const wallet = async (ctx, u = A) => (await ctx.accounts.getAccount(G, u)).wallet;
const rich = (ctx, n = '10000000') => ctx.settings.set(G, 'economy.startingWallet', n);
const byName = async (ctx, name) => ctx.property.get(G, name);
const zeroNoise = (ctx) => { ctx.random = { gaussian: () => 0 }; };

test('catalogue : 14 biens créés une seule fois, regroupés par type', async () => {
  const ctx = await makeCtx();
  const all = await ctx.property.list(G);
  assert.equal(all.length, 14);
  await ctx.property.ensureSeed(G);
  assert.equal((await ctx.property.list(G)).length, 14);
  assert.equal((await ctx.property.list(G, 'car')).length, 5);
  assert.equal((await ctx.property.list(G, 'shop')).length, 3);
});

test('achat : prix + taxe, trésorerie, stock limité, plafonds, endettement', async () => {
  const ctx = await makeCtx(); await rich(ctx);
  const studio = await byName(ctx, 'Studio');
  const r = await ctx.property.buy(G, A, studio.id);
  assert.equal(r.tax, Math.ceil(20000 * 0.03));
  assert.equal(await wallet(ctx), 10_000_000 - 20000 - r.tax);

  const manoir = await byName(ctx, 'Manoir'); // 2 exemplaires
  await ctx.property.buy(G, A, manoir.id); await ctx.property.buy(G, B, manoir.id);
  await assert.rejects(ctx.property.buy(G, 'userC', manoir.id), /plus disponible/);
  assert.equal((await ctx.property.get(G, manoir.id)).available, 0);

  await ctx.settings.set(G, 'property.maxProperties', '2');
  await assert.rejects(ctx.property.buy(G, A, studio.id), /maximum/);
  await ctx.settings.set(G, 'property.maxCars', '1');
  const citadine = await byName(ctx, 'Citadine');
  await ctx.property.buy(G, A, citadine.id);
  await assert.rejects(ctx.property.buy(G, A, citadine.id), /voiture/);

  await assert.rejects(ctx.property.buy(G, 'userD', 9999), /introuvable/);
  const poor = 'userE';
  await ctx.settings.set(G, 'economy.startingWallet', '100');
  await assert.rejects(ctx.property.buy(G, poor, studio.id));
  assert.equal((await ctx.property.mine(G, poor)).items.length, 0, 'achat atomique : rien n\'est enregistré');
});

test('achat refusé en cas de prêt en cours', async () => {
  const ctx = await makeCtx(); await rich(ctx, '100000');
  await ctx.settings.set(G, 'property.blockWhileIndebted', 'oui');
  await ctx.loans.take(G, A, 2000);
  await assert.rejects(ctx.property.buy(G, A, (await byName(ctx, 'Studio')).id), /prêt/);
});

test('loyers : accumulation journalière, plafond, voitures sans loyer', async () => {
  const ctx = await makeCtx(); await rich(ctx);
  const cfg = (await ctx.settings.get(G)).property;
  const studio = await byName(ctx, 'Studio');
  await ctx.property.buy(G, A, studio.id);
  const perDay = ctx.property.netRentPerDay(studio, cfg);
  assert.equal(Math.round(perDay), 80, '20 000 × (0,5 % − 0,1 %)');
  ctx.advance(2 * DAY);
  const before = await wallet(ctx);
  const c = await ctx.property.collect(G, A);
  assert.equal(c.total, 160);
  assert.equal(await wallet(ctx), before + 160);
  await assert.rejects(ctx.property.collect(G, A), /Aucun loyer/);
  ctx.advance(30 * DAY);
  assert.equal((await ctx.property.collect(G, A)).total, 7 * 80, 'plafonné à 7 jours');

  await ctx.property.buy(G, B, (await byName(ctx, 'Citadine')).id);
  ctx.advance(5 * DAY);
  await assert.rejects(ctx.property.collect(G, B), /Aucun loyer/);
  await assert.rejects(ctx.property.collect(G, 'nobody'), /aucun bien/);
});

test('revente : frais, loyers en attente versés, bilan, propriété vérifiée', async () => {
  const ctx = await makeCtx(); await rich(ctx);
  const t3 = await byName(ctx, 'Appartement T3');
  const { ownedId, total } = await ctx.property.buy(G, A, t3.id);
  ctx.advance(DAY);
  const w0 = await wallet(ctx);
  await assert.rejects(ctx.property.sell(G, B, ownedId), /ne possèdes pas/);
  const r = await ctx.property.sell(G, A, ownedId);
  assert.equal(r.fee, Math.ceil(55000 * 0.05)); assert.equal(r.net, 55000 - r.fee);
  assert.equal(r.rent, Math.floor(55000 * 0.004));
  assert.equal(await wallet(ctx), w0 + r.net + r.rent);
  assert.equal(r.pnl, r.net - 55000);
  assert.ok(total > 55000);
  assert.equal((await ctx.property.get(G, t3.id)).available, Infinity);
  await assert.rejects(ctx.property.sell(G, A, ownedId), /ne possèdes pas/);
});

test('évolution : une fois par jour, tendance, plancher, plafond, historique', async () => {
  const ctx = await makeCtx(); zeroNoise(ctx);
  await ctx.property.ensureSeed(G);
  assert.deepEqual(await ctx.property.tick(G), []);
  let car = await byName(ctx, 'Berline');
  assert.equal(car.price, 25000, 'pas d\'évolution avant 24 h');
  ctx.advance(DAY + 1000);
  await ctx.property.tick(G);
  car = await byName(ctx, 'Berline');
  assert.equal(car.price, Math.round(25000 * Math.exp(-0.0012)));
  await ctx.property.tick(G);
  assert.equal((await byName(ctx, 'Berline')).price, car.price, 'pas de seconde évolution le même jour');
  const house = await byName(ctx, 'Villa moderne');
  assert.ok(house.price > 450000);

  ctx.advance(400 * DAY); await ctx.property.tick(G); // rattrapage borné à 7 jours
  const after = await byName(ctx, 'Berline');
  assert.ok(after.price > car.price * 0.98, 'rattrapage limité');

  await ctx.property.edit(G, 'adm', car.id, { drift: -5 });
  for (let i = 0; i < 60; i += 1) { ctx.advance(7 * DAY); await ctx.property.tick(G); }
  assert.equal((await byName(ctx, 'Berline')).price, Math.round(25000 * 0.25), 'plancher 25 % du prix de base');

  const h = await ctx.property.chartPoints(G, car.id, 1000 * DAY);
  assert.ok(h.points.length >= 3);
});

test('évolution aléatoire réelle : valeurs toujours positives et bornées', async () => {
  const ctx = await makeCtx();
  await ctx.property.ensureSeed(G);
  for (let i = 0; i < 200; i += 1) { ctx.advance(DAY); await ctx.property.tick(G); }
  for (const p of await ctx.property.list(G)) assert.ok(p.price >= p.base_price * p.floor_pct / 100 - 1 && p.price <= p.base_price * 5, p.name);
});

test('patrimoine total : liquidités, bourse, biens, objets, dettes ; classement', async () => {
  const ctx = await makeCtx(); await rich(ctx, '5000000');
  await ctx.market.buy(G, A, 'NVT', 10);
  await ctx.property.buy(G, A, (await byName(ctx, 'Studio')).id);
  await ctx.property.buy(G, A, (await byName(ctx, 'Citadine')).id);
  const n = await ctx.property.netWorth(G, A);
  assert.equal(n.realEstate, 20000); assert.equal(n.cars, 8000); assert.ok(n.stocks > 0);
  assert.equal(n.total, n.wallet + n.bank + n.stocks + n.crypto + n.orders + n.realEstate + n.cars + n.items + n.companies - n.debt);
  await ctx.accounts.ensureAccount(G, B);
  const top = await ctx.property.networthTop(G);
  assert.ok(top.rows[0].total >= top.rows[1].total, 'trié par patrimoine décroissant');
  assert.equal(top.total, 2);
  assert.equal(top.rows.find((r) => r.user_id === A).total, n.total);
});

test('saisie pour dette et faillite : les biens sont pris en compte', async () => {
  const ctx = await makeCtx(); await rich(ctx, '30000');
  await ctx.property.buy(G, A, (await byName(ctx, 'Studio')).id);
  const loan = await ctx.loans.take(G, A, 3000);
  await ctx.accounts.adjust(G, A, { wallet: -(await wallet(ctx)) }, { type: 'test' });
  ctx.advance(60 * DAY);
  const [res] = await ctx.loans.processOverdue(G);
  assert.equal(res.properties.length, 1);
  assert.equal(res.remaining, 0);
  assert.equal((await ctx.property.mine(G, A)).items.length, 0);
  assert.ok(loan.id);
  await ctx.property.buy(G, B, (await byName(ctx, 'Studio')).id);
  assert.equal(await ctx.property.wipeUser(G, B), 1);
});

test('administration : création, modification, retrait de la vente', async () => {
  const ctx = await makeCtx(); await rich(ctx);
  const p = await ctx.property.create(G, 'adm', { kind: 'house', name: 'Chalet', price: 300000, rent: 0.3, upkeep: 0.1, stock: 1 });
  assert.equal(p.price, 300000);
  await assert.rejects(ctx.property.create(G, 'adm', { kind: 'house', name: 'chalet', price: 1 }), /déjà/);
  await assert.rejects(ctx.property.create(G, 'adm', { kind: 'boat', name: 'Yacht', price: 1000 }), /Type/);
  const e = await ctx.property.edit(G, 'adm', p.id, { price: 350000, active: false });
  assert.equal(e.price, 350000);
  await assert.rejects(ctx.property.buy(G, A, p.id), /introuvable/);
  assert.ok(!(await ctx.property.list(G)).some((x) => x.name === 'Chalet'));
  await assert.rejects(ctx.property.edit(G, 'adm', p.id, {}), /Rien/);
});

async function run(ctx, name, opts) {
  const i = makeInteraction(ctx, opts); i.client.commands = commands;
  await commands.get(name).execute(i, ctx);
  return i;
}

test('/property : parcours complet des commandes', async () => {
  const ctx = await makeCtx(); await rich(ctx, '500000');
  zeroNoise(ctx);
  const cat = await run(ctx, 'property', { user: A, sub: 'catalog' });
  assert.match(cat.text(), /Studio/);
  assert.match((await run(ctx, 'property', { user: A, sub: 'catalog', options: { kind: 'car' } })).text(), /Citadine/);
  const studio = await byName(ctx, 'Studio');
  assert.match((await run(ctx, 'property', { user: A, sub: 'info', options: { property: studio.id } })).text(), /Loyer net/);
  assert.match((await run(ctx, 'property', { user: A, sub: 'buy', options: { property: studio.id } })).text(), /acheté/);
  const mine = await run(ctx, 'property', { user: A, sub: 'mine' });
  assert.match(mine.text(), /Studio/);
  ctx.advance(DAY * 2); await ctx.property.tick(G);
  assert.match((await run(ctx, 'property', { user: A, sub: 'collect' })).text(), /collectés/);
  const chart = await run(ctx, 'property', { user: A, sub: 'chart', options: { property: studio.id, period: '7d' } });
  assert.ok(chart.last().files?.length, 'graphique PNG joint');
  assert.match((await run(ctx, 'property', { user: A, sub: 'networth' })).text(), /Patrimoine/);
  assert.ok((await run(ctx, 'property', { user: A, sub: 'top' })).last().embeds.length);
  const owned = (await ctx.property.mine(G, A)).items[0].ownedId;
  assert.match((await run(ctx, 'property', { user: A, sub: 'sell', options: { owned } })).text(), /revendu/);
  await assert.rejects(run(ctx, 'property', { user: A, sub: 'sell', options: { owned } }), /ne possèdes pas/);
});

test('/property : autocomplétion et module désactivable', async () => {
  const ctx = await makeCtx(); await rich(ctx);
  const cmd = commands.get('property');
  const a = makeInteraction(ctx, { user: A, sub: 'buy', options: { focused: 'vill' } });
  assert.deepEqual((await cmd.autocomplete(a, ctx)).map((x) => x.name.includes('Villa')), [true]);
  await ctx.property.buy(G, A, (await byName(ctx, 'Studio')).id);
  const s = makeInteraction(ctx, { user: A, sub: 'sell', options: {} });
  assert.equal((await cmd.autocomplete(s, ctx)).length, 1);
  assert.equal(cmd.module, 'property');
  await ctx.settings.set(G, 'modules.property', 'false');
  assert.equal(await ctx.settings.isModuleEnabled(G, 'property'), false);
});

test('/admin-property : réservé aux administrateurs', async () => {
  const ctx = await makeCtx();
  await assert.rejects(run(ctx, 'admin-property', { user: A, sub: 'stats' }), /administrateurs/);
  const c = await run(ctx, 'admin-property', { user: A, admin: true, sub: 'create', options: { kind: 'car', name: 'Moto', price: 5000 } });
  assert.match(c.text(), /Moto/);
  const id = (await byName(ctx, 'Moto')).id;
  assert.match((await run(ctx, 'admin-property', { user: A, admin: true, sub: 'edit', options: { property: id, price: 6000 } })).text(), /modifié/);
  assert.match((await run(ctx, 'admin-property', { user: A, admin: true, sub: 'stats' })).text(), /bien/);
});
