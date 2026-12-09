'use strict';
require('./helpers/discordStub');
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeCtx, G, A, B, DAY, H } = require('./helpers/ctx');
const { makeInteraction } = require('./helpers/fakeInteraction');
const { makeGuild } = require('./helpers/fakeGuild');
const { loadCommands } = require('../src/systems/commandLoader');
const { parseDuration } = require('../src/utils/duration');
const { createAutomod, findWord, normalize, suspiciousLink } = require('../src/moderation/automod');
const { createScheduler } = require('../src/systems/scheduler');
const actions = require('../src/moderation/actions');
const handlers = require('../src/moderation/handlers');
const defaults = require('../src/config/defaults');

const commands = loadCommands();
const P = { ban: 4n, kick: 2n, mod: 1099511627776n, msg: 8192n, chan: 16n, nick: 134217728n, role: 268435456n };

/** Contexte + serveur factice avec un salon de logs, un modérateur (rôle 20) et un membre (rôle 1). */
async function setup() {
  const ctx = await makeCtx();
  const guild = makeGuild();
  const logCh = guild.makeChannel('logch');
  await ctx.settings.set(G, 'channels.modLogChannelId', '11111111111111111');
  guild.channels.cache.set('11111111111111111', logCh);
  const mod = guild.makeMember(A, { pos: 20, perms: ['Administrator'] });
  const bob = guild.makeMember(B, { pos: 1 });
  const chat = guild.makeChannel('chat');
  return { ctx, guild, logCh, mod, bob, chat };
}
async function run(ctx, name, opts) {
  const i = makeInteraction(ctx, opts); i.client.commands = commands;
  await commands.get(name).execute(i, ctx);
  return i;
}
const call = (g, name) => g.calls.filter((c) => c[0] === name);

// ── Utilitaires ──────────────────────────────────────────────────────────────
test('durées : formats, bornes et erreurs', () => {
  assert.equal(parseDuration('90s'), 90_000);
  assert.equal(parseDuration('10m'), 600_000);
  assert.equal(parseDuration('2h30m'), 9_000_000);
  assert.equal(parseDuration('1j12h'), 129_600_000);
  assert.equal(parseDuration('2w'), 14 * DAY);
  assert.equal(parseDuration('15'), 900_000);
  assert.throws(() => parseDuration('abc'), /invalide/);
  assert.throws(() => parseDuration('1s', { min: 10_000 }), /courte/);
  assert.throws(() => parseDuration('40j', { max: 28 * DAY }), /longue/);
  assert.throws(() => parseDuration(''), /durée/);
});

test('réglages : listes d\'identifiants et de mots', async () => {
  const ctx = await makeCtx();
  assert.deepEqual(await ctx.settings.set(G, 'automod.bannedWords', 'Foo, bar ,foo'), ['foo', 'bar']);
  assert.deepEqual(await ctx.settings.set(G, 'automod.bannedWords', 'aucun'), []);
  assert.deepEqual(await ctx.settings.set(G, 'roles.modRoleIds', '11111111111111111 22222222222222222'), ['11111111111111111', '22222222222222222']);
  await assert.rejects(ctx.settings.set(G, 'roles.modRoleIds', 'abc'), /invalides/);
  await assert.rejects(ctx.settings.set(G, 'automod.rules.spam.action', 'explode'), /possibles/);
});

// ── Moteur AutoMod ───────────────────────────────────────────────────────────
const cfg = () => structuredClone(defaults.automod);
let uid = 0;
const check = (am, content, c = cfg(), extra = {}) => am.check({ guildId: 'g', userId: extra.userId ?? `u${uid++}`, content, mentionCount: extra.mentions ?? 0 }, c, extra.now ?? 1_000_000);

test('AutoMod : détection normalisée des insultes, sans faux positifs', () => {
  const am = createAutomod();
  assert.equal(check(am, 'salut tout le monde, belle journée')?.rule, undefined);
  assert.equal(check(am, 'quel beau concert hier')?.rule, undefined);
  assert.equal(check(am, 'je suis idiot de ne pas y avoir pensé'), null);
  for (const bad of ['t un connard', 'T UN C0NN4RD', 'espèce de c o n n a r d', 'putain!!', 'va te faire foutre']) assert.equal(check(am, bad)?.rule, 'insults', bad);
  assert.equal(normalize('Héééé  ÇA va?'), 'hee ca va');
  assert.equal(findWord('un mot secret ici', ['secret']), 'secret');
  assert.equal(findWord('secrets', ['secret']), null);
});

test('AutoMod : mots interdits personnalisés', () => {
  const am = createAutomod(); const c = cfg(); c.bannedWords = ['gamma ray'];
  assert.equal(check(am, 'regardez le Gamma  Ray', c)?.rule, 'words');
  assert.equal(check(am, 'rien à signaler', c), null);
});

test('AutoMod : liens suspects, invitations, domaines autorisés', () => {
  const am = createAutomod(); const c = cfg();
  assert.equal(check(am, 'ma chaîne : https://youtube.com/watch?v=1', c), null);
  assert.equal(check(am, 'clique https://bit.ly/abc', c)?.rule, 'links');
  assert.equal(check(am, 'http://192.168.0.1/x', c)?.rule, 'links');
  assert.equal(check(am, 'https://disc0rd-nitro.com/gift', c)?.rule, 'links');
  assert.equal(check(am, 'https://discord.com/channels/1/2', c), null, 'liens officiels autorisés');
  assert.equal(check(am, 'https://user:pw@example.com', c)?.rule, 'links');
  assert.equal(check(am, 'rejoins discord.gg/abcdef', c)?.rule, 'invites');
  assert.equal(check(am, 'https://discord.com/invite/abcdef', c)?.rule, 'invites');
  c.allowedDomains = ['bit.ly']; assert.equal(check(am, 'https://bit.ly/abc', c), null);
  c.blockAllLinks = true; assert.equal(check(am, 'https://exemple.org/page', c)?.rule, 'links');
  assert.equal(suspiciousLink('rien ici', c), null);
});

test('AutoMod : publicité, mentions, caractères abusifs, flood', () => {
  const am = createAutomod(); const c = cfg();
  assert.equal(check(am, 'FREE NITRO ici !', c)?.rule, 'advertising');
  assert.equal(check(am, 'rejoins mon serveur discord', c)?.rule, 'advertising');
  assert.equal(check(am, 'salut', c, { mentions: 9 })?.rule, 'mentions');
  assert.equal(check(am, 'salut', c, { mentions: 5 }), null);
  assert.equal(check(am, 'BONJOUR TOUT LE MONDE ICI', c)?.rule, 'chars');
  assert.equal(check(am, 'OK', c), null, 'trop court pour juger les majuscules');
  assert.equal(check(am, 'heyyyyyyyyyyyyyyyyyyy', c)?.rule, 'chars');
  assert.equal(check(am, 'x'.repeat(10) + ' ' + 'mot '.repeat(500), c)?.rule, 'flood');
  assert.equal(check(am, 'a\n'.repeat(20) + 'fin', c)?.rule, 'flood');
});

test('AutoMod : spam et répétitions dans une fenêtre glissante', () => {
  const am = createAutomod(); const c = cfg();
  const t = 5_000_000;
  for (let i = 0; i < 4; i += 1) assert.equal(check(am, `message ${i}`, c, { userId: 'spammer', now: t + i * 500 }), null);
  assert.equal(check(am, 'message 4', c, { userId: 'spammer', now: t + 2000 })?.rule, 'spam');
  assert.equal(check(am, 'tranquille', c, { userId: 'spammer', now: t + 60_000 })?.rule, undefined, 'la fenêtre a expiré');
  const r = createAutomod();
  assert.equal(check(r, 'achetez ici', c, { userId: 'rep', now: t }), null);
  assert.equal(check(r, 'achetez ici', c, { userId: 'rep', now: t + 12_000 }), null);
  assert.equal(check(r, 'Achetez ici!', c, { userId: 'rep', now: t + 24_000 })?.rule, 'repeats');
});

test('AutoMod : règles désactivables, AutoMod global, action la plus sévère retenue', () => {
  const am = createAutomod(); const c = cfg();
  c.rules.insults.enabled = false;
  assert.equal(check(am, 'connard', c), null);
  c.rules.insults.enabled = true; c.enabled = false;
  assert.equal(check(am, 'connard', c), null);
  c.enabled = true; c.rules.insults.action = 'report'; c.rules.links.action = 'ban';
  const v = check(am, 'connard https://bit.ly/x', c);
  assert.equal(v.rule, 'links'); assert.equal(v.action, 'ban'); assert.deepEqual(v.all.sort(), ['insults', 'links']);
});

// ── Dossier de sanctions ─────────────────────────────────────────────────────
test('avertissements : seuils automatiques, expiration, retrait', async () => {
  const ctx = await makeCtx();
  const w = (n) => ctx.moderation.warn(G, { userId: B, moderatorId: A, reason: `raison ${n}` });
  assert.equal((await w(1)).escalation, null);
  assert.equal((await w(2)).escalation, null);
  const third = await w(3);
  assert.equal(third.count, 3); assert.equal(third.escalation.action, 'timeout'); assert.equal(third.escalation.durationMs, 3_600_000);
  assert.equal((await w(4)).escalation, null);
  assert.equal((await w(5)).escalation.action, 'kick');
  await w(6);
  assert.equal((await w(7)).escalation.action, 'ban');

  const un = await ctx.moderation.unwarn(G, A, { userId: B });
  assert.equal(un.remaining, 6);
  await assert.rejects(ctx.moderation.unwarn(G, A, { caseId: un.case.id }), /déjà retiré/);
  await ctx.moderation.record(G, { userId: B, action: 'kick', moderatorId: A });
  const kickCase = (await ctx.moderation.cases(G, B)).rows[0];
  await assert.rejects(ctx.moderation.unwarn(G, A, { caseId: kickCase.id }), /pas un avertissement/);
  await assert.rejects(ctx.moderation.unwarn(G, A, { caseId: 9999 }), /introuvable/);
  await assert.rejects(ctx.moderation.unwarn(G, A, {}), /Indique/);
  await assert.rejects(ctx.moderation.unwarn(G, A, { userId: 'nobody' }), /aucun avertissement/);

  ctx.advance(31 * DAY);
  assert.equal(await ctx.moderation.activeWarnCount(G, B), 0, 'avertissements expirés après 30 jours');
  assert.equal((await ctx.moderation.cases(G, B, { warnsOnly: true })).total, 7, 'mais conservés au dossier');
});

test('bannissements temporaires : échéance détectée et traitée par le planificateur', async () => {
  const { ctx, guild, mod, bob } = await setup();
  await actions.sanction(ctx, guild, { action: 'ban', user: bob.user, member: bob, moderator: mod.user, reason: 'test', durationMs: 2 * H });
  const events = [];
  const sched = createScheduler(ctx, { onEvent: async (g, e) => events.push(...e) });
  await sched.runGuild(G);
  assert.equal(events.filter((e) => e.type === 'unban_due').length, 0);
  ctx.advance(3 * H);
  await sched.runGuild(G);
  assert.equal(events.filter((e) => e.type === 'unban_due').length, 1);
  await sched.runGuild(G);
  assert.equal(events.filter((e) => e.type === 'unban_due').length, 1, 'une seule fois');
  const log = await ctx.moderation.cases(G, B, {}); // la page par défaut n'affiche que les avertissements si demandé
  assert.ok(log.rows.some((c) => c.action === 'unban'));
});

// ── Sanctions Discord ────────────────────────────────────────────────────────
test('sanctions : appels Discord, dossier, message privé, journal', async () => {
  const { ctx, guild, logCh, mod, bob } = await setup();
  const r = await actions.sanction(ctx, guild, { action: 'timeout', member: bob, moderator: mod.user, reason: 'calme-toi', durationMs: 600_000 });
  assert.deepEqual(call(guild, 'timeout')[0].slice(1, 4), [B, 600_000, 'calme-toi — u_userA#0001']);
  assert.equal(r.case.action, 'timeout'); assert.equal(r.notified, true);
  assert.ok(call(guild, 'dm').length === 1);
  assert.equal(guild.sent.filter((m) => m.channel === 'logch').length, 1);
  assert.ok(r.case.expires_at > ctx.now());
  await actions.sanction(ctx, guild, { action: 'untimeout', member: bob, moderator: mod.user });
  assert.equal((await ctx.db.get(`SELECT active FROM mod_cases WHERE id = ?`, [r.case.id])).active, 0);
  await actions.sanction(ctx, guild, { action: 'ban', user: { id: 'gone', username: 'gone' }, moderator: mod.user, reason: 'ancien membre', deleteDays: 9 });
  assert.equal(call(guild, 'ban')[0][3], 7 * 86400, 'suppression de messages bornée à 7 jours');
  assert.equal(logCh.id, 'logch');
  await assert.rejects(actions.sanction(ctx, guild, { action: 'timeout', member: bob, durationMs: 40 * DAY }), /28 jours/);
  await assert.rejects(actions.sanction(ctx, guild, { action: 'kick', user: { id: 'x' } }), /pas sur le serveur/);
});

test('sanctions : permission Discord manquante → message clair, rien d\'enregistré', async () => {
  const { ctx, guild, bob, mod } = await setup();
  guild.fail('kick');
  await assert.rejects(actions.sanction(ctx, guild, { action: 'kick', member: bob, moderator: mod.user }), /permission/);
  assert.equal((await ctx.moderation.cases(G, B)).total, 0);
  guild.fail('timeout');
  await assert.rejects(actions.sanction(ctx, guild, { action: 'timeout', member: bob, durationMs: 60_000 }), /permission/);
});

test('sanctions : messages privés fermés tolérés', async () => {
  const { ctx, guild, mod } = await setup();
  const shy = guild.makeMember('shy', { pos: 1, dmFails: true });
  const r = await actions.sanction(ctx, guild, { action: 'kick', member: shy, moderator: mod.user, reason: 'x' });
  assert.equal(r.notified, false); assert.equal(r.case.action, 'kick');
  await ctx.settings.set(G, 'moderation.dmOnSanction', 'non');
  const r2 = await actions.sanction(ctx, guild, { action: 'kick', member: guild.makeMember('z', {}), moderator: mod.user });
  assert.equal(r2.notified, false); assert.equal(call(guild, 'dm').length, 0);
});

test('hiérarchie des rôles : propriétaire, soi-même, bot, rôles supérieurs', async () => {
  const { guild, mod, bob } = await setup();
  const boss = guild.makeMember('boss', { pos: 30 });
  const peer = guild.makeMember('peer', { pos: 20 });
  const high = guild.makeMember('high', { pos: 60 });
  const modMember = guild.makeMember('m2', { pos: 20 });
  assert.doesNotThrow(() => actions.assertCanAct({ guild, actor: modMember, target: bob }));
  assert.throws(() => actions.assertCanAct({ guild, actor: modMember, target: boss }), /supérieur ou égal au tien/);
  assert.throws(() => actions.assertCanAct({ guild, actor: modMember, target: peer }), /supérieur ou égal au tien/);
  assert.throws(() => actions.assertCanAct({ guild, actor: modMember, target: modMember }), /toi-même/);
  assert.throws(() => actions.assertCanAct({ guild, actor: mod, target: guild.owner }), /propriétaire/);
  assert.throws(() => actions.assertCanAct({ guild, actor: guild.owner, target: high }), /supérieur ou égal au mien/);
  assert.throws(() => actions.assertCanAct({ guild, actor: modMember, userId: 'botid' }), /moi-même/);
  assert.doesNotThrow(() => actions.assertCanAct({ guild, actor: modMember, userId: 'gone' }), 'ban d\'un ancien membre');
});

// ── Commandes ────────────────────────────────────────────────────────────────
test('commandes : réservées aux modérateurs', async () => {
  const { ctx, guild } = await setup();
  const nobody = guild.makeMember('nobody', { pos: 5 });
  for (const [name, sub, options] of [['ban', null, { user: B }], ['kick', null, { user: B }], ['timeout', null, { user: B, duration: '10m' }], ['warn', null, { user: B, reason: 'x' }],
    ['clear', null, { amount: 5 }], ['lock', null, {}], ['role', null, { user: B, role: { id: 'r' }, action: 'add' }]]) {
    await assert.rejects(run(ctx, name, { user: 'nobody', guild, actor: nobody, channel: guild.makeChannel(`c-${name}`), options }), /permission/, name);
  }
  // un rôle modérateur configuré suffit
  await ctx.settings.set(G, 'roles.modRoleIds', '33333333333333333');
  const helper = guild.makeMember('helper', { pos: 20, roleIds: ['33333333333333333'] });
  const i = await run(ctx, 'warn', { user: 'helper', guild, actor: helper, options: { user: B, reason: 'test' } });
  assert.match(i.text(), /Avertissement enregistré/);
  // la permission Discord correspondante aussi
  const withPerm = guild.makeMember('wp', { pos: 20 });
  const j = await run(ctx, 'kick', { user: 'wp', guild, actor: withPerm, perms: [P.kick], options: { user: B } });
  assert.match(j.text(), /expulsé/);
});

test('/ban, /kick, /timeout, /untimeout', async () => {
  const { ctx, guild, mod, bob } = await setup();
  const base = { user: A, guild, actor: mod };
  const t = await run(ctx, 'timeout', { ...base, options: { user: B, duration: '2h', reason: 'bruit' } });
  assert.match(t.text(), /2 h/); assert.equal(call(guild, 'timeout')[0][2], 7_200_000);
  assert.match((await run(ctx, 'untimeout', { ...base, options: { user: B } })).text(), /Sourdine levée/);
  await assert.rejects(run(ctx, 'untimeout', { ...base, options: { user: B } }), /pas en sourdine/);
  await assert.rejects(run(ctx, 'timeout', { ...base, options: { user: B, duration: '30j' } }), /longue/);
  await assert.rejects(run(ctx, 'timeout', { ...base, options: { user: B, duration: 'xx' } }), /invalide/);
  assert.match((await run(ctx, 'kick', { ...base, options: { user: B, reason: 'hors-sujet' } })).text(), /expulsé/);
  assert.equal(call(guild, 'kick').length, 1);
  const b = await run(ctx, 'ban', { ...base, options: { user: B, reason: 'spam', duration: '7j', delete_days: 1 } });
  assert.match(b.text(), /banni/);
  assert.equal(call(guild, 'ban')[0][3], 86_400);
  const cs = await ctx.db.get(`SELECT * FROM mod_cases WHERE action = 'ban'`);
  assert.equal(cs.duration_ms, 7 * DAY);
  await assert.rejects(run(ctx, 'ban', { ...base, options: { user: A } }), /toi-même|propriétaire|supérieur/);
  await assert.rejects(run(ctx, 'ban', { ...base, options: { user: 'owner' } }), /propriétaire/);
  const cancelled = await run(ctx, 'ban', { ...base, click: 'no', options: { user: B } });
  assert.match(cancelled.text(), /annulée/);
  assert.equal(call(guild, 'ban').length, 1, 'annulation : aucun bannissement');
  void bob;
});

test('/warn : escalade automatique, /unwarn, /warnings', async () => {
  const { ctx, guild, mod } = await setup();
  const base = { user: A, guild, actor: mod };
  for (let i = 1; i <= 2; i += 1) assert.match((await run(ctx, 'warn', { ...base, options: { user: B, reason: `faute ${i}` } })).text(), new RegExp(`${i}\\*\\* avertissement`));
  const third = await run(ctx, 'warn', { ...base, options: { user: B, reason: 'faute 3' } });
  assert.match(third.text(), /Sanction automatique appliquée/);
  assert.equal(call(guild, 'timeout').length, 1, 'sourdine automatique au 3e avertissement');
  assert.equal(call(guild, 'timeout')[0][2], 3_600_000);

  const w = await run(ctx, 'warnings', { ...base, options: { user: B } });
  assert.match(w.text(), /faute 3/);
  const all = await run(ctx, 'warnings', { ...base, options: { user: B, all: true } });
  assert.match(all.text(), /Sourdine/);
  assert.match((await run(ctx, 'unwarn', { ...base, options: { user: B } })).text(), /retiré/);
  assert.match((await run(ctx, 'unwarn', { ...base, options: { case: 1 } })).text(), /retiré/);
  await assert.rejects(run(ctx, 'unwarn', { ...base, options: {} }), /Indique/);
  assert.equal(await ctx.moderation.activeWarnCount(G, B), 1);
});

test('/warn : l\'escalade échoue proprement si le bot manque de droits', async () => {
  const { ctx, guild, mod } = await setup();
  await ctx.settings.set(G, 'moderation.warnTimeoutAt', '1');
  guild.fail('timeout');
  const i = await run(ctx, 'warn', { user: A, guild, actor: mod, options: { user: B, reason: 'test' } });
  assert.match(i.text(), /Sanction automatique impossible/);
  assert.equal(await ctx.moderation.activeWarnCount(G, B), 1, 'l\'avertissement reste enregistré');
});

test('/clear, /purge', async () => {
  const { ctx, guild, mod } = await setup();
  const ch = guild.makeChannel('work');
  ch.msgs.push(...[{ author: { id: B, bot: false }, content: 'salut' }, { author: { id: 'bot2', bot: true }, content: 'beep' },
    { author: { id: B, bot: false }, content: 'voir https://x.fr' }, { author: { id: 'c', bot: false }, content: 'autre' }]);
  const base = { user: A, guild, actor: mod, channel: ch };
  const c = await run(ctx, 'clear', { ...base, options: { amount: 3 } });
  assert.match(c.text(), /3 message/);
  const p = await run(ctx, 'purge', { ...base, options: { amount: 10, user: B } });
  assert.match(p.text(), /2 message/);
  assert.deepEqual(call(guild, 'bulkDelete').map((x) => x[2]), [3, 2]);
  assert.match((await run(ctx, 'purge', { ...base, options: { amount: 10, filter: 'bots' } })).text(), /1 message/);
  assert.match((await run(ctx, 'purge', { ...base, options: { amount: 10, filter: 'links' } })).text(), /1 message/);
  assert.match((await run(ctx, 'purge', { ...base, options: { amount: 10, text: 'AUTRE' } })).text(), /1 message/);
  assert.match((await run(ctx, 'purge', { ...base, options: { amount: 10, text: 'introuvable' } })).text(), /0 message/);
  await assert.rejects(run(ctx, 'purge', { ...base, options: { amount: 10 } }), /critère/);
  guild.fail('bulkDelete');
  await assert.rejects(run(ctx, 'clear', { ...base, options: { amount: 3 } }), /permission/);
});

test('/lock, /unlock, /slowmode, /nickname, /role', async () => {
  const { ctx, guild, mod, bob } = await setup();
  const ch = guild.makeChannel('news');
  const base = { user: A, guild, actor: mod, channel: ch };
  assert.match((await run(ctx, 'lock', { ...base, options: { reason: 'raid' } })).text(), /verrouillé/);
  assert.equal(call(guild, 'overwrite')[0][2].SendMessages, false);
  assert.match((await run(ctx, 'unlock', { ...base, options: { channel: ch } })).text(), /nouveau ouvert/);
  assert.equal(call(guild, 'overwrite')[1][2].SendMessages, null);
  assert.match((await run(ctx, 'slowmode', { ...base, options: { seconds: 30 } })).text(), /30 s/);
  assert.match((await run(ctx, 'slowmode', { ...base, options: { seconds: 0 } })).text(), /désactivé/);
  assert.deepEqual(call(guild, 'slowmode').map((x) => x[2]), [30, 0]);
  assert.match((await run(ctx, 'nickname', { ...base, options: { user: B, nickname: 'Bobby' } })).text(), /Bobby/);
  assert.equal(call(guild, 'nickname')[0][2], 'Bobby');
  assert.match((await run(ctx, 'nickname', { ...base, options: { user: B } })).text(), /réinitialisé/);

  const vip = { id: 'role-vip', position: 5, managed: false };
  assert.match((await run(ctx, 'role', { ...base, options: { user: B, role: vip, action: 'add' } })).text(), /Ajout/);
  assert.match((await run(ctx, 'role', { ...base, options: { user: B, role: vip, action: 'remove' } })).text(), /Retrait/);
  assert.deepEqual(call(guild, 'roleAdd')[0].slice(1, 3), [B, 'role-vip']);
  await assert.rejects(run(ctx, 'role', { ...base, options: { user: B, role: { id: 'r2', position: 25 }, action: 'add' } }), /supérieur ou égal à ton/);
  await assert.rejects(run(ctx, 'role', { ...base, options: { user: B, role: { id: 'r3', position: 3, managed: true }, action: 'add' } }), /intégration/);
  await assert.rejects(run(ctx, 'role', { ...base, options: { user: B, role: { id: G, position: 0 }, action: 'add' } }), /everyone/);
  const lowBot = makeGuild({ botPos: 4 }); const m2 = lowBot.makeMember(A, { pos: 20, perms: ['Administrator'] }); lowBot.makeMember(B, { pos: 1 });
  await assert.rejects(run(ctx, 'role', { user: A, guild: lowBot, actor: m2, options: { user: B, role: vip, action: 'add' } }), /au mien/);
  void bob;
});

test('/automod : configuration complète', async () => {
  const { ctx } = await setup();
  const adm = { user: A, admin: true };
  await assert.rejects(run(ctx, 'automod', { user: A, sub: 'status' }), /administrateurs/);
  const st = await run(ctx, 'automod', { ...adm, sub: 'status' });
  assert.match(st.text(), /Insultes/); assert.match(st.text(), /Anti-raid/);
  assert.match((await run(ctx, 'automod', { ...adm, sub: 'rule', options: { rule: 'spam', enabled: false, action: 'ban' } })).text(), /désactivée/);
  const s = (await ctx.settings.get(G)).automod.rules.spam;
  assert.equal(s.enabled, false); assert.equal(s.action, 'ban');
  await assert.rejects(run(ctx, 'automod', { ...adm, sub: 'rule', options: { rule: 'spam' } }), /enabled/);
  await run(ctx, 'automod', { ...adm, sub: 'word-add', options: { word: 'Zut Alors' } });
  await run(ctx, 'automod', { ...adm, sub: 'word-add', options: { word: 'gros mot' } });
  assert.match((await run(ctx, 'automod', { ...adm, sub: 'word-list' })).text(), /zut alors/);
  await run(ctx, 'automod', { ...adm, sub: 'word-remove', options: { word: 'zut alors' } });
  assert.deepEqual((await ctx.settings.get(G)).automod.bannedWords, ['gros mot']);
  await assert.rejects(run(ctx, 'automod', { ...adm, sub: 'word-add', options: { word: 'a,b' } }), /Un seul/);
  await run(ctx, 'automod', { ...adm, sub: 'domain', options: { action: 'add', domain: 'https://www.YouTube.com/watch' } });
  assert.deepEqual((await ctx.settings.get(G)).automod.allowedDomains, ['youtube.com']);
  await assert.rejects(run(ctx, 'automod', { ...adm, sub: 'domain', options: { action: 'add', domain: 'pas un domaine' } }), /invalide/);
  await run(ctx, 'automod', { ...adm, sub: 'exempt-role', options: { action: 'add', role: '44444444444444444' } });
  await run(ctx, 'automod', { ...adm, sub: 'exempt-channel', options: { action: 'add', channel: '55555555555555555' } });
  const a = (await ctx.settings.get(G)).automod;
  assert.deepEqual([a.exemptRoleIds, a.exemptChannelIds], [['44444444444444444'], ['55555555555555555']]);
  await run(ctx, 'automod', { ...adm, sub: 'exempt-role', options: { action: 'remove', role: '44444444444444444' } });
  assert.deepEqual((await ctx.settings.get(G)).automod.exemptRoleIds, []);
  await run(ctx, 'automod', { ...adm, sub: 'log-channel', options: { channel: '66666666666666666' } });
  assert.equal((await ctx.settings.get(G)).channels.modLogChannelId, '66666666666666666');
  await run(ctx, 'automod', { ...adm, sub: 'toggle', options: { enabled: false } });
  assert.equal((await ctx.settings.get(G)).automod.enabled, false);
  const off = await run(ctx, 'automod', { ...adm, sub: 'status' });
  assert.match(off.text(), /désactivé/);
});

// ── Événements (AutoMod en direct, anti-raid, anti-nuke) ─────────────────────
const msg = (guild, member, content, extra = {}) => ({ guild, author: member.user, member, content, channel: extra.channel ?? guild.channels.cache.get('chat'), channelId: 'chat',
  system: false, webhookId: null, mentions: { users: { size: extra.users ?? 0 }, roles: { size: 0 }, everyone: false }, deleted: false,
  async delete() { guild.calls.push(['msgDelete', member.id]); } });

test('AutoMod en direct : suppression, avertissement, sourdine, bannissement', async () => {
  const { ctx, guild, bob } = await setup();
  const r1 = await handlers.handleMessage(ctx, msg(guild, bob, 'regarde https://bit.ly/abc'));
  assert.equal(r1.rule, 'links'); assert.deepEqual(r1.done, ['delete']);
  assert.equal(call(guild, 'msgDelete').length, 1);

  const r2 = await handlers.handleMessage(ctx, msg(guild, bob, 'sale connard'));
  assert.deepEqual(r2.done, ['delete', 'warn']);
  assert.equal(await ctx.moderation.activeWarnCount(G, B), 1);
  assert.equal((await ctx.moderation.cases(G, B)).rows[0].auto, 1);

  await ctx.settings.set(G, 'automod.rules.mentions.action', 'timeout');
  const r3 = await handlers.handleMessage(ctx, msg(guild, bob, 'salut', { users: 9 }));
  assert.deepEqual(r3.done, ['delete', 'timeout']);
  assert.equal(call(guild, 'timeout')[0][2], 10 * 60_000);

  await ctx.settings.set(G, 'automod.rules.invites.action', 'ban');
  const r4 = await handlers.handleMessage(ctx, msg(guild, bob, 'discord.gg/pirate'));
  assert.deepEqual(r4.done, ['delete', 'ban']);
  assert.equal(call(guild, 'ban').length, 1);
});

test('AutoMod en direct : spam jusqu\'à la sourdine, rapport seul, exemptions', async () => {
  const { ctx, guild, bob, mod } = await setup();
  let last;
  for (let i = 0; i < 5; i += 1) last = await handlers.handleMessage(ctx, msg(guild, bob, `bla ${i}`));
  assert.equal(last.rule, 'spam'); assert.ok(last.done.includes('timeout'));

  await ctx.settings.set(G, 'automod.rules.links.action', 'report');
  const carl = guild.makeMember('carl', { pos: 1 });
  const rep = await handlers.handleMessage(ctx, msg(guild, carl, 'https://bit.ly/zz'));
  assert.deepEqual(rep.done, ['report']);
  assert.equal(call(guild, 'msgDelete').filter((c) => c[1] === 'carl').length, 0, 'rapport seul : pas de suppression');

  assert.equal(await handlers.handleMessage(ctx, msg(guild, mod, 'sale connard')), null, 'administrateur exempté');
  await ctx.settings.set(G, 'automod.exemptRoleIds', '77777777777777777');
  const vip = guild.makeMember('vip', { pos: 1, roleIds: ['77777777777777777'] });
  assert.equal(await handlers.handleMessage(ctx, msg(guild, vip, 'sale connard')), null, 'rôle exempté');
  const quiet = guild.makeChannel('88888888888888888');
  await ctx.settings.set(G, 'automod.exemptChannelIds', '88888888888888888');
  assert.equal(await handlers.handleMessage(ctx, { ...msg(guild, bob, 'sale connard', { channel: quiet }), channelId: '88888888888888888' }), null, 'salon exempté');
});

test('AutoMod en direct : bots, modules et AutoMod désactivés, droits manquants', async () => {
  const { ctx, guild, bob } = await setup();
  const botMember = guild.makeMember('b0t', { bot: true });
  assert.equal(await handlers.handleMessage(ctx, msg(guild, botMember, 'connard')), null);
  assert.equal(await handlers.handleMessage(ctx, { ...msg(guild, bob, 'connard'), webhookId: 'w' }), null);
  assert.equal(await handlers.handleMessage(ctx, { ...msg(guild, bob, 'connard'), guild: null }), null);
  guild.fail('timeout');
  await ctx.settings.set(G, 'automod.rules.insults.action', 'timeout');
  const r = await handlers.handleMessage(ctx, msg(guild, bob, 'connard'));
  assert.ok(r.done.includes('delete') && !r.done.includes('timeout'), 'sanction impossible : le message est quand même supprimé');
  await ctx.settings.set(G, 'automod.enabled', 'non');
  assert.equal(await handlers.handleMessage(ctx, msg(guild, bob, 'connard')), null);
  await ctx.settings.set(G, 'automod.enabled', 'oui'); await ctx.settings.set(G, 'modules.moderation', 'non');
  assert.equal(await handlers.handleMessage(ctx, msg(guild, bob, 'connard')), null);
});

test('anti-raid : vague d\'arrivées détectée, arrivants sanctionnés, mode protection', async () => {
  const { ctx, guild } = await setup();
  const join = (id, extra = {}) => handlers.handleJoin(ctx, guild.makeMember(id, { pos: 1, ...extra }));
  for (let i = 0; i < 7; i += 1) assert.equal((await join(`j${i}`)).raid, null);
  const eighth = await join('j7');
  assert.equal(eighth.raid, 'started');
  assert.equal(call(guild, 'timeout').length, 8, 'les 8 arrivants sont mis en sourdine');
  assert.ok(guild.sent.some((m) => m.channel === 'logch' && JSON.stringify(m.embeds.map((e) => e.toJSON())).includes('Raid')));
  const ninth = await join('j8');
  assert.equal(ninth.raid, 'active');
  assert.equal(call(guild, 'timeout').length, 9);
  ctx.protection.endRaid(G);
  await ctx.settings.set(G, 'moderation.raidAction', 'log');
  await ctx.settings.set(G, 'moderation.raidJoinThreshold', '2');
  const before = call(guild, 'timeout').length;
  await join('k1'); await join('k2');
  assert.equal(call(guild, 'timeout').length, before, 'action « log » : aucune sanction');
});

test('comptes récents : journalisés ou sanctionnés selon le réglage', async () => {
  const { ctx, guild } = await setup();
  const fresh = guild.makeMember('fresh', { createdAt: Date.now() - 3600_000 });
  const r = await handlers.handleJoin(ctx, fresh);
  assert.equal(r.young, true);
  assert.equal(call(guild, 'kick').length, 0);
  await ctx.settings.set(G, 'moderation.youngAccountAction', 'kick');
  await handlers.handleJoin(ctx, guild.makeMember('fresh2', { createdAt: Date.now() - 3600_000 }));
  assert.equal(call(guild, 'kick').length, 1);
  await ctx.settings.set(G, 'moderation.minAccountAgeDays', '0');
  assert.equal((await handlers.handleJoin(ctx, guild.makeMember('fresh3', { createdAt: Date.now() }))).young, false);
  assert.equal(await handlers.handleJoin(ctx, guild.makeMember('robot', { bot: true })), null);
});

test('anti-suppression : 3 salons supprimés → rôles retirés ; propriétaire et bot exemptés', async () => {
  const { ctx, guild } = await setup();
  const evil = guild.makeMember('evil', { pos: 10 });
  const del = async (id, by = evil.user, age = 0) => {
    guild.auditEntries = [{ targetId: id, executor: by, createdTimestamp: ctx.now() - age }];
    return handlers.handleDestructive(ctx, guild, 'channel', id, `#${id}`);
  };
  assert.equal((await del('c1')).triggered, false);
  assert.equal((await del('c2')).triggered, false);
  const third = await del('c3');
  assert.equal(third.triggered, true); assert.equal(third.action, 'strip');
  assert.deepEqual(call(guild, 'roleSet')[0].slice(1, 2), ['evil']);
  assert.ok(guild.sent.some((m) => m.channel === 'logch'));
  assert.equal((await del('c4')).triggered, false, 'compteur remis à zéro après l\'action');

  assert.equal(await del('c9', guild.owner.user), null, 'propriétaire exempté');
  assert.equal(await del('c10', { id: 'botid' }), null, 'le bot lui-même est exempté');
  assert.equal(await del('c11', evil.user, 60_000), null, 'entrée d\'audit trop ancienne');
  await ctx.settings.set(G, 'moderation.nukeAction', 'ban');
  await del('d1');
  const ban = await del('d2');
  assert.equal(ban.result, 'banni'); assert.equal(call(guild, 'ban').length, 1);
  await ctx.settings.set(G, 'moderation.antinukeEnabled', 'non');
  assert.equal(await del('e1'), null);
  guild.fetchAuditLogs = async () => { throw new Error('Missing Access'); };
  await ctx.settings.set(G, 'moderation.antinukeEnabled', 'oui');
  assert.equal(await handlers.handleDestructive(ctx, guild, 'role', 'r', 'x'), null, 'sans accès au journal d\'audit : ignoré sans erreur');
});

test('statistiques de modération', async () => {
  const ctx = await makeCtx();
  await ctx.moderation.warn(G, { userId: B, moderatorId: A, reason: 'a' });
  await ctx.moderation.warn(G, { userId: B, moderatorId: null, reason: 'b', auto: true });
  await ctx.moderation.record(G, { userId: A, action: 'ban', moderatorId: B });
  const s = await ctx.moderation.stats(G);
  assert.equal(s.byAction.warn.n, 2); assert.equal(s.byAction.warn.auto, 1); assert.equal(s.byAction.ban.n, 1);
  assert.equal(s.topWarned[0].user_id, B);
});
