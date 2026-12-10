'use strict';
require('./helpers/discordStub');
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeCtx, G, A, B, C } = require('./helpers/ctx');
const { makeInteraction } = require('./helpers/fakeInteraction');
const { makeGuild } = require('./helpers/fakeGuild');
const { loadCommands } = require('../src/systems/commandLoader');
const { curve } = require('../src/levels/levels');
const handler = require('../src/levels/handler');
const messageCreate = require('../src/events/messageCreate');

const commands = loadCommands();
const CH = '12345678901234567';
const SPAM = '13345678901234567';
const R5 = '22345678901234567';
const R10 = '32345678901234567';
const BOOST = '42345678901234567';
const NOXP = '52345678901234567';

async function setup() {
  const ctx = await makeCtx();
  ctx.levelRng = () => 0; // XP minimal (15) pour des tests déterministes
  const guild = makeGuild();
  const ch = guild.makeChannel(CH);
  guild.makeChannel(SPAM);
  const admin = guild.makeMember('admin1', { pos: 20, perms: ['Administrator'] });
  const a = guild.makeMember(A);
  return { ctx, guild, ch, admin, a };
}
const msg = (guild, member, content = 'un message assez long', { channel = guild.channels.cache.get(CH), attachments = 0 } = {}) => ({
  id: `m${Math.random()}`, guild, member, author: member.user, content, channel, channelId: channel.id, attachments: { size: attachments },
  client: { user: { id: 'botid' } }, mentions: { users: { has: () => false } },
});
async function run(ctx, guild, member, name, sub, options = {}) {
  const i = makeInteraction(ctx, { guild, actor: member, user: member.id, sub, options });
  i.client.commands = commands;
  await commands.get(name).execute(i, ctx);
  return i;
}

test('courbe : seuils, niveau depuis l\'XP, progression', () => {
  assert.equal(curve.xpToNext(0), 100);
  assert.equal(curve.xpToNext(1), 155);
  assert.equal(curve.totalForLevel(0), 0);
  assert.equal(curve.totalForLevel(1), 100);
  assert.equal(curve.totalForLevel(2), 255);
  assert.equal(curve.levelOf(0), 0);
  assert.equal(curve.levelOf(99), 0);
  assert.equal(curve.levelOf(100), 1);
  assert.equal(curve.levelOf(254), 1);
  assert.equal(curve.levelOf(255), 2);
  assert.equal(curve.levelOf(Number.MAX_SAFE_INTEGER), curve.MAX_LEVEL);
  for (let l = 0; l < 50; l += 1) assert.equal(curve.levelOf(curve.totalForLevel(l)), l);
  assert.deepEqual(curve.progress(130), { level: 1, into: 30, need: 155, pct: 19 });
});

test('gain d\'XP : montant aléatoire borné, délai entre deux gains, compteur de messages', async () => {
  const { ctx } = await setup();
  const r1 = await ctx.levels.award(G, A);
  assert.equal(r1.gain, 15);
  assert.equal(await ctx.levels.award(G, A), null, 'délai de 60 s');
  ctx.advance(60_000);
  ctx.levelRng = () => 0.999;
  assert.equal((await ctx.levels.award(G, A)).gain, 25);
  const p = await ctx.levels.get(G, A);
  assert.equal(p.xp, 40); assert.equal(p.messages, 2);
  ctx.advance(60_000);
  assert.equal((await ctx.levels.award(G, A, { multiplier: 2 })).gain, 50);
  ctx.advance(60_000);
  assert.equal((await ctx.levels.award(G, A, { multiplier: 50 })).gain, 250, 'multiplicateur plafonné à 10');
  await ctx.settings.set(G, 'levels.cooldownSec', '0');
  assert.ok(await ctx.levels.award(G, A));
});

test('passage de niveau détecté, rang et classement', async () => {
  const { ctx } = await setup();
  await ctx.settings.set(G, 'levels.cooldownSec', '0');
  let up = null;
  for (let n = 0; n < 7 && !up; n += 1) { const r = await ctx.levels.award(G, A); if (r.leveled) up = r; }
  assert.deepEqual([up.oldLevel, up.level, up.xp], [0, 1, 105]);
  await ctx.levels.addXp(G, B, 1000);
  await ctx.levels.addXp(G, C, 50);
  assert.equal((await ctx.levels.get(G, B)).rank, 1);
  assert.equal((await ctx.levels.get(G, A)).rank, 2);
  assert.equal((await ctx.levels.get(G, 'nobody')).rank, null);
  const t = await ctx.levels.top(G, { size: 2 });
  assert.deepEqual(t.rows.map((r) => r.user_id), [B, A]);
  assert.equal(t.pages, 2); assert.equal(t.total, 3);
});

test('ajustements admin : ajout/retrait (jamais négatif), niveau fixé, remise à zéro', async () => {
  const { ctx } = await setup();
  assert.equal((await ctx.levels.addXp(G, A, 300)).level, 2);
  assert.equal((await ctx.levels.addXp(G, A, -1000)).xp, 0);
  await assert.rejects(ctx.levels.addXp(G, A, 0), /invalide/);
  const s = await ctx.levels.setLevel(G, A, 10);
  assert.equal(s.level, 10); assert.equal(s.xp, curve.totalForLevel(10));
  await assert.rejects(ctx.levels.setLevel(G, A, 999), /entre 0/);
  await ctx.levels.reset(G, A);
  assert.equal((await ctx.levels.get(G, A)).xp, 0);
});

test('récompenses : cumulées ou remplacées, limites', async () => {
  const { ctx } = await setup();
  await ctx.levels.addReward(G, 5, R5);
  await ctx.levels.addReward(G, 10, R10);
  assert.deepEqual(await ctx.levels.rewardsFor(G, 4), { add: [], remove: [R5, R10] });
  assert.deepEqual(await ctx.levels.rewardsFor(G, 7), { add: [R5], remove: [R10] });
  assert.deepEqual(await ctx.levels.rewardsFor(G, 12), { add: [R5, R10], remove: [] });
  assert.deepEqual(await ctx.levels.rewardsFor(G, 12, { stack: false }), { add: [R10], remove: [R5] });
  assert.deepEqual(await ctx.levels.rewardsFor(G, 6, { stack: false }), { add: [R5], remove: [R10] });
  await ctx.levels.addReward(G, 5, BOOST); // remplace le rôle du niveau 5
  assert.equal((await ctx.levels.listRewards(G))[0].role_id, BOOST);
  await assert.rejects(ctx.levels.addReward(G, 0, R5), /entre 1/);
  await ctx.levels.removeReward(G, 5);
  await assert.rejects(ctx.levels.removeReward(G, 5), /Aucune récompense/);
});

test('bonus : global × meilleur rôle × salon (le salon prime sur sa catégorie, malus possible)', async () => {
  const { ctx } = await setup();
  await ctx.levels.setBoost(G, 'role', BOOST, 2);
  await ctx.levels.setBoost(G, 'role', R5, 1.5);
  await ctx.levels.setBoost(G, 'channel', SPAM, 0.5);
  await ctx.levels.setBoost(G, 'channel', 'cat1', 3);
  assert.equal(await ctx.levels.multiplierFor(G, { roleIds: [], channelIds: [CH] }), 1);
  assert.equal(await ctx.levels.multiplierFor(G, { roleIds: [BOOST, R5], channelIds: [CH] }), 2);
  assert.equal(await ctx.levels.multiplierFor(G, { roleIds: [BOOST], channelIds: [SPAM, 'cat1'] }), 1);
  assert.equal(await ctx.levels.multiplierFor(G, { roleIds: [], channelIds: [CH, 'cat1'] }), 3);
  await ctx.settings.set(G, 'levels.xpMultiplier', '2');
  assert.equal(await ctx.levels.multiplierFor(G, { roleIds: [BOOST], channelIds: [CH, 'cat1'] }), 10, 'plafond');
  await assert.rejects(ctx.levels.setBoost(G, 'role', R5, 11), /Multiplicateur/);
  await ctx.levels.removeBoost(G, 'channel', SPAM);
  await assert.rejects(ctx.levels.removeBoost(G, 'channel', SPAM), /Aucun bonus/);
});

test('messages : filtres (bots, trop court, salons et rôles exclus, module coupé) ; image comptée', async () => {
  const { ctx, guild, a } = await setup();
  const bot = guild.makeMember('bot1', { bot: true });
  assert.equal(await handler.handleMessage(ctx, msg(guild, bot)), null);
  assert.equal(await handler.handleMessage(ctx, msg(guild, a, 'ok')), null);
  assert.ok(await handler.handleMessage(ctx, msg(guild, a, '', { attachments: 1 })));
  ctx.advance(60_000);
  await ctx.settings.set(G, 'levels.ignoredChannelIds', CH);
  assert.equal(await handler.handleMessage(ctx, msg(guild, a)), null);
  await ctx.settings.set(G, 'levels.ignoredChannelIds', 'aucun');
  const muted = guild.makeMember(B, { roleIds: [NOXP] });
  await ctx.settings.set(G, 'levels.ignoredRoleIds', NOXP);
  assert.equal(await handler.handleMessage(ctx, msg(guild, muted)), null);
  await ctx.settings.set(G, 'levels.enabled', 'non');
  assert.equal(await handler.handleMessage(ctx, msg(guild, a)), null);
  await ctx.settings.set(G, 'levels.enabled', 'oui');
  await ctx.settings.set(G, 'modules.levels', 'non');
  assert.equal(await handler.handleMessage(ctx, msg(guild, a)), null);
});

test('passage de niveau : rôle donné, argent versé, annonce dans le salon', async () => {
  const { ctx, guild, a } = await setup();
  await ctx.levels.addReward(G, 1, R5);
  await ctx.settings.set(G, 'levels.coinsPerLevel', '100');
  await ctx.levels.addXp(G, A, 95);
  const start = (await ctx.accounts.getAccount(G, A)).wallet;
  const r = await handler.handleMessage(ctx, msg(guild, a));
  assert.equal(r.level, 1);
  assert.deepEqual(r.levelUp.roles.added, [R5]);
  assert.ok(guild.calls.some((c) => c[0] === 'roleAdd' && c[2] === R5));
  assert.equal(r.levelUp.coins, 100);
  assert.equal((await ctx.accounts.getAccount(G, A)).wallet - start, 100);
  const ann = guild.sent.at(-1);
  assert.equal(ann.channel, CH);
  assert.match(ann.content, /<@userA> passe au niveau \*\*1\*\*/);
  assert.match(ann.content, /Nouveau rôle/);
  assert.deepEqual(ann.allowedMentions, { users: [A] });
});

test('passage de niveau : plusieurs niveaux d\'un coup, rôles remplacés, annonce dédiée / MP / aucune', async () => {
  const { ctx, guild, a } = await setup();
  await ctx.levels.addReward(G, 1, R5);
  await ctx.levels.addReward(G, 2, R10);
  await ctx.settings.set(G, 'levels.stackRoles', 'non');
  await ctx.settings.set(G, 'levels.coinsPerLevel', '10');
  a.roles.cache.set(R5, { id: R5 });
  const res = await handler.onLevelUp(ctx, guild, a, { oldLevel: 0, level: 2, xp: 300 }, null);
  assert.equal(res.coins, 30, '10×1 + 10×2');
  assert.deepEqual(res.roles, { added: [R10], removed: [R5] });
  assert.equal(res.announced, false, 'aucun salon courant');
  await ctx.settings.set(G, 'levels.announce', 'channel');
  await ctx.settings.set(G, 'levels.announceChannelId', SPAM);
  assert.ok((await handler.onLevelUp(ctx, guild, a, { oldLevel: 2, level: 3, xp: 500 })).announced);
  assert.equal(guild.sent.at(-1).channel, SPAM);
  await ctx.settings.set(G, 'levels.announce', 'dm');
  await handler.onLevelUp(ctx, guild, a, { oldLevel: 3, level: 4, xp: 800 });
  assert.ok(guild.calls.some((c) => c[0] === 'dm' && c[1] === A));
  await ctx.settings.set(G, 'levels.announce', 'off');
  const before = guild.sent.length;
  assert.equal((await handler.onLevelUp(ctx, guild, a, { oldLevel: 4, level: 5, xp: 1200 })).announced, false);
  assert.equal(guild.sent.length, before);
});

test('événement messageCreate : XP accordée, mais pas pour un message supprimé par l\'AutoMod', async () => {
  const { ctx, guild, a } = await setup();
  const client = { ctx };
  await messageCreate.execute({ ...msg(guild, a), delete: async () => {}, reply: async () => {} }, client);
  assert.equal((await ctx.levels.get(G, A)).xp, 15);
  ctx.advance(60_000);
  ctx.automod.check = () => ({ rule: 'spam', action: 'delete', reason: 'test' });
  await messageCreate.execute({ ...msg(guild, a), delete: async () => {}, reply: async () => {} }, client);
  assert.equal((await ctx.levels.get(G, A)).xp, 15);
});

test('/rank et /levels : affichage, prochaine récompense, classement paginé', async () => {
  const { ctx, guild, a } = await setup();
  await ctx.levels.addReward(G, 5, R5);
  await ctx.levels.setBoost(G, 'role', BOOST, 1.5);
  await ctx.levels.addXp(G, A, 130);
  await ctx.levels.addXp(G, B, 5000);
  const r = await run(ctx, guild, a, 'rank', null, {});
  const t = r.text();
  assert.match(t, /niveau 1/); assert.match(t, /19 %/); assert.match(t, /#2 sur 2/); assert.match(t, /niveau 5/);
  assert.match((await run(ctx, guild, a, 'rank', null, { user: B })).text(), /#1 sur 2/);
  const top = await run(ctx, guild, a, 'levels', 'top');
  assert.match(top.text(), /🥇 <@userB>/);
  const rw = await run(ctx, guild, a, 'levels', 'rewards');
  assert.match(rw.text(), /Niveau 5/); assert.match(rw.text(), /×1,5/);
});

test('/admin-levels : réservé aux admins, récompenses, bonus, XP, niveau, réglages, synchronisation', async () => {
  const { ctx, guild, admin, a } = await setup();
  await assert.rejects(run(ctx, guild, a, 'admin-levels', 'settings', {}), /administrateurs/);
  await run(ctx, guild, admin, 'admin-levels', 'reward-add', { level: 2, role: { id: R5 } });
  await assert.rejects(run(ctx, guild, admin, 'admin-levels', 'reward-add', { level: 3, role: { id: R10, managed: true } }), /ne peut pas/);
  await run(ctx, guild, admin, 'admin-levels', 'boost-role', { role: { id: BOOST }, multiplier: 2 });
  await run(ctx, guild, admin, 'admin-levels', 'boost-channel', { channel: { id: SPAM }, multiplier: 0.5 });
  assert.equal((await ctx.levels.listBoosts(G)).length, 2);
  await run(ctx, guild, admin, 'admin-levels', 'boost-remove', { channel: { id: SPAM } });
  await assert.rejects(run(ctx, guild, admin, 'admin-levels', 'boost-remove', {}), /rôle ou un salon/);
  const x = await run(ctx, guild, admin, 'admin-levels', 'xp', { user: A, amount: 300 });
  assert.match(x.text(), /niveau \*\*2\*\*/);
  assert.ok(guild.calls.some((c) => c[0] === 'roleAdd' && c[1] === A && c[2] === R5), 'rôle appliqué après ajustement');
  await run(ctx, guild, admin, 'admin-levels', 'set-level', { user: A, level: 7 });
  assert.equal((await ctx.levels.get(G, A)).level, 7);
  await run(ctx, guild, admin, 'admin-levels', 'reset', { user: A });
  assert.equal((await ctx.levels.get(G, A)).xp, 0);
  assert.ok(guild.calls.some((c) => c[0] === 'roleRemove' && c[1] === A && c[2] === R5), 'rôle retiré après remise à zéro');
  const s = await run(ctx, guild, admin, 'admin-levels', 'settings', { announce: 'channel', channel: { id: SPAM }, multiplier: 2, coins: 50, message: 'GG {user} niveau {level}' });
  assert.match(s.text(), /mis à jour/);
  const lv = (await ctx.settings.get(G)).levels;
  assert.deepEqual([lv.announce, lv.announceChannelId, lv.xpMultiplier, lv.coinsPerLevel, lv.announceMessage], ['channel', SPAM, 2, 50, 'GG {user} niveau {level}']);
  await ctx.levels.setLevel(G, A, 3);
  const sy = await run(ctx, guild, admin, 'admin-levels', 'sync', { user: A });
  assert.match(sy.text(), /Niveau 3/);
});
