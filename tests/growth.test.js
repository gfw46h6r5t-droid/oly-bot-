'use strict';
require('./helpers/discordStub');
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeCtx, G, A, B, C } = require('./helpers/ctx');
const { makeInteraction } = require('./helpers/fakeInteraction');
const { loadCommands } = require('../src/systems/commandLoader');
const tracker = require('../src/growth/tracker');
const { buildPayload } = require('../src/greetings/greetings');

const commands = loadCommands();
const H = 3_600_000;
const DAY = 24 * H;
const LOG = '10000000000000020';
const BUMPCH = '10000000000000021';
const ROLE5 = '10000000000000030';

function world(ctx) {
  const invites = new Map([['abc', { code: 'abc', uses: 0, inviter: { id: A } }], ['xyz', { code: 'xyz', uses: 3, inviter: { id: B } }]]);
  const sent = [];
  const dms = [];
  const roleAdds = [];
  const channel = (id) => ({ id, send: async (p) => { sent.push({ id, ...p }); return { id: 'm' }; }, isTextBased: () => true });
  const members = new Map();
  const mk = (id) => {
    const m = { id, user: { id, bot: false, username: `u${id}`, createdTimestamp: ctx.now() - 100 * DAY }, roles: { cache: new Map(), add: async (r) => { roleAdds.push([id, r]); m.roles.cache.set(r, {}); } }, send: async (p) => { dms.push([id, p]); } };
    members.set(id, m);
    return m;
  };
  const guild = {
    id: G, name: 'Serveur', vanityURLCode: null,
    invites: { fetch: async () => new Map([...invites].map(([k, v]) => [k, { ...v }])) },
    channels: { fetch: async (id) => channel(id) },
    members: { fetch: async (id) => members.get(id) ?? null },
    roles: { cache: new Map([[ROLE5, { name: 'Recruteur' }]]) },
  };
  for (const id of [A, B, C]) mk(id);
  const join = (id, code, { age = 100 * DAY } = {}) => {
    if (code) invites.get(code).uses += 1;
    const m = members.get(id) ?? mk(id);
    m.user.createdTimestamp = ctx.now() - age;
    m.guild = guild;
    return m;
  };
  const client = { guilds: { cache: new Map([[G, guild]]) } };
  return { guild, invites, sent, dms, roleAdds, join, client, mk };
}

test('détection de l\'invitation utilisée, annonce, anti-triche (compte récent, retour, auto-invitation)', async () => {
  const ctx = await makeCtx();
  const w = world(ctx);
  await ctx.settings.set(G, 'invites.logChannelId', LOG);
  assert.equal(await tracker.loadGuild(w.guild), true);
  const r1 = await tracker.onJoin(ctx, w.join('n1', 'abc'));
  assert.deepEqual([r1.inviterId, r1.code, r1.fake, r1.rejoin, r1.invites], [A, 'abc', false, false, 1]);
  assert.match(w.sent.at(-1).content, /<@n1> a rejoint, invité par <@userA> \(\*\*1\*\* invitation\)/);
  const r2 = await tracker.onJoin(ctx, w.join('n2', 'abc', { age: 2 * DAY }));
  assert.equal(r2.fake, true);
  assert.match(w.sent.at(-1).content, /compte récent/);
  await tracker.onLeave(ctx, w.join('n1', null));
  assert.match(w.sent.at(-1).content, /est parti \(invité par <@userA>\)/);
  const r3 = await tracker.onJoin(ctx, w.join('n1', 'xyz'));
  assert.equal(r3.rejoin, true);
  const r4 = await tracker.onJoin(ctx, w.join(A, 'abc'));
  assert.equal(r4.inviterId, null, 'on ne s\'invite pas soi-même');
  const r5 = await tracker.onJoin(ctx, w.join('n9', null));
  assert.equal(r5.inviter, 'un lien inconnu');
  const c = await ctx.growth.counts(G, A);
  assert.deepEqual([c.valid, c.left, c.fake, c.total], [0, 1, 1, 0]);
});

test('invitation à usage unique supprimée juste après l\'arrivée', async () => {
  const ctx = await makeCtx();
  const w = world(ctx);
  w.invites.set('once', { code: 'once', uses: 0, inviter: { id: C } });
  await tracker.loadGuild(w.guild);
  tracker.onInviteDelete({ guild: w.guild, code: 'once' });
  w.invites.delete('once');
  const r = await tracker.onJoin(ctx, w.join('n1', null));
  assert.equal(r.inviterId, C);
});

test('validation après le délai : pièces, rôle de palier, message privé, rien si le membre est parti', async () => {
  const ctx = await makeCtx();
  const w = world(ctx);
  await tracker.loadGuild(w.guild);
  await ctx.growth.addReward(G, 2, ROLE5);
  await tracker.onJoin(ctx, w.join('n1', 'abc'));
  await tracker.onJoin(ctx, w.join('n2', 'abc'));
  await tracker.onJoin(ctx, w.join('n3', 'abc'));
  await tracker.onLeave(ctx, w.join('n3', null));
  const before = (await ctx.accounts.getAccount(G, A)).wallet;
  await tracker.tick(ctx, w.client);
  assert.equal((await ctx.accounts.getAccount(G, A)).wallet, before, 'pas avant 24 h');
  ctx.advance(25 * H);
  await tracker.tick(ctx, w.client);
  assert.equal((await ctx.accounts.getAccount(G, A)).wallet, before + 1000);
  assert.deepEqual(w.roleAdds, [[A, ROLE5]]);
  assert.equal(w.dms.filter(([id]) => id === A).length, 2);
  await tracker.tick(ctx, w.client);
  assert.equal((await ctx.accounts.getAccount(G, A)).wallet, before + 1000, 'payé une seule fois');
  const c = await ctx.growth.counts(G, A);
  assert.deepEqual([c.valid, c.left, c.pending, c.total], [2, 1, 0, 2]);
  await ctx.settings.set(G, 'invites.enabled', 'non');
  assert.deepEqual(await ctx.growth.payDue(G), []);
});

test('classement, bonus, remise à zéro, paliers', async () => {
  const ctx = await makeCtx();
  const w = world(ctx);
  await tracker.loadGuild(w.guild);
  await tracker.onJoin(ctx, w.join('n1', 'abc'));
  await tracker.onJoin(ctx, w.join('n2', 'xyz'));
  await tracker.onJoin(ctx, w.join('n3', 'xyz'));
  await ctx.growth.addBonus(G, C, 1);
  const top = (await ctx.growth.top(G)).map((r) => [r.id, r.n]);
  assert.deepEqual(top, [[B, 2], [A, 1], [C, 1]]);
  await ctx.growth.addBonus(G, A, -5);
  assert.equal((await ctx.growth.counts(G, A)).total, 0);
  await ctx.growth.resetUser(G, B);
  assert.equal((await ctx.growth.counts(G, B)).total, 0);
  await assert.rejects(ctx.growth.addReward(G, 0, ROLE5), /invalide/);
  await assert.rejects(ctx.growth.removeReward(G, 99), /Aucun palier/);
  assert.deepEqual(await ctx.growth.rolesFor(G, 1), []);
});

test('bump Disboard : détection, récompense, rappel à l\'échéance avec mention du rôle', async () => {
  const ctx = await makeCtx();
  const w = world(ctx);
  await ctx.settings.set(G, 'bump.reminderRoleId', ROLE5);
  const sentHere = [];
  const msg = (desc, user = B) => ({
    guild: w.guild, author: { id: tracker.DISBOARD_ID, bot: true }, channelId: BUMPCH, content: '',
    embeds: [{ description: desc }], interactionMetadata: user ? { user: { id: user } } : null,
    channel: { send: async (p) => { sentHere.push(p); } },
  });
  assert.equal(await tracker.onMessage(ctx, msg('Please wait another 1h before bumping')), null);
  const r = await tracker.onMessage(ctx, msg('Bump done! :thumbsup: Check it out on DISBOARD'));
  assert.equal(r.coins, 200);
  assert.equal((await ctx.accounts.getAccount(G, B)).wallet, 1200);
  assert.match(JSON.stringify(sentHere[0].embeds[0].toJSON()), /Merci <@userB>/);
  await tracker.tick(ctx, w.client);
  assert.equal(w.sent.length, 0, 'pas encore');
  ctx.advance(121 * 60_000);
  await tracker.tick(ctx, w.client);
  assert.equal(w.sent.length, 1);
  assert.equal(w.sent[0].id, BUMPCH);
  assert.match(w.sent[0].content, new RegExp(`<@&${ROLE5}>.*bump`, 'i'));
  await tracker.tick(ctx, w.client);
  assert.equal(w.sent.length, 1, 'un seul rappel');
  await tracker.onMessage(ctx, msg('Bump effectué !', null));
  assert.equal((await ctx.growth.bumpState(G)).total, 2);
  assert.equal((await ctx.growth.bumpTop(G))[0].n, 1);
});

test('variables {inviter} et {invites} dans le message de bienvenue', () => {
  const member = { id: 'n1', user: { id: 'n1', username: 'nouveau', createdTimestamp: 0 }, guild: { name: 'S', memberCount: 10 } };
  const p = buildPayload('welcome', { message: 'Bienvenue {user}, invité par {inviter} ({invites})', useEmbed: false }, member, Date.now(), { inviter: '<@userA>', invites: 3 });
  assert.equal(p.content, 'Bienvenue <@n1>, invité par <@userA> (3)');
});

test('/invites : info, top, who, rewards, bumps, admin', async () => {
  const ctx = await makeCtx();
  const w = world(ctx);
  await tracker.loadGuild(w.guild);
  await tracker.onJoin(ctx, w.join('n1', 'abc'));
  const run = async (sub, options = {}, admin = false) => {
    const i = makeInteraction(ctx, { user: A, sub, options, admin });
    await commands.get('invites').execute(i, ctx);
    return i;
  };
  assert.match((await run('info')).text(), /\*\*1\*\* invitation valide/);
  assert.match((await run('top')).text(), /<@userA> — \*\*1\*\*/);
  assert.match((await run('who', { user: 'n1' })).text(), /invité par <@userA>/);
  assert.match((await run('rewards')).text(), /500/);
  assert.match((await run('bumps')).text(), /Bumps Disboard/);
  await assert.rejects(run('bonus', { user: B, amount: 3 }), /administrateurs/);
  await run('bonus', { user: B, amount: 3 }, true);
  assert.equal((await ctx.growth.counts(G, B)).total, 3);
  await run('reward-add', { count: 5, role: { id: ROLE5 } }, true);
  assert.equal((await ctx.growth.listRewards(G)).length, 1);
  await run('reset', { user: B }, true);
  assert.equal((await ctx.growth.counts(G, B)).total, 0);
});
