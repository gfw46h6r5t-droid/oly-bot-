'use strict';
require('./helpers/discordStub');
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeCtx, G, A } = require('./helpers/ctx');
const { makeInteraction } = require('./helpers/fakeInteraction');
const { loadCommands } = require('../src/systems/commandLoader');
const render = require('../src/render');
const scenes = require('../src/render/scenes');
const { EMOJI, fileOf } = require('../src/render/emoji');
const fs = require('node:fs');
const path = require('node:path');

let hasCanvas = true;
try { require.resolve('@napi-rs/canvas'); } catch { hasCanvas = false; }
const opts = { skip: hasCanvas ? false : '@napi-rs/canvas non installé' };
const commands = loadCommands();
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
const eco = { currencySymbol: '🪙', currencyName: 'pièces' };
const isPng = (b) => Buffer.isBuffer(b) && b.subarray(0, 4).equals(PNG) && b.length > 5000;

function withImages(fn) {
  return async () => {
    const prev = process.env.DISABLE_IMAGES;
    process.env.DISABLE_IMAGES = '0';
    try { await fn(); } finally { process.env.DISABLE_IMAGES = prev; }
  };
}

test('ressources : une image par émoji, polices présentes, roulettes complètes', () => {
  for (const e of EMOJI) assert.ok(fs.existsSync(path.join(__dirname, '..', 'assets', 'emoji', fileOf(e))), e);
  for (const f of ['Poppins-Regular.ttf', 'Poppins-Medium.ttf', 'Poppins-Bold.ttf', 'OFL.txt']) assert.ok(fs.existsSync(path.join(__dirname, '..', 'assets', 'fonts', f)), f);
  assert.equal(fileOf('7️⃣'), '37-20e3.png');
  assert.deepEqual([...scenes.WHEEL_EU].sort((a, b) => a - b), Array.from({ length: 37 }, (_, i) => i));
  assert.deepEqual([...scenes.WHEEL_US].sort((a, b) => a - b), Array.from({ length: 38 }, (_, i) => i));
});

test('désactivation : DISABLE_IMAGES=1 → aucune image, retour au texte', async () => {
  assert.equal(render.available(), false);
  assert.equal(await render.render('dice', {}), null);
});

const base = { eco, brand: 'Test casino', balance: 12345 };
const SAMPLES = {
  coinflip: { ...base, bet: 100, choice: 'pile', side: 'face', net: -100, payout: 0 },
  dice: { ...base, bet: 100, choice: 'seven', d1: 3, d2: 4, sum: 7, net: 400, payout: 500, multiplier: 5 },
  roulette: { ...base, bet: 100, type: 'number', number: 37, n: 37, label: '00', color: 'green', net: -100, payout: 0, doubleZero: true },
  slots: { ...base, bet: 100, reels: ['💎', '💎', '💎'], multiplier: 100, net: 9900, payout: 10000, jackpot: true, jackpotWon: 5000 },
  horses: { ...base, bet: 100, names: ['A', 'B', 'C', 'D', 'E', 'F'], order: [5, 4, 3, 2, 1, 0], horse: 0, odds: [1, 2, 3, 4, 5, 6], net: -100 },
  chest: { ...base, bet: 100, tier: 'bronze', multiplier: 0, net: -100 },
  blackjack: { ...base, bet: 100, done: false, dealer: [{ r: 0, s: 0 }, { r: 12, s: 1 }], player: [{ r: 9, s: 2 }, { r: 5, s: 3 }], dealerTotal: 21, playerTotal: 16 },
  poker: { ...base, bet: 100, done: true, hand: [{ r: 0, s: 0 }, { r: 12, s: 0 }, { r: 11, s: 0 }, { r: 10, s: 0 }, { r: 9, s: 0 }], held: [true, true, true, true, true], result: 'royal', net: 79900 },
  crash: { ...base, bet: 100, done: true, crashed: true, multiplier: 1.5, crashPoint: 1.5, net: -100 },
  reward: { eco, brand: 'Test', kind: 'monthly', currencyName: 'pièces', gross: 1000, bonus: 0, streak: 1, tax: 100, net: 900, balance: 5000 },
  rankCard: { eco: { currencySymbol: '€', currencyName: 'euros' }, brand: 'Test', title: 'DÉBUTANT', level: 0, pct: 0, into: 0, need: 100, xp: 0, maxed: false, currencyName: 'euros', money: 0, rank: null, total: 0, casinoGames: 0, casinoNet: null, messages: 0 },
};

test('chaque scène produit un PNG, avec ou sans avatar, monnaie personnalisée comprise', opts, withImages(async () => {
  assert.equal(render.available(), true);
  for (const [scene, params] of Object.entries(SAMPLES)) {
    const png = await render.render(scene, params, { user: { username: `joueur_${scene}` } });
    assert.ok(isPng(png), scene);
  }
  assert.ok((await render.render('inconnue', {})) === null);
  assert.ok((await render.render('horses', { broken: true })) === null, 'une erreur de dessin ne fait pas planter');
}));

async function rich(ctx) { await ctx.accounts.adjust(G, A, { wallet: 50000 }, { type: 'test' }); }
async function run(ctx, name, o) {
  const i = makeInteraction(ctx, o); i.client.commands = commands;
  i.user.displayAvatarURL = () => null;
  await commands.get(name).execute(i, ctx);
  return i;
}
const fileOfReply = (i) => i.last()?.files?.[0];

test('/casino : résultats en image (réponse différée), texte si l\'option est coupée', opts, withImages(async () => {
  const ctx = await makeCtx(); await rich(ctx);
  for (const [sub, options] of [['coinflip', { bet: '100', side: 'pile' }], ['dice', { bet: '100', choice: 'high' }], ['roulette', { bet: '100', type: 'red' }],
    ['slots', { bet: '100' }], ['horses', { bet: '100', horse: 2 }], ['chest', { tier: 'bronze' }]]) {
    const i = await run(ctx, 'casino', { user: A, sub, options });
    assert.ok(i.deferred, sub);
    const f = fileOfReply(i);
    assert.ok(f && isPng(f.buf), sub);
    assert.equal(f.name, `${sub}.png`);
    assert.deepEqual(i.last().embeds, []);
  }
  await ctx.settings.set(G, 'casino.images', 'non');
  const t = await run(ctx, 'casino', { user: A, sub: 'dice', options: { bet: '100', choice: 'low' } });
  assert.equal(fileOfReply(t), undefined);
  assert.match(t.text(), /Mise/);
}));

test('/casino : blackjack et poker en image avec leurs boutons', opts, withImages(async () => {
  const ctx = await makeCtx(); await rich(ctx);
  const b = await run(ctx, 'casino', { user: A, sub: 'blackjack', options: { bet: '200' } });
  assert.ok(isPng(fileOfReply(b).buf));
  if (!b.last().final) assert.ok(b.last().components.length);
  await ctx.casino.recoverSessions();
  const p = await run(ctx, 'casino', { user: A, sub: 'poker', options: { bet: '200' } });
  assert.ok(isPng(fileOfReply(p).buf));
  assert.equal(p.last().components.length, 2);
  await ctx.casino.recoverSessions();
}));

test('/daily et /rank en image', opts, withImages(async () => {
  const ctx = await makeCtx();
  const d = await run(ctx, 'daily', { user: A });
  assert.ok(isPng(fileOfReply(d).buf));
  assert.match(d.last().content, /Prochaine récompense/);
  await ctx.levels.addXp(G, A, 500);
  const r = await run(ctx, 'rank', { user: A });
  assert.ok(isPng(fileOfReply(r).buf));
  await ctx.settings.set(G, 'levels.rankCard', 'non');
  const t = await run(ctx, 'rank', { user: A });
  assert.equal(fileOfReply(t), undefined);
  assert.match(t.text(), /niveau/);
}));

test('/stats : cartes en image (membre, serveur, classements, tuiles)', opts, withImages(async () => {
  const { build } = require('../src/stats/views');
  const ctx = await makeCtx();
  for (let i = 0; i < 5; i += 1) ctx.stats.recordMessage(G, A, '10000000000000001', 'gg 🔥');
  ctx.stats.voiceJoin(G, A, '10000000000000003'); ctx.advance(3_600_000); ctx.stats.voiceLeave(G, A);
  const guild = {
    id: G, name: 'Serveur 🦩', memberCount: 10, createdTimestamp: 0, iconURL: () => null,
    members: { cache: new Map([[A, { id: A, displayName: 'Alice', joinedTimestamp: 0, user: { id: A, username: 'alice', createdTimestamp: 0 }, displayAvatarURL: () => null }]]), fetch: async () => new Map() },
    channels: { cache: new Map([['10000000000000001', { name: '💬┊général' }], ['10000000000000003', { name: 'Vocal' }]]) },
    client: { users: { fetch: async () => null } },
  };
  for (const view of ['me', 'overview', 'top', 'emoji', 'economy', 'community']) {
    const p = await build(ctx, guild, { view, target: view === 'me' ? A : '0', days: 14 });
    assert.ok(p.files[0] && isPng(p.files[0].buf), view);
    assert.deepEqual(p.embeds, []);
  }
}));

test('/profile : vue générale, portefeuille, patrimoine et historique en image', opts, withImages(async () => {
  const { build } = require('../src/profile/views');
  const ctx = await makeCtx();
  await ctx.accounts.adjust(G, A, { wallet: 5000 }, { type: 'work' });
  const guild = { id: G, name: 'Serveur', members: { cache: new Map([[A, { id: A, displayName: 'Alice', user: { id: A, username: 'alice' } }]]) }, client: {} };
  for (const view of ['main', 'portfolio', 'assets', 'history']) {
    const p = await build(ctx, guild, { view, userId: A });
    assert.ok(p.files[0] && isPng(p.files[0].buf), view);
  }
}));
