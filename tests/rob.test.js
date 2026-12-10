'use strict';
require('./helpers/discordStub');
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeCtx, G, A, B, C } = require('./helpers/ctx');
const { makeInteraction } = require('./helpers/fakeInteraction');
const { loadCommands } = require('../src/systems/commandLoader');

const commands = loadCommands();
const acc = (ctx, u) => ctx.accounts.getAccount(G, u);
async function setup({ rolls = [] } = {}) {
  const ctx = await makeCtx();
  const queue = [...rolls];
  ctx.robRng = () => (queue.length ? queue.shift() : 0.5);
  ctx.queue = queue;
  await acc(ctx, A); await acc(ctx, B); await acc(ctx, C); // 1000 de départ chacun
  return ctx;
}

test('vol réussi : part du liquide de la victime, protection de la victime, délai du voleur', async () => {
  const ctx = await setup({ rolls: [0.1, 0.5] }); // réussite, puis 10 + 0,5 × 20 = 20 %
  const r = await ctx.rob.rob(G, A, B);
  assert.equal(r.success, true);
  assert.equal(r.amount, 200);
  assert.equal((await acc(ctx, A)).wallet, 1200);
  assert.equal((await acc(ctx, B)).wallet, 800);
  await assert.rejects(ctx.rob.rob(G, A, C), /Tu dois te faire oublier/);
  await assert.rejects(ctx.rob.rob(G, C, B), /vient déjà de se faire voler/);
  ctx.advance(60 * 60_000);
  ctx.queue.push(0.1, 0);
  assert.equal((await ctx.rob.rob(G, C, B)).amount, 80, '10 % de 800');
});

test('vol raté : amende sur le liquide puis la banque, reversée à la victime', async () => {
  const ctx = await setup({ rolls: [0.9] });
  await ctx.accounts.deposit(G, A, 900); // A : 100 liquide, 900 banque
  await ctx.accounts.adjust(G, A, { bank: 3000 }, { type: 'test' }); // fortune 4000 → amende 15 % = 600
  const r = await ctx.rob.rob(G, A, B);
  assert.deepEqual([r.success, r.fine, r.toVictim], [false, 600, true]);
  const a = await acc(ctx, A);
  assert.deepEqual([a.wallet, a.bank], [0, 3400]);
  assert.equal((await acc(ctx, B)).wallet, 1600);
});

test('vol raté : amende minimale, jamais de solde négatif, Trésor si option coupée', async () => {
  const ctx = await setup({ rolls: [0.99] });
  await ctx.settings.set(G, 'economy.robMinFine', '5000');
  const r = await ctx.rob.rob(G, A, B);
  assert.equal(r.fine, 1000, 'plafonnée à ce que le voleur possède');
  assert.equal((await acc(ctx, A)).wallet, 0);
  await ctx.settings.set(G, 'economy.robFineToVictim', 'non');
  await ctx.settings.set(G, 'economy.robMinFine', '100');
  ctx.queue.push(0.99);
  const before = (await acc(ctx, B)).wallet;
  const r2 = await ctx.rob.rob(G, C, B);
  assert.equal(r2.fine, 150);
  assert.equal((await acc(ctx, B)).wallet, before, 'victime non créditée');
  assert.equal((await ctx.db.get('SELECT treasury FROM guild_state WHERE guild_id = ?', [G])).treasury >= 150, true);
});

test('règles : soi-même, cible trop pauvre, voleur trop pauvre, faillite, plafond, désactivation', async () => {
  const ctx = await setup();
  await assert.rejects(ctx.rob.rob(G, A, A), /toi-même/);
  await ctx.accounts.deposit(G, B, 700); // 300 en liquide
  await assert.rejects(ctx.rob.rob(G, A, B), /banque est protégé/);
  await ctx.accounts.adjust(G, C, { wallet: -800 }, { type: 'test' });
  await assert.rejects(ctx.rob.rob(G, C, A), /au moins 500/);
  await ctx.db.run('UPDATE users SET bankrupt_until = ? WHERE guild_id = ? AND user_id = ?', [ctx.now() + 1e6, G, C]);
  await assert.rejects(ctx.rob.rob(G, C, A), /faillite/);
  await ctx.settings.set(G, 'economy.robMaxAmount', '50');
  ctx.queue.push(0, 1);
  assert.equal((await ctx.rob.rob(G, A, 'userD')) === null, false, 'cible sans compte : 1000 de départ');
  await ctx.settings.set(G, 'economy.robEnabled', 'non');
  await assert.rejects(ctx.rob.rob(G, B, A), /désactivé/);
});

test('plafond du montant volé', async () => {
  const ctx = await setup({ rolls: [0, 1] });
  await ctx.settings.set(G, 'economy.robMaxAmount', '50');
  assert.equal((await ctx.rob.rob(G, A, B)).amount, 50);
});

test('/rob : message de réussite et d\'échec, mention de la victime, bots refusés', async () => {
  const ctx = await setup({ rolls: [0.1, 0.5] });
  const i = makeInteraction(ctx, { user: A, options: { user: B } });
  await commands.get('rob').execute(i, ctx);
  assert.match(i.text(), /Vol réussi/);
  assert.match(i.text(), /200/);
  assert.equal(i.last().content, `<@${B}>`);
  ctx.queue.push(0.9);
  const j = makeInteraction(ctx, { user: C, options: { user: A } });
  await commands.get('rob').execute(j, ctx);
  assert.match(j.text(), /Pris sur le fait/);
  assert.match(j.text(), /amende/);
  const k = makeInteraction(ctx, { user: B, options: { user: { id: 'bot1', bot: true, username: 'bot' } } });
  await assert.rejects(commands.get('rob').execute(k, ctx), /bots/);
});
