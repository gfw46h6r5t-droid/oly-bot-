'use strict';
require('./helpers/discordStub');
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadCommands } = require('../src/systems/commandLoader');
const { makeCtx, G, A, B, DAY } = require('./helpers/ctx');
const { makeInteraction } = require('./helpers/fakeInteraction');

const commands = loadCommands();

/** Exécute une commande comme le ferait interactionCreate. */
async function run(ctx, name, opts) {
  const cmd = commands.get(name);
  const i = makeInteraction(ctx, opts);
  i.client.commands = commands;
  await cmd.execute(i, ctx);
  return i;
}

test('définitions slash : contraintes de l\'API Discord', () => {
  const NAME = /^[-_\p{L}\p{N}]{1,32}$/u;
  const check = (o, path) => {
    assert.match(o.name, NAME, `${path}: nom invalide`);
    assert.equal(o.name, o.name.toLowerCase(), `${path}: le nom doit être en minuscules`);
    assert.ok(o.description?.length >= 1 && o.description.length <= 100, `${path}: description 1–100 car.`);
    const opts = o.options || [];
    assert.ok(opts.length <= 25, `${path}: trop d'options`);
    const kinds = new Set(opts.map((x) => x.type ?? 'opt'));
    void kinds;
    let seenOptional = false;
    for (const sub of opts) {
      check(sub, `${path}/${sub.name}`);
      const isParam = !sub.options && sub.type !== 1 && sub.type !== 2;
      void isParam;
    }
    // options de commande : les obligatoires avant les facultatives (hors sous-commandes)
    for (const x of opts.filter((y) => !y.options)) {
      if (x.required === false || x.required === undefined) seenOptional = true;
      else assert.ok(!seenOptional, `${path}: option obligatoire « ${x.name} » après une option facultative`);
    }
    for (const x of opts) for (const c of x.choices || []) assert.ok(c.name.length <= 100 && String(c.value).length <= 100, `${path}: choix trop long`);
    assert.ok(!opts.some((x) => x.autocomplete && x.choices), `${path}: autocomplete et choices sont incompatibles`);
    assert.equal(new Set(opts.map((x) => x.name)).size, opts.length, `${path}: noms d'options en double`);
  };
  for (const cmd of commands.values()) check(cmd.data.toJSON(), `/${cmd.data.name}`);
});

test('chargeur : commandes attendues, modules, aucun doublon', () => {
  for (const n of ['balance', 'deposit', 'withdraw', 'transfer', 'daily', 'weekly', 'monthly', 'work', 'job', 'bank', 'company', 'shop', 'inventory', 'leaderboard', 'profile', 'help', 'admin']) {
    assert.ok(commands.has(n), `/${n} manquante`);
  }
  assert.equal(commands.get('admin').module, 'admin');
  assert.equal(commands.get('daily').module, 'economy');
});

test('/balance, /deposit, /withdraw', async () => {
  const ctx = await makeCtx();
  let i = await run(ctx, 'balance', { user: A });
  assert.match(i.text(), /Liquide/);
  i = await run(ctx, 'deposit', { user: A, options: { amount: '50%' } });
  assert.match(i.text(), /Dépôt effectué/);
  assert.equal((await ctx.accounts.getAccount(G, A)).bank, 500);
  i = await run(ctx, 'withdraw', { user: A, options: { amount: 'tout' } });
  assert.equal((await ctx.accounts.getAccount(G, A)).bank, 0);
  await assert.rejects(run(ctx, 'withdraw', { user: A, options: { amount: '10' } }), /pas assez/);
  await assert.rejects(run(ctx, 'deposit', { user: A, options: { amount: 'abc' } }), /invalide/);
});

test('/transfer : direct, avec confirmation, refus', async () => {
  const ctx = await makeCtx();
  let i = await run(ctx, 'transfer', { user: A, options: { user: B, amount: '100' } });
  assert.match(i.text(), /Virement effectué/);
  await ctx.settings.set(G, 'economy.confirmAbove', '300');
  i = await run(ctx, 'transfer', { user: A, options: { user: B, amount: '500' } });
  assert.equal(i.out.replies.length, 1); // demande de confirmation
  assert.match(JSON.stringify(i.out.replies[0].embeds.map((e) => e.toJSON())), /Confirmer le virement/);
  assert.match(i.text(), /Virement effectué/);
  const before = (await ctx.accounts.getAccount(G, B)).wallet;
  i = await run(ctx, 'transfer', { user: A, click: 'no', options: { user: B, amount: '350' } });
  assert.match(i.text(), /annulée/);
  assert.equal((await ctx.accounts.getAccount(G, B)).wallet, before);
  await assert.rejects(run(ctx, 'transfer', { user: A, options: { user: A, amount: '5' } }), /toi-même/);
});

test('/daily /work /job /shop /inventory', async () => {
  const ctx = await makeCtx();
  assert.match((await run(ctx, 'daily', { user: A })).text(), /Récompense quotidienne/);
  await assert.rejects(run(ctx, 'daily', { user: A }), /dans/);
  assert.match((await run(ctx, 'job', { user: A, sub: 'apply', options: { name: 'Livreur' } })).text(), /Nouveau métier/);
  assert.match((await run(ctx, 'work', { user: A })).text(), /Livreur/);
  assert.match((await run(ctx, 'job', { user: A, sub: 'list' })).text(), /Développeur/);
  assert.match((await run(ctx, 'shop', { user: A, sub: 'list' })).text(), /Café/);
  assert.match((await run(ctx, 'shop', { user: A, sub: 'buy', options: { item: 'Café', quantity: 2 } })).text(), /Achat effectué/);
  assert.match((await run(ctx, 'inventory', { user: A })).text(), /Café/);
  assert.match((await run(ctx, 'shop', { user: A, sub: 'sell', options: { item: 'Café', quantity: 2 } })).text(), /Vente effectuée/);
});

test('boutique : rôle attribué à l\'achat, retiré à la revente', async () => {
  const ctx = await makeCtx();
  await ctx.shop.add(G, { name: 'VIP', price: 100, roleId: '999' });
  let i = await run(ctx, 'shop', { user: A, sub: 'buy', options: { item: 'VIP' } });
  assert.deepEqual(i.roleLog, [['add', A, '999']]);
  i = await run(ctx, 'shop', { user: A, sub: 'sell', options: { item: 'VIP' } });
  assert.deepEqual(i.roleLog, [['remove', A, '999']]);
});

test('/bank : prêt, statut, historique, info, faillite', async () => {
  const ctx = await makeCtx();
  assert.match((await run(ctx, 'bank', { user: A, sub: 'info' })).text(), /Conditions/);
  assert.match((await run(ctx, 'bank', { user: A, sub: 'loan-take', options: { amount: '2k' } })).text(), /Prêt accordé/);
  assert.match((await run(ctx, 'bank', { user: A, sub: 'loan-status' })).text(), /Prêt #1/);
  assert.match((await run(ctx, 'bank', { user: A, sub: 'loan-repay', options: { amount: '500' } })).text(), /Remboursement partiel/);
  assert.match((await run(ctx, 'bank', { user: A, sub: 'history' })).text(), /Historique/);
  await assert.rejects(run(ctx, 'bank', { user: A, sub: 'bankruptcy' }), /encore payer|dette/);
});

test('/company : cycle complet', async () => {
  const ctx = await makeCtx();
  await ctx.settings.set(G, 'economy.startingWallet', '100000');
  assert.match((await run(ctx, 'company', { user: A, sub: 'create', options: { name: 'Acme', description: 'Test' } })).text(), /Entreprise fondée/);
  assert.match((await run(ctx, 'company', { user: A, sub: 'deposit', options: { amount: '10k' } })).text(), /Trésorerie alimentée/);
  assert.match((await run(ctx, 'company', { user: A, sub: 'hire', options: { user: B, salary: 500 } })).text(), /Embauche/);
  assert.match((await run(ctx, 'company', { user: A, sub: 'info', options: {} })).text(), /Acme/);
  assert.match((await run(ctx, 'company', { user: B, sub: 'info', options: {} })).text(), /Acme/);
  assert.match((await run(ctx, 'company', { user: A, sub: 'list' })).text(), /Acme/);
  assert.match((await run(ctx, 'company', { user: A, sub: 'salary', options: { user: B, salary: 600 } })).text(), /Salaire modifié/);
  assert.match((await run(ctx, 'company', { user: B, sub: 'leave' })).text(), /Départ/);
  assert.match((await run(ctx, 'company', { user: A, sub: 'dissolve' })).text(), /dissoute/);
});

test('/leaderboard, /profile, /help', async () => {
  const ctx = await makeCtx();
  await ctx.accounts.getAccount(G, A);
  assert.match((await run(ctx, 'leaderboard', { user: A })).text(), /Classement/);
  assert.match((await run(ctx, 'profile', { user: A })).text(), /Fortune totale/);
  const h = await run(ctx, 'help', { user: A });
  assert.match(h.text(), /\/balance/);
  assert.match(h.text(), /\/admin/);
  await ctx.settings.set(G, 'modules.economy', 'non');
  assert.doesNotMatch((await run(ctx, 'help', { user: A })).text(), /\/balance/);
});

test('/admin : réservé aux admins, config, boutique, métiers (pas de commande give)', async () => {
  const ctx = await makeCtx();
  assert.ok(!commands.get('admin').data.toJSON().options.some((o) => o.name === 'give'), 'la commande give n\'existe plus');
  await assert.rejects(run(ctx, 'admin', { user: A, sub: 'take', options: { user: B, amount: 5 } }), /administrateurs/);
  const adm = { user: A, admin: true };
  assert.match((await run(ctx, 'admin', { ...adm, sub: 'config-view' })).text(), /Configuration/);
  assert.match((await run(ctx, 'admin', { ...adm, sub: 'config-view', options: { section: 'automod' } })).text(), /AutoMod/);
  assert.match((await run(ctx, 'admin', { ...adm, sub: 'config-set', options: { key: 'automod.bannedWords', value: 'Foo, bar' } })).text(), /foo, bar/);
  assert.match((await run(ctx, 'admin', { ...adm, sub: 'config-set', options: { key: 'economy.dailyAmount', value: '999' } })).text(), /999/);
  await assert.rejects(run(ctx, 'admin', { ...adm, sub: 'config-set', options: { key: 'economy.dailyAmount', value: 'abc' } }), /numérique/);
  assert.match((await run(ctx, 'admin', { ...adm, sub: 'log-channel', options: { channel: '123456789012345678' } })).text(), /logs/);
  await ctx.accounts.adjust(G, B, { wallet: 500 }, { type: 'test' });
  assert.equal((await ctx.accounts.getAccount(G, B)).wallet, 1500);
  assert.match((await run(ctx, 'admin', { ...adm, sub: 'take', options: { user: B, amount: 100 } })).text(), /retiré/);
  assert.match((await run(ctx, 'admin', { ...adm, sub: 'item-add', options: { name: 'Épée', price: 300, stock: 3 } })).text(), /Objet ajouté/);
  assert.match((await run(ctx, 'admin', { ...adm, sub: 'item-edit', options: { name: 'Épée', price: 350, stock: -1 } })).text(), /modifié/);
  await assert.rejects(run(ctx, 'admin', { ...adm, sub: 'item-edit', options: { name: 'Épée' } }), /au moins une/);
  assert.match((await run(ctx, 'admin', { ...adm, sub: 'item-remove', options: { name: 'Épée' } })).text(), /retiré/);
  assert.match((await run(ctx, 'admin', { ...adm, sub: 'job-add', options: { name: 'Pilote', pay_min: 100, pay_max: 200, min_works: 3 } })).text(), /Métier créé/);
  assert.match((await run(ctx, 'admin', { ...adm, sub: 'job-remove', options: { name: 'Pilote' } })).text(), /supprimé/);
  assert.match((await run(ctx, 'admin', { ...adm, sub: 'inflation', options: { index: 1.5 } })).text(), /1.5/);
  assert.match((await run(ctx, 'admin', { ...adm, sub: 'reset-user', options: { user: B } })).text(), /repart de zéro/);
  assert.equal(await ctx.db.get('SELECT 1 FROM users WHERE user_id = ?', [B]), undefined);
  assert.ok((await ctx.db.all('SELECT * FROM audit_log')).length >= 8);
});

test('autocomplétions', async () => {
  const ctx = await makeCtx();
  const mk = (name, sub, focused) => { const i = makeInteraction(ctx, { user: A, admin: true, sub, options: { focused } }); return commands.get(name).autocomplete(i, ctx); };
  assert.ok((await mk('job', 'apply', 'liv')).some((c) => c.value === 'Livreur'));
  assert.ok((await mk('shop', 'buy', 'caf')).some((c) => c.value === 'Café'));
  assert.ok((await mk('admin', 'config-set', 'quotidienne')).some((c) => c.value === 'economy.dailyAmount'));
  assert.ok((await mk('admin', 'job-remove', 'dév')).length >= 1);
});

test('rate limit et verrou par membre (interactionCreate)', async () => {
  const ctx = await makeCtx();
  const { execute } = require('../src/events/interactionCreate');
  const calls = [];
  const client = { ctx, commands: new Map([['ping', { module: 'economy', execute: async () => { calls.push(1); await new Promise((r) => setTimeout(r, 5)); } }]]) };
  const mk = () => { const i = makeInteraction(ctx, { user: 'spammer' }); i.isAutocomplete = () => false; i.isChatInputCommand = () => true; i.commandName = 'ping'; return i; };
  const all = await Promise.all(Array.from({ length: 10 }, async () => { const i = mk(); await execute(i, client); return i; }));
  assert.equal(calls.length, 6); // 6 autorisées / 10 s, les 4 autres refusées
  assert.equal(all.filter((i) => /Doucement/.test(JSON.stringify(i.out.replies[0]?.embeds?.map((e) => e.toJSON())))).length, 4);
  // module désactivé
  await ctx.settings.set(G, 'modules.economy', 'non');
  const i = mk(); i.user.id = 'other'; i.user = { ...i.user, id: 'other' };
  await execute(i, client);
  assert.match(JSON.stringify(i.out.replies[0].embeds.map((e) => e.toJSON())), /désactivé/);
});

test('/stocks, /crypto, /portfolio : parcours complet', async () => {
  const ctx = await makeCtx();
  await ctx.settings.set(G, 'economy.startingWallet', '500000');
  assert.match((await run(ctx, 'stocks', { user: A, sub: 'list' })).text(), /Nova Technologies/);
  assert.match((await run(ctx, 'stocks', { user: A, sub: 'info', options: { symbol: 'NVT' } })).text(), /Capitalisation/);
  const chart = await run(ctx, 'stocks', { user: A, sub: 'chart', options: { symbol: 'NVT', period: '7d' } });
  assert.equal(chart.last().files[0].name, 'chart.png');
  assert.equal(chart.last().files[0].buf.subarray(0, 4).toString('hex'), '89504e47');
  assert.match((await run(ctx, 'stocks', { user: A, sub: 'buy', options: { symbol: 'NVT', quantity: '10' } })).text(), /Achat exécuté/);
  await assert.rejects(run(ctx, 'stocks', { user: A, sub: 'buy', options: { symbol: 'NVT', quantity: '1,5' } }), /entier/);
  assert.match((await run(ctx, 'crypto', { user: A, sub: 'spend', options: { symbol: 'BTC', amount: '20k' } })).text(), /Achat exécuté/);
  assert.match((await run(ctx, 'crypto', { user: A, sub: 'buy', options: { symbol: 'eth', quantity: '0,5' } })).text(), /Achat exécuté/);
  assert.match((await run(ctx, 'portfolio', { user: A })).text(), /BTC/);
  const price = (await ctx.market.get(G, 'BTC')).price;
  assert.match((await run(ctx, 'crypto', { user: A, sub: 'order-sell', options: { symbol: 'BTC', quantity: '50%', limit: price * 1.2 } })).text(), /Ordre enregistré/);
  assert.match((await run(ctx, 'crypto', { user: A, sub: 'orders' })).text(), /BTC/);
  assert.match((await run(ctx, 'crypto', { user: A, sub: 'order-cancel', options: { id: 1 } })).text(), /annulé/);
  assert.match((await run(ctx, 'crypto', { user: A, sub: 'sell', options: { symbol: 'BTC', quantity: 'tout' } })).text(), /Vente exécutée/);
  assert.match((await run(ctx, 'stocks', { user: A, sub: 'history' })).text(), /NVT/);
  assert.match((await run(ctx, 'stocks', { user: A, sub: 'top' })).text(), /investisseurs/);
  assert.match((await run(ctx, 'crypto', { user: A, sub: 'events' })).text(), /Aucun événement/);
  await assert.rejects(run(ctx, 'stocks', { user: A, sub: 'info', options: { symbol: 'BTC' } }), /introuvable/);
  const ac = await commands.get('stocks').autocomplete(makeInteraction(ctx, { user: A, options: { focused: 'nov' } }), ctx);
  assert.ok(ac.some((c) => c.value === 'NVT'));
});

test('/admin-market : réservé aux admins, cycle complet', async () => {
  const ctx = await makeCtx();
  await assert.rejects(run(ctx, 'admin-market', { user: A, sub: 'event-list' }), /administrateurs/);
  const adm = { user: A, admin: true };
  assert.match((await run(ctx, 'admin-market', { ...adm, sub: 'stock-create', options: { symbol: 'ABC', name: 'ABC Group', capital: 500000, shares: 5000, volatility: 3, dividend_yield: 0.5 } })).text(), /Entreprise créée/);
  assert.match((await run(ctx, 'admin-market', { ...adm, sub: 'stock-ipo', options: { symbol: 'ABC', float_pct: 20 } })).text(), /cotée/);
  assert.match((await run(ctx, 'admin-market', { ...adm, sub: 'crypto-create', options: { symbol: 'ZED', name: 'Zed', price: 3, supply: 1000000 } })).text(), /Cryptomonnaie créée/);
  assert.match((await run(ctx, 'admin-market', { ...adm, sub: 'asset-edit', options: { symbol: 'ABC', volatility: 4.5, name: 'ABC Holding' } })).text(), /mis à jour/);
  await assert.rejects(run(ctx, 'admin-market', { ...adm, sub: 'asset-edit', options: { symbol: 'ABC' } }), /au moins une/);
  assert.match((await run(ctx, 'admin-market', { ...adm, sub: 'price-set', options: { symbol: 'ZED', price: 5 } })).text(), /Cours modifié/);
  assert.match((await run(ctx, 'admin-market', { ...adm, sub: 'asset-halt', options: { symbol: 'ZED' } })).text(), /suspendue/);
  assert.match((await run(ctx, 'admin-market', { ...adm, sub: 'asset-resume', options: { symbol: 'ZED' } })).text(), /reprise/);
  assert.match((await run(ctx, 'admin-market', { ...adm, sub: 'event-start', options: { kind: 'crash', magnitude: 30, hours: 2, scope: 'crypto' } })).text(), /30 %/);
  assert.equal((await ctx.market.activeEvents(G))[0].total_pct, -30);
  assert.match((await run(ctx, 'admin-market', { ...adm, sub: 'event-list' })).text(), /Krach/);
  await assert.rejects(run(ctx, 'admin-market', { ...adm, sub: 'event-start', options: { kind: 'bull', magnitude: 10, hours: 1, scope: 'asset' } }), /symbole/);
  assert.match((await run(ctx, 'admin-market', { ...adm, sub: 'event-end', options: { id: 1 } })).text(), /terminé/);
  assert.match((await run(ctx, 'admin-market', { ...adm, sub: 'asset-bankrupt', options: { symbol: 'ABC' } })).text(), /Faillite/);
  assert.match((await run(ctx, 'admin-market', { ...adm, sub: 'asset-delist', options: { symbol: 'ZED' } })).text(), /retiré/);
});
