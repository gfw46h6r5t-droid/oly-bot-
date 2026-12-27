'use strict';
require('./helpers/discordStub');
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeCtx, G, A, B, C } = require('./helpers/ctx');
const { makeInteraction } = require('./helpers/fakeInteraction');
const { loadCommands } = require('../src/systems/commandLoader');
const { dayKey, emojisOf, splitByDay } = require('../src/stats/stats');
const tracking = require('../src/stats/tracking');
const views = require('../src/stats/views');
const router = require('../src/stats/router');
const interactionCreate = require('../src/events/interactionCreate');
const voiceEvent = require('../src/events/voiceStateUpdate');

const commands = loadCommands();
const H = 3_600_000;
const DAY = 24 * H;
const plain = (rows) => rows.map((r) => ({ ...r }));

function fakeGuild(extra = {}) {
  const cache = new Map([[A, { id: A, displayName: 'Alice', joinedTimestamp: 0, user: { id: A, username: 'alice', createdTimestamp: 0 } }]]);
  return {
    id: G, name: 'Serveur 🦩', memberCount: 42, createdTimestamp: 0, afkChannelId: '10000000000000010', iconURL: () => null,
    members: { cache, fetch: async (q) => (typeof q === 'string' ? cache.get(q) ?? null : new Map()) },
    channels: { cache: new Map([['10000000000000001', { id: '10000000000000001', name: '💬┊général' }], ['10000000000000002', { id: '10000000000000002', name: 'jeux' }], ['10000000000000003', { id: '10000000000000003', name: 'Vocal' }]]) },
    client: { users: { fetch: async (id) => ({ id, username: `u${id}` }) } },
    ...extra,
  };
}
const msg = (guild, user, channelId = '10000000000000001', content = 'salut', extra = {}) => ({
  guild, author: { id: user, bot: false }, channel: { id: channelId, isThread: () => false }, channelId, content, ...extra,
});

test('outils : jour civil de Paris, découpage vocal sur plusieurs jours (heure d\'été), émojis', () => {
  assert.equal(dayKey(Date.parse('2026-12-20T23:30:00Z')), '2026-12-21');
  assert.deepEqual(splitByDay(Date.parse('2026-12-20T22:30:00Z'), Date.parse('2026-12-21T00:30:00Z')), [['2026-12-20', 1800], ['2026-12-21', 5400]]);
  assert.deepEqual(splitByDay(Date.parse('2026-03-28T23:00:00Z'), Date.parse('2026-03-29T23:00:00Z')), [['2026-03-29', 86400 - 3600], ['2026-03-30', 3600]].slice(0, 1).concat([['2026-03-30', 3600]]));
  assert.deepEqual(emojisOf('ok 😂 <:pepe:123456789012345678> <a:dance:223456789012345678> 🇫🇷 👍🏽 ❤️ 1 #'),
    ['c::pepe:123456789012345678', 'c:a:dance:223456789012345678', '😂', '🇫🇷', '👍🏽', '❤']);
  assert.equal(emojisOf('🔥'.repeat(30)).length, 10);
});

test('messages : comptés par membre et par salon (fils dans leur parent), bots / salons ignorés exclus', async () => {
  const ctx = await makeCtx();
  const guild = fakeGuild();
  await tracking.onMessage(ctx, msg(guild, A));
  await tracking.onMessage(ctx, msg(guild, A, '10000000000000002', 'gg 🔥🔥'));
  await tracking.onMessage(ctx, { ...msg(guild, B), channel: { id: '10000000000000011', parentId: '10000000000000001', isThread: () => true }, channelId: '10000000000000011' });
  assert.equal(await tracking.onMessage(ctx, { ...msg(guild, C), author: { id: C, bot: true } }), false);
  await ctx.settings.set(G, 'stats.ignoredChannelIds', '10000000000000002');
  assert.equal(await tracking.onMessage(ctx, msg(guild, C, '10000000000000002')), false);
  await ctx.settings.set(G, 'stats.trackMessages', 'non');
  assert.equal(await tracking.onMessage(ctx, msg(guild, C)), false);
  const w = await ctx.stats.windows(G, { user: A });
  assert.deepEqual([w.messages[1], w.messages[14]], [2, 2]);
  assert.deepEqual(plain(await ctx.stats.top(G, { by: 'channel' })), [{ id: '10000000000000001', n: 2 }, { id: '10000000000000002', n: 1 }]);
  assert.deepEqual(plain(await ctx.stats.topEmoji(G)), [{ id: '🔥', n: 2 }]);
  assert.equal(ctx.stats.pending(), 0, 'tampon écrit en base');
});

test('vocal : sessions, changement de salon, salon AFK ignoré, point d\'étape sans couper la session', async () => {
  const ctx = await makeCtx();
  const guild = fakeGuild();
  const st = (ch) => ({ guild, member: { id: A, user: { bot: false } }, channelId: ch, channel: ch ? { id: ch } : null });
  await voiceEvent.execute(st(null), st('10000000000000003'), { ctx });
  ctx.advance(30 * 60_000);
  await ctx.stats.flush(); // point d'étape
  assert.ok(ctx.stats.inVoice(G, A));
  ctx.advance(30 * 60_000);
  await voiceEvent.execute(st('10000000000000003'), st('10000000000000009'), { ctx }); // déplacement
  ctx.advance(H);
  await voiceEvent.execute(st('10000000000000009'), st('10000000000000010'), { ctx }); // AFK : fin du suivi
  assert.equal(ctx.stats.inVoice(G, A), false);
  ctx.advance(H);
  await voiceEvent.execute(st('10000000000000010'), st(null), { ctx });
  const w = await ctx.stats.windows(G, { user: A });
  assert.equal(w.voice[14], 2 * 3600);
  const top = await ctx.stats.top(G, { by: 'channel', kind: 'voice' });
  assert.deepEqual(plain(top), [{ id: '10000000000000003', n: 3600 }, { id: '10000000000000009', n: 3600 }]);
  const bot = { guild, member: { id: 'bot', user: { bot: true } }, channelId: '10000000000000003', channel: { id: '10000000000000003' } };
  await voiceEvent.execute({ ...bot, channelId: null }, bot, { ctx });
  assert.equal(ctx.stats.sessions(), 0);
});

test('reprise au démarrage des membres déjà en vocal', async () => {
  const ctx = await makeCtx();
  const guild = fakeGuild({ voiceStates: { cache: new Map([[A, { id: A, channelId: '10000000000000003', channel: { id: '10000000000000003' }, member: { user: { bot: false } } }], [B, { id: B, channelId: '10000000000000010', channel: { id: '10000000000000010' }, member: { user: { bot: false } } }]]) } });
  assert.equal(await tracking.resumeVoice(ctx, { guilds: { cache: new Map([[G, guild]]) } }), 1);
  assert.ok(ctx.stats.inVoice(G, A));
});

test('fenêtres 1/7/14 jours, rangs, séries journalières, communauté, oubli d\'un membre', async () => {
  const ctx = await makeCtx();
  const now = ctx.now();
  for (const [ago, u, n] of [[0, A, 3], [3, A, 5], [10, A, 7], [20, A, 100], [0, B, 10], [2, C, 1]]) {
    ctx.clock.t = now - ago * DAY;
    for (let i = 0; i < n; i += 1) ctx.stats.recordMessage(G, u, '10000000000000001');
  }
  ctx.clock.t = now;
  await ctx.stats.recordMember(G, 'join'); await ctx.stats.recordMember(G, 'join'); await ctx.stats.recordMember(G, 'leave');
  const w = await ctx.stats.windows(G, { user: A, days: 30 });
  assert.deepEqual(w.messages, { 1: 3, 7: 8, 14: 15, period: 115 });
  assert.deepEqual(await ctx.stats.ranks(G, A, 14), { messages: 1, voice: null });
  assert.deepEqual(await ctx.stats.ranks(G, B, 14), { messages: 2, voice: null });
  assert.deepEqual(await ctx.stats.ranks(G, B, 7), { messages: 1, voice: null });
  const s = await ctx.stats.series(G, { days: 14 });
  assert.equal(s.length, 14);
  assert.equal(s.at(-1).messages, 13);
  assert.equal(s.at(-1).active, 2);
  assert.equal(s.reduce((a, d) => a + d.messages, 0), 26);
  assert.deepEqual(await ctx.stats.community(G, 14), { active: 3, voiceActive: 0, joins: 2, leaves: 1 });
  await ctx.stats.forgetUser(G, A);
  assert.equal((await ctx.stats.windows(G, { user: A, days: 30 })).messages.period, 0);
  ctx.advance(400 * DAY);
  await ctx.stats.prune();
  assert.equal((await ctx.db.get('SELECT COUNT(*) AS n FROM activity_uc')).n, 0);
});

test('vues texte (images coupées) : membre, serveur, classements, économie, communauté', async () => {
  const ctx = await makeCtx();
  const guild = fakeGuild();
  for (let i = 0; i < 4; i += 1) ctx.stats.recordMessage(G, A, '10000000000000001', '🔥');
  ctx.stats.recordMessage(G, 'gone', '10000000000000002');
  for (const view of ['me', 'overview', 'top', 'msgUsers', 'voiceUsers', 'msgChannels', 'voiceChannels', 'emoji', 'economy', 'community']) {
    const p = await views.build(ctx, guild, { view, target: view === 'me' ? A : '0', days: 14 });
    assert.equal(p.files.length, 0, view);
    assert.ok(p.embeds[0], view);
    const ids = p.components.flatMap((r) => r.components.map((c) => c.data.customId));
    assert.ok(ids.every((id) => id.startsWith('stats:') && id.length <= 100), view);
    assert.equal(new Set(ids).size, ids.length, view);
    if (view !== 'me') assert.equal(p.components[0].components[0].data.options.find((o) => o.default).value, view);
  }
  const top = await views.build(ctx, guild, { view: 'msgUsers', target: '0', days: 14 });
  const txt = JSON.stringify(top.embeds[0].toJSON());
  assert.match(txt, /<@userA> — 4/);
  assert.match(txt, /<@gone> — 1/);
  const ch = JSON.stringify((await views.build(ctx, guild, { view: 'msgChannels', target: '0', days: 14 })).embeds[0].toJSON());
  assert.match(ch, /<#10000000000000001> — 4/);
  const me = JSON.stringify((await views.build(ctx, guild, { view: 'me', target: A, days: 14 })).embeds[0].toJSON());
  assert.match(me, /14j : \*\*4\*\*/);
  assert.match(me, /Messages : \*\*#1\*\*/);
});

test('boutons et menu : période suivante, validation, module coupé, anti-spam', async () => {
  const ctx = await makeCtx();
  router._limiter.hits.clear();
  const guild = fakeGuild();
  const p = await views.build(ctx, guild, { view: 'overview', target: '0', days: 14 });
  const [periodBtn, refresh] = p.components[1].components.map((c) => c.data.customId);
  assert.equal(periodBtn, 'stats:overview:0:30:p');
  assert.equal(refresh, 'stats:overview:0:14:r');
  assert.equal(views.nextPeriod(30), 7);
  const comp = (customId, values = []) => {
    const out = { edits: [], replies: [] };
    const i = {
      customId, values, guildId: G, guild, user: { id: B }, out, inGuild: () => true, deferred: false, replied: false,
      isButton: () => !values.length, isStringSelectMenu: () => values.length > 0, isAutocomplete: () => false, isChatInputCommand: () => false,
      async deferUpdate() { i.deferred = true; }, async editReply(x) { out.edits.push(x); }, async reply(x) { i.replied = true; out.replies.push(x); }, async followUp(x) { out.replies.push(x); },
    };
    return i;
  };
  const sel = comp('stats:overview:0:14:s', ['economy']);
  await interactionCreate.execute(sel, { ctx, commands });
  assert.deepEqual(sel.out.replies, []);
  assert.ok(sel.deferred);
  assert.match(JSON.stringify(sel.out.edits[0].embeds[0].toJSON()), /Économie/);
  const per = comp('stats:me:userA:30:p');
  await interactionCreate.execute(per, { ctx, commands });
  assert.match(JSON.stringify(per.out.edits[0].embeds[0].toJSON()), /30 derniers jours/);
  assert.throws(() => router.parse(comp('stats:hack:0:14:r')), /expiré/);
  assert.throws(() => router.parse(comp('stats:overview:0:999:r')), /expiré/);
  await ctx.settings.set(G, 'modules.stats', 'non');
  const off = comp('stats:overview:0:14:r');
  await interactionCreate.execute(off, { ctx, commands });
  assert.match(JSON.stringify(off.out.replies), /désactivé/);
  await ctx.settings.set(G, 'modules.stats', 'oui');
  for (let n = 0; n < 6; n += 1) await interactionCreate.execute(comp('stats:overview:0:14:r'), { ctx, commands });
  const spam = comp('stats:overview:0:14:r');
  await interactionCreate.execute(spam, { ctx, commands });
  assert.match(JSON.stringify(spam.out.replies), /Doucement/);
});

test('/stats : sous-commandes et période', async () => {
  const ctx = await makeCtx();
  const guild = fakeGuild();
  const run = async (sub, options = {}) => {
    const i = makeInteraction(ctx, { user: A, sub, options });
    i.guild = guild;
    await commands.get('stats').execute(i, ctx);
    return i;
  };
  assert.match((await run('server')).text(), /Vue d'ensemble/);
  assert.match((await run('user', { user: B, period: 7 })).text(), /7 derniers jours/);
  assert.match((await run('top', { ranking: 'voiceUsers' })).text(), /vocal/);
  assert.match((await run('economy')).text(), /Économie/);
  assert.match((await run('community', { period: 30 })).text(), /Sanctions/);
  await assert.rejects(run('user', { user: { id: 'bot', bot: true, username: 'bot' } }), /bots/);
});

test('raccourcis s?t et s?u : reconnus seulement s\'ils sont le message entier', () => {
  const { parse } = require('../src/stats/shortcuts');
  const id = '123456789012345678';
  for (const x of ['s?t', 'S?T', ' s?top ', 'S? t']) assert.deepEqual(parse(x), { sub: 'top', target: null, period: null }, x);
  assert.deepEqual(parse('s?u'), { sub: 'user', target: null, period: null });
  assert.deepEqual(parse(`s?u <@${id}> 7`), { sub: 'user', target: id, period: 7 });
  assert.deepEqual(parse('s?t 30j'), { sub: 'top', target: null, period: 30 });
  for (const x of ['s?', 's?tu viens', 'ça va s?t', 'tes?t', 's?t 99', `s?t <@${id}>`, 'st', '', null]) assert.equal(parse(x), null, String(x));
});

test('s?t et s?u dans le chat : fiche en réponse au message, ni XP ni Oly ; module coupé = message ordinaire', async () => {
  const messageCreate = require('../src/events/messageCreate');
  const { _limiter } = require('../src/systems/dispatch');
  _limiter.hits.clear();
  const ctx = await makeCtx();
  const guild = fakeGuild();
  const BOB = '123456789012345678';
  guild.members.cache.set(BOB, { id: BOB, displayName: 'Bob', user: { id: BOB, username: 'bob' } });
  for (let i = 0; i < 3; i += 1) ctx.stats.recordMessage(G, A, '10000000000000001');
  ctx.stats.recordMessage(G, BOB, '10000000000000001');
  let oly = 0; ctx.chat = { handle: async () => { oly += 1; } };
  const say = async (content, author = { id: A, username: 'alice', bot: false }) => {
    const replies = [];
    const channel = { id: '10000000000000001', isThread: () => false, sendTyping: async () => {} };
    const users = new Map([[BOB, { id: BOB, username: 'bob', bot: false }]]);
    await messageCreate.execute({ id: `m${Math.random()}`, content, guild, author, member: { id: author.id, permissions: { has: () => false }, roles: { cache: new Map() } }, channel, channelId: channel.id,
      mentions: { users, members: new Map(), roles: new Map() }, client: { user: { id: 'botid' } }, reply: async (p) => { replies.push(p); return { edit: async () => {} }; } }, { ctx, commands });
    return replies;
  };
  const txt = (r) => JSON.stringify(r[0].embeds[0].toJSON());
  let r = await say('S?t');
  assert.equal(r.length, 1); assert.match(txt(r), /Classements/); assert.match(txt(r), /<@userA>/); assert.match(txt(r), /14 derniers jours/);
  assert.equal(r[0].components[0].components[0].data.options.find((o) => o.default).value, 'top', 'menu des classements');
  r = await say('s?u'); assert.match(txt(r), /Messages : \*\*#1\*\*/);
  r = await say(`s?u <@${BOB}> 7`); assert.match(txt(r), /Messages : \*\*#2\*\*/); assert.match(txt(r), /7 derniers jours/);
  assert.equal(oly, 0);
  assert.equal((await say('s?u', { id: 'autrebot', username: 'b', bot: true })).length, 0);
  oly = 0;
  await ctx.settings.set(G, 'modules.stats', 'non');
  assert.equal((await say('s?t')).length, 0); assert.equal(oly, 1);
});

test('noms avec émojis : une image par émoji distinct, drapeaux et séquences compris', () => {
  const { emojisIn, emojiUrl } = require('../src/utils/emojis');
  assert.deepEqual(emojisIn('OLY 🦩#🇵🇸', '❤️・amour 🦩', null, 'sans #1'), ['🦩', '🇵🇸', '❤']);
  assert.match(emojiUrl('🇵🇸'), /1f1f5-1f1f8\.png$/);
});
