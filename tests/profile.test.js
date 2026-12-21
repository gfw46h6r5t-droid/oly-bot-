'use strict';
require('./helpers/discordStub');
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeCtx, G, A, B } = require('./helpers/ctx');
const { makeInteraction } = require('./helpers/fakeInteraction');
const { loadCommands } = require('../src/systems/commandLoader');
const { build } = require('../src/profile/views');
const router = require('../src/profile/router');
const interactionCreate = require('../src/events/interactionCreate');
const { txLabel } = require('../src/economy/txLabels');

const commands = loadCommands();
const DAY = 86_400_000;
const guild = { id: G, name: 'Serveur', members: { cache: new Map([[A, { id: A, displayName: 'Alice', user: { id: A, username: 'alice' } }]]) }, client: { users: { fetch: async () => null } } };
const txt = (p) => JSON.stringify(p.embeds.map((e) => e.toJSON()));

test('évolution de l\'argent : solde de fin de journée, jours sans mouvement reportés', async () => {
  const ctx = await makeCtx();
  const now = ctx.now();
  ctx.clock.t = now - 40 * DAY;
  await ctx.accounts.getAccount(G, A); // 1000 de départ, avant la fenêtre
  ctx.clock.t = now - 5 * DAY;
  await ctx.accounts.adjust(G, A, { wallet: 500 }, { type: 'work' });
  await ctx.accounts.adjust(G, A, { wallet: 250 }, { type: 'work' });
  ctx.clock.t = now - 2 * DAY;
  await ctx.accounts.deposit(G, A, 1000);
  await ctx.accounts.adjust(G, A, { bank: -750 }, { type: 'admin_take' });
  ctx.clock.t = now;
  const s = await ctx.profile.moneySeries(G, A, 30);
  assert.equal(s.length, 30);
  assert.equal(s[0].value, 1000);
  assert.equal(s.at(-6).value, 1750);
  assert.equal(s.at(-4).value, 1750);
  assert.equal(s.at(-3).value, 1000);
  assert.equal(s.at(-1).value, 1000);
  assert.deepEqual((await ctx.profile.moneySeries(G, B, 7)).map((d) => d.value), [0, 0, 0, 0, 0, 0, 0], 'aucune transaction');
});

test('vue générale : fortune détaillée, niveau, classement, flux sur 30 jours', async () => {
  const ctx = await makeCtx();
  await ctx.accounts.adjust(G, A, { wallet: 4000 }, { type: 'work' });
  await ctx.accounts.deposit(G, A, 2000);
  await ctx.accounts.adjust(G, B, { wallet: 100 }, { type: 'work' });
  await ctx.levels.addXp(G, A, 300);
  await ctx.loans.take(G, A, 1000);
  const o = await ctx.profile.overview(G, A);
  assert.equal(o.nw.wallet, 4000);
  assert.equal(o.nw.bank, 2000);
  assert.equal(o.nw.debt > 0, true);
  assert.equal(o.nwRank.rank, 1);
  assert.equal(o.level.level, 2);
  assert.ok(o.flows.income >= 4000);
  const p = await build(ctx, guild, { view: 'main', userId: A });
  assert.equal(p.files.length, 0);
  const t = txt(p);
  assert.match(t, /Fortune totale/);
  assert.match(t, /Argent liquide/);
  assert.match(t, /Dette/);
  assert.match(t, /Niveau 2/);
});

test('portefeuille, patrimoine et historique', async () => {
  const ctx = await makeCtx();
  await ctx.accounts.adjust(G, A, { wallet: 500000 }, { type: 'work' });
  await ctx.market.ensureSeed(G);
  const stock = await ctx.db.get("SELECT symbol FROM assets WHERE guild_id = ? AND type = 'stock' AND status = 'listed' LIMIT 1", [G]);
  await ctx.market.buy(G, A, stock.symbol, 3);
  await ctx.property.ensureSeed(G);
  const prop = await ctx.db.get("SELECT id, name FROM properties WHERE guild_id = ? AND kind = 'apartment' ORDER BY price LIMIT 1", [G]);
  await ctx.property.buy(G, A, prop.id);
  const pf = txt(await build(ctx, guild, { view: 'portfolio', userId: A }));
  assert.match(pf, new RegExp(stock.symbol));
  assert.match(pf, /Aucune crypto/);
  const as = txt(await build(ctx, guild, { view: 'assets', userId: A }));
  assert.match(as, new RegExp(prop.name));
  assert.match(as, /Aucune entreprise/);
  const h = txt(await build(ctx, guild, { view: 'history', userId: A }));
  assert.match(h, /Achat immobilier/);
  assert.match(h, /Achat d'actifs/);
  assert.equal(txLabel('inconnu'), '• inconnu');
});

test('/profile et navigation par le menu', async () => {
  const ctx = await makeCtx();
  router._limiter.hits.clear();
  const i = makeInteraction(ctx, { user: A, options: { section: 'history' } });
  await commands.get('profile').execute(i, ctx);
  assert.match(i.text(), /Historique financier/);
  await assert.rejects(commands.get('profile').execute(makeInteraction(ctx, { user: A, options: { user: { id: 'b', bot: true, username: 'bot' } } }), ctx), /bots/);
  const comp = (customId, values = []) => {
    const out = { edits: [], replies: [] };
    const c = {
      customId, values, guildId: G, guild, user: { id: B }, out, inGuild: () => true,
      isButton: () => !values.length, isStringSelectMenu: () => values.length > 0, isAutocomplete: () => false, isChatInputCommand: () => false,
      async deferUpdate() {}, async editReply(x) { out.edits.push(x); }, async reply(x) { out.replies.push(x); }, async followUp(x) { out.replies.push(x); },
    };
    return c;
  };
  const sel = comp(`prof:main:${A}:s`, ['portfolio']);
  await interactionCreate.execute(sel, { ctx, commands });
  assert.match(txt(sel.out.edits[0]), /Actions et crypto/);
  assert.equal(sel.out.edits[0].components[0].components[0].data.options.find((o) => o.default).value, 'portfolio');
  assert.throws(() => router.parse(comp('prof:hack:userA:r')), /expiré/);
  await ctx.settings.set(G, 'modules.economy', 'non');
  const off = comp(`prof:main:${A}:r`);
  await interactionCreate.execute(off, { ctx, commands });
  assert.match(JSON.stringify(off.out.replies), /désactivé/);
});
