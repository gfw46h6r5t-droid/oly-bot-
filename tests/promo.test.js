'use strict';
require('./helpers/discordStub');
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeCtx, G, A, B } = require('./helpers/ctx');
const promo = require('../src/growth/promo');
const tracker = require('../src/growth/tracker');

const ANN = '10000000000000040';

function fakeGuild({ canInvite = true, canRoles = true } = {}) {
  const roles = new Map();
  const invites = new Map();
  const sent = [];
  let n = 0;
  const channel = { id: ANN, send: async (p) => { sent.push(p); return { pin: async () => { p.pinned = true; } }; } };
  const guild = {
    id: G, name: 'Serveur',
    roles: { cache: roles, create: async ({ name, color, mentionable }) => { if (!canRoles) { const e = new Error('Missing Permissions'); e.code = 50013; throw e; } const r = { id: `1000000000000010${n++}`, name, color, mentionable }; roles.set(r.id, r); return r; } },
    invites: {
      fetch: async () => invites,
      create: async (ch, opts) => { if (!canInvite) { const e = new Error('Missing Permissions'); e.code = 50013; throw e; } const inv = { code: `perm${invites.size}`, ...opts }; invites.set(inv.code, inv); return inv; },
    },
    channels: { fetch: async () => channel },
  };
  return { guild, channel, sent, roles, invites };
}

test('/promo setup : lien permanent, paliers, rôle Bumpeur, bienvenue, classement, annonce épinglée', async () => {
  const ctx = await makeCtx();
  const w = fakeGuild();
  const { report, code } = await promo.setup(ctx, w.guild, w.channel);
  assert.equal(code, 'perm0');
  assert.equal(w.invites.get('perm0').maxAge, 0);
  assert.equal(w.invites.get('perm0').maxUses, 0);
  assert.ok(report.every((l) => l.startsWith('✅')), report.join('\n'));
  const tiers = await ctx.growth.listRewards(G);
  assert.deepEqual(tiers.map((t) => t.count), [3, 10, 25]);
  const cfg = await ctx.settings.get(G);
  assert.equal(cfg.promo.inviteCode, 'perm0');
  assert.ok(cfg.bump.reminderRoleId);
  assert.match(cfg.welcome.message, /\{inviter\}/);
  assert.equal(cfg.promo.weeklyChannelId, ANN);
  const ann = w.sent[0];
  assert.ok(ann.pinned);
  assert.match(JSON.stringify(ann.embeds[0].toJSON()), /discord\.gg\/perm0/);
  assert.equal(ann.components[0].components[0].data.customId, 'promo:bumper');
  assert.deepEqual(ann.allowedMentions, { parse: [] });

  // Deuxième passage : rien n'est dupliqué.
  const again = await promo.setup(ctx, w.guild, w.channel, { ping: true });
  assert.equal(again.code, 'perm0');
  assert.equal(w.roles.size, 4);
  assert.match(again.report.join('\n'), /déjà configuré/);
  assert.equal((await ctx.settings.get(G)).welcome.message.match(/\{inviter\}/g).length, 1);
  assert.equal(w.sent[1].content, '@everyone');
});

test('/promo setup : une permission manquante n\'empêche pas les autres étapes', async () => {
  const ctx = await makeCtx();
  const w = fakeGuild({ canInvite: false, canRoles: false });
  const { report } = await promo.setup(ctx, w.guild, w.channel);
  assert.match(report[0], /⚠️ Lien.*Créer une invitation/);
  assert.match(report[1], /⚠️ Rôles/);
  assert.match(report.at(-1), /✅ Annonce/);
});

test('classement du dimanche : une fois par semaine, prix au premier', async () => {
  const ctx = await makeCtx();
  const w = fakeGuild();
  await ctx.settings.set(G, 'promo.weeklyChannelId', ANN);
  ctx.clock.t = Date.parse('2026-12-19T12:00:00Z');
  await ctx.growth.recordJoin(G, { userId: 'n1', inviterId: A });
  await ctx.growth.recordJoin(G, { userId: 'n2', inviterId: A });
  await ctx.growth.recordJoin(G, { userId: 'n3', inviterId: B });
  assert.deepEqual((await ctx.growth.weeklyTop(G)).map((r) => [r.id, r.n]), [[A, 2], [B, 1]]);
  ctx.clock.t = Date.parse('2026-12-20T18:00:00Z'); // dimanche 19 h à Paris
  const client = { guilds: { cache: new Map([[G, w.guild]]) } };
  w.guild.members = { fetch: async () => null };
  const before = (await ctx.accounts.getAccount(G, A)).wallet;
  await tracker.tick(ctx, client);
  await tracker.tick(ctx, client);
  assert.equal(w.sent.length, 1, 'publié une seule fois');
  assert.match(JSON.stringify(w.sent[0].embeds[0].toJSON()), /🥇 <@userA> — \*\*2\*\* invitations/);
  assert.equal((await ctx.accounts.getAccount(G, A)).wallet, before + 5000 + 2 * 500, 'prix + 2 invitations validées');
  assert.equal(tracker.weeklySlot(Date.parse('2026-12-21T18:00:00Z')), null, 'lundi : rien');
});

test('bouton « Être prévenu des bumps » : ajoute puis retire le rôle', async () => {
  const ctx = await makeCtx();
  await ctx.settings.set(G, 'bump.reminderRoleId', '10000000000000050');
  const cache = new Map();
  const replies = [];
  const i = {
    guildId: G, customId: 'promo:bumper', isButton: () => true,
    member: { roles: { cache, add: async (r) => cache.set(r, {}), remove: async (r) => cache.delete(r) } },
    reply: async (p) => replies.push(p),
  };
  assert.ok(promo.isPromoComponent(i));
  await promo.toggleBumper(ctx, i);
  assert.ok(cache.has('10000000000000050'));
  await promo.toggleBumper(ctx, i);
  assert.equal(cache.size, 0);
  assert.match(JSON.stringify(replies.map((p) => p.embeds[0].toJSON())), /Rappels activés.*Rappels désactivés/);
});
