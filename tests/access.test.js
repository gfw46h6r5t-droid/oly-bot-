'use strict';
require('./helpers/discordStub');
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeCtx, G, A } = require('./helpers/ctx');
const { makeInteraction } = require('./helpers/fakeInteraction');
const { loadCommands } = require('../src/systems/commandLoader');
const interactionCreate = require('../src/events/interactionCreate');
const guildMemberAdd = require('../src/events/guildMemberAdd');
const gate = require('../src/access/gate');
const C = require('../src/chat/commands');
const { bare } = require('../src/utils/names');

const commands = loadCommands();
const BASE = ['ViewChannel', 'SendMessages', 'ReadMessageHistory', 'AddReactions', 'UseApplicationCommands', 'CreatePublicThreads', 'CreatePrivateThreads', 'SendMessagesInThreads', 'EmbedLinks'];
const fail = (code) => Object.assign(new Error(`Discord ${code}`), { code });
/** Texte complet d'un message, y compris les boutons et menus imbriqués (avec ou sans la vraie librairie). */
const plain = (v) => (Array.isArray(v) ? v.map(plain) : v?.components?.length && typeof v.toJSON === 'function' ? { components: v.components.map(plain) } : typeof v?.toJSON === 'function' ? v.toJSON() : v);
const json = (x) => JSON.stringify(Array.isArray(x) ? plain(x) : { ...x, embeds: plain(x.embeds), components: plain(x.components) });

class Perms {
  constructor(list = []) { this.list = new Set(list); }
  has(f) { return this.list.has('Administrator') || this.list.has(f); }
  add(f) { return new Perms([...this.list, f]); }
  remove(f) { return new Perms([...this.list].filter((x) => x !== f)); }
}

/** Serveur simulé qui calcule la visibilité comme Discord : rôles, puis @everyone du salon, rôles du salon, membre. */
function world() {
  let n = 100;
  const id = () => `7000000000000${String(n++).padStart(5, '0')}`;
  const roles = new Map(); const channels = new Map(); const members = new Map();
  const log = []; const hooks = {}; // hooks[action] = (cible) => code d'erreur éventuel
  const act = (action, ...x) => { log.push([action, ...x]); const c = hooks[action]?.(...x); if (c) throw fail(c); };

  const addRole = ({ name, permissions = [], position = 1, managed = false, rid = id() }) => {
    const r = { id: rid, name, position, managed, permissions: new Perms(permissions),
      setPermissions: async (p) => { act('rolePerms', r.name); r.permissions = p; return r; } };
    roles.set(rid, r); return r;
  };
  const everyone = addRole({ name: '@everyone', permissions: BASE, position: 0, rid: G });

  const addMember = (uid, { roleIds = [], bot = false, joined = 0, position = 1 } = {}) => {
    const cache = new Map(roleIds.map((r) => [r, roles.get(r)]));
    const m = { id: uid, guild, joinedTimestamp: joined, user: { id: uid, bot, username: uid, displayAvatarURL: () => '' },
      roles: { cache, highest: { position },
        add: async (r) => { act('add', uid, r); cache.set(r, roles.get(r)); }, remove: async (r) => { act('remove', uid, r); cache.delete(r); } },
      get permissions() { return new Perms([everyone, ...cache.values()].flatMap((r) => [...r.permissions.list])); } };
    members.set(uid, m); return m;
  };
  const addChannel = ({ name, type = 0, parent = null, permissionOverwrites = [], messages = 0 }) => {
    const cache = new Map(permissionOverwrites.map((o) => [o.id, { id: o.id, allow: new Set(o.allow ?? []), deny: new Set(o.deny ?? []) }]));
    const posts = new Map(Array.from({ length: messages }, (_, i) => [`old${i}`, { id: `old${i}` }]));
    const c = { id: id(), name, type, parentId: parent, posts, isTextBased: () => type === 0,
      permissionOverwrites: { cache, edit: async (who, patch) => {
        act('overwrite', name);
        const o = cache.get(who.id) ?? { id: who.id, allow: new Set(), deny: new Set() };
        for (const [f, v] of Object.entries(patch)) { o.allow.delete(f); o.deny.delete(f); if (v === true) o.allow.add(f); if (v === false) o.deny.add(f); }
        cache.set(who.id, o);
      } },
      send: async (p) => { const m = { id: id(), payload: p, edit: async (x) => { m.payload = x; m.edits = (m.edits ?? 0) + 1; } }; posts.set(m.id, m); return m; },
      messages: { fetch: async (x) => { if (typeof x === 'object') return new Map([...posts].slice(0, x.limit)); const m = posts.get(x); if (!m) throw fail(10008); return m; } } };
    channels.set(c.id, c); return c;
  };
  const guild = { id: G, name: 'Test', ownerId: 'owner', client: { user: { id: 'botid' } },
    roles: { everyone, cache: roles, create: async (o) => { act('roleCreate', o.name); return addRole(o); } },
    channels: { cache: channels, fetch: async (x) => channels.get(x) ?? null, create: async (o) => { act('channelCreate', o.name); return addChannel(o); } },
    members: { cache: members, fetch: async (x) => (x ? members.get(x) : members) } };
  const botRole = addRole({ name: 'Oly', permissions: ['ManageChannels', 'ManageRoles', 'SendMessages', 'EmbedLinks'], position: 50, managed: true });
  guild.members.me = addMember('botid', { bot: true, roleIds: [botRole.id], position: 50 });

  const can = (m, c, flag) => {
    let ok = m.permissions.has(flag);
    if (m.permissions.has('Administrator')) return true;
    const o = c.permissionOverwrites.cache; const ev = o.get(G);
    if (ev?.deny.has(flag)) ok = false; if (ev?.allow.has(flag)) ok = true;
    const rs = [...m.roles.cache.keys()].map((r) => o.get(r)).filter(Boolean);
    if (rs.some((x) => x.deny.has(flag))) ok = false; if (rs.some((x) => x.allow.has(flag))) ok = true;
    const own = o.get(m.id); if (own?.deny.has(flag)) ok = false; if (own?.allow.has(flag)) ok = true;
    return ok;
  };
  const sees = (m) => [...channels.values()].filter((c) => can(m, c, 'ViewChannel')).map((c) => bare(c.name)).sort();
  const role = (name) => [...roles.values()].find((r) => bare(r.name) === bare(name));
  const channel = (name) => [...channels.values()].find((c) => bare(c.name) === bare(name));
  return { guild, roles, channels, members, log, hooks, addRole, addMember, addChannel, can, sees, role, channel };
}

const run = async (ctx, w, sub, options = {}, extra = {}) => {
  const i = makeInteraction(ctx, { user: A, admin: true, sub, options, guild: w.guild, ...extra });
  i.client.commands = commands; i.client.limited = extra.limited;
  await commands.get('access').execute(i, ctx);
  return i;
};
/** Clic d'un membre, en passant par le vrai routeur d'interactions du bot. */
const click = async (ctx, w, member, customId, values) => {
  const i = makeInteraction(ctx, { user: member.id, guild: w.guild, actor: member });
  Object.assign(i, { customId, values, isAutocomplete: () => false, deferUpdate: async () => { i.deferred = true; i.updated = true; }, isButton: () => !values, isStringSelectMenu: () => !!values, isChatInputCommand: () => false });
  await interactionCreate.execute(i, { ctx, commands });
  return i;
};
/** Serveur habituel : général, salon staff privé, un modérateur, un membre, un autre bot. */
function usual() {
  const w = world();
  const mod = w.addRole({ name: 'Modo', permissions: ['BanMembers'], position: 10 });
  w.addChannel({ name: 'général' });
  w.addChannel({ name: 'Vocal', type: 2 });
  w.addChannel({ name: 'staff', permissionOverwrites: [{ id: G, deny: ['ViewChannel'] }, { id: mod.id, allow: ['ViewChannel'] }] });
  return { w, mod, old: w.addMember('ancien'), modo: w.addMember('modo', { roleIds: [mod.id] }), other: w.addMember('disboard', { bot: true }) };
}

test('/access setup : le nouveau ne voit que règlement et rôles, entre après les deux étapes ; personne d\'autre ne perd l\'accès', async () => {
  const ctx = await makeCtx(); const { w, old, modo, other } = usual();
  const before = [old, modo, other].map((m) => w.sees(m));
  const i = await run(ctx, w, 'setup');
  assert.match(i.text(), /Accès activé/, i.text());

  [old, modo, other].forEach((m, k) => assert.deepEqual(w.sees(m), [...before[k], 'reglement', 'roles'].sort(), m.id));
  assert.ok(!w.sees(old).includes('staff')); assert.ok(w.sees(modo).includes('staff'));
  assert.ok(w.sees(w.guild.members.me).includes('general'), 'le bot voit toujours les salons');

  const neo = w.addMember('neo', { joined: ctx.now() });
  assert.deepEqual(w.sees(neo), ['reglement', 'roles']);
  for (const c of ['règlement', 'rôles']) {
    assert.ok(!w.can(neo, w.channel(c), 'SendMessages')); assert.ok(!w.can(neo, w.channel(c), 'UseApplicationCommands'));
    assert.ok(w.can(w.guild.members.me, w.channel(c), 'SendMessages'));
  }
  // Salon créé après coup : caché lui aussi.
  w.addChannel({ name: 'nouveau' }); assert.deepEqual(w.sees(neo), ['reglement', 'roles']);

  const gaming = w.role('Gaming'); const casino = w.role('Casino');
  let c = await click(ctx, w, neo, `access:role:${gaming.id}`);
  assert.match(c.text(), /Accepte d'abord le règlement/); assert.equal(neo.roles.cache.size, 0);
  c = await click(ctx, w, neo, 'access:accept');
  assert.match(c.text(), /un ou plusieurs rôles/); assert.match(json(c.last().components), /access:mine:/);
  assert.deepEqual(w.sees(neo), ['reglement', 'roles'], 'accepter ne suffit pas');
  c = await click(ctx, w, neo, `access:role:${gaming.id}`);
  assert.match(c.text(), /Bienvenue/); assert.ok(neo.roles.cache.has(gaming.id));
  assert.deepEqual(w.sees(neo), ['general', 'nouveau', 'reglement', 'roles', 'vocal']);
  // Plusieurs rôles à la fois, un clic de plus pour enlever ; l'accès reste, même sans aucun rôle.
  c = await click(ctx, w, neo, `access:role:${casino.id}`);
  assert.match(c.text(), /Rôle ajouté/); assert.ok(!c.updated);
  assert.ok(neo.roles.cache.has(casino.id) && neo.roles.cache.has(gaming.id));
  c = await click(ctx, w, neo, `access:mine:${gaming.id}`);
  assert.match(c.text(), /Rôle enlevé/); assert.ok(c.updated, 'panneau personnel mis à jour sur place');
  assert.match(json(c.last().components), /✓ 🎰 Casino/); assert.doesNotMatch(json(c.last().components), /✓ 🎮 Gaming/);
  assert.ok(neo.roles.cache.has(casino.id) && !neo.roles.cache.has(gaming.id));
  await click(ctx, w, neo, `access:mine:${casino.id}`);
  assert.ok(!neo.roles.cache.has(casino.id)); assert.ok(w.sees(neo).includes('general'));
  // Ancien menu déroulant encore affiché : il marche toujours.
  await click(ctx, w, neo, 'access:pick', [gaming.id]); assert.ok(neo.roles.cache.has(gaming.id));
});

test('/access setup relancé : aucun doublon, et un nouveau en attente ne passe pas', async () => {
  const ctx = await makeCtx(); const { w } = usual();
  await run(ctx, w, 'setup');
  const neo = w.addMember('neo', { joined: ctx.now() });
  const size = () => [w.roles.size, w.channels.size, w.channel('règlement').posts.size, w.channel('rôles').posts.size];
  const before = size();
  await run(ctx, w, 'setup');
  assert.deepEqual(size(), before); assert.deepEqual(w.sees(neo), ['reglement', 'roles']);
  // Menu supprimé à la main : republié.
  w.channel('rôles').posts.clear(); await run(ctx, w, 'setup'); assert.equal(w.channel('rôles').posts.size, 1);
});

test('salon et rôles existants réutilisés ; règlement déjà écrit conservé ; salon ouvert exprès refermé ; salon staff jamais ouvert', async () => {
  const ctx = await makeCtx(); const { w, old } = usual();
  const mine = w.addChannel({ name: '📜・règlement', messages: 2 });
  w.addChannel({ name: 'annonces', permissionOverwrites: [{ id: G, allow: ['ViewChannel'], deny: ['SendMessages'] }] });
  const priv = w.addChannel({ name: 'rôles', permissionOverwrites: [{ id: G, deny: ['ViewChannel'] }] });
  const fr = w.addRole({ name: 'Membre' }); const pc = w.addRole({ name: 'PC' });
  await run(ctx, w, 'setup', { role1: fr, role2: pc });
  assert.deepEqual((await gate.available(ctx, w.guild)).map((r) => r.name), ['Membre', 'PC']);
  assert.notEqual((await ctx.access.get(G)).member_role_id, fr.id, 'un rôle au choix n\'ouvre pas les salons');
  assert.equal(w.role('Gaming'), undefined);
  assert.equal(mine.posts.size, 3); assert.doesNotMatch(json([...mine.posts.values()].at(-1).payload), /Pas de spam/);
  const neo = w.addMember('neo', { joined: ctx.now() });
  assert.deepEqual(w.sees(neo), ['reglement', 'roles']);
  assert.ok(!w.can(neo, priv, 'ViewChannel')); assert.ok(w.sees(old).includes('annonces')); assert.ok(!w.can(old, w.channel('annonces'), 'SendMessages'));
});

test('échec en route : rien n\'est caché tant que les membres actuels n\'ont pas leur accès, puis reprise', async () => {
  const ctx = await makeCtx(); const { w, old, modo } = usual();
  w.hooks.add = (uid) => (uid === 'modo' ? 50013 : null);
  await assert.rejects(run(ctx, w, 'setup'), /Aucun salon n'a été caché/);
  assert.ok(!gate.isGated(w.guild)); assert.ok(w.sees(modo).includes('general'));
  w.hooks.add = (uid) => (uid === 'modo' ? 10007 : null); // parti entre-temps : on continue
  await run(ctx, w, 'setup');
  assert.ok(gate.isGated(w.guild)); assert.ok(w.sees(old).includes('general')); assert.equal([...w.roles.values()].filter((r) => bare(r.name) === 'membre').length, 1);
  const last = w.log.findLastIndex((x) => x[0] === 'rolePerms' && x[1] === '@everyone');
  assert.ok(w.log.findLastIndex((x) => x[0] === 'add') < last, 'les membres d\'abord, la fermeture ensuite');
});

test('sécurité : rôle de staff, rôle au-dessus du bot, intégration, non-admin, annulation, intent manquant', async () => {
  const ctx = await makeCtx(); const { w, mod } = usual(); const count = w.roles.size;
  await assert.rejects(run(ctx, w, 'setup', { role1: mod }), /droits de staff/);
  await assert.rejects(run(ctx, w, 'setup', { role1: w.guild.roles.everyone }), /everyone/);
  const high = w.addRole({ name: 'Haut', position: 60 }); const bot = w.addRole({ name: 'MEE6', managed: true });
  await assert.rejects(run(ctx, w, 'setup', { role1: high }), /au-dessus de mon rôle/);
  await assert.rejects(run(ctx, w, 'role-add', { role: bot }), /intégration/);
  await assert.rejects(run(ctx, w, 'setup', {}, { admin: false }), /administrateurs/);
  await assert.rejects(run(ctx, w, 'setup', {}, { limited: true }), /Server Members Intent/);
  await run(ctx, w, 'setup', {}, { click: 'no' });
  assert.equal(w.roles.size, count + 2); assert.ok(!gate.isGated(w.guild));
  // Un rôle au choix qui reçoit ensuite des droits de staff disparaît du menu et ne peut plus être pris.
  await run(ctx, w, 'setup');
  const gaming = w.role('Gaming'); gaming.permissions = gaming.permissions.add('BanMembers');
  const neo = w.addMember('neo', { joined: ctx.now() });
  await click(ctx, w, neo, 'access:accept');
  assert.match((await click(ctx, w, neo, `access:role:${gaming.id}`)).text(), /plus proposé/); assert.equal(neo.roles.cache.size, 0);
});

test('partir et revenir : le règlement est à accepter de nouveau ; plus aucun rôle proposé : accepter suffit', async () => {
  const ctx = await makeCtx(); const { w } = usual();
  await run(ctx, w, 'setup');
  const gaming = w.role('Gaming');
  w.addMember('neo', { joined: ctx.now() });
  await click(ctx, w, w.members.get('neo'), 'access:accept');
  ctx.advance(60_000);
  const back = w.addMember('neo', { joined: ctx.now() });
  assert.match((await click(ctx, w, back, `access:role:${gaming.id}`)).text(), /Accepte d'abord/);
  for (const r of await gate.available(ctx, w.guild)) w.roles.delete(r.id);
  assert.match((await click(ctx, w, back, 'access:accept')).text(), /Bienvenue/); assert.ok(w.sees(back).includes('general'));
});

test('/access role-add, role-remove, status, off, et bot ajouté plus tard', async () => {
  const ctx = await makeCtx(); const { w } = usual();
  const music = w.addRole({ name: 'Musique' });
  await run(ctx, w, 'setup');
  const menu = () => json([...w.channel('rôles').posts.values()][0].payload);
  await run(ctx, w, 'role-add', { role: music }); assert.match(menu(), /Musique/);
  await assert.rejects(run(ctx, w, 'role-add', { role: music }), /déjà proposé/);
  await run(ctx, w, 'role-remove', { role: music }); assert.doesNotMatch(menu(), /Musique/); assert.equal(w.channel('rôles').posts.size, 1);
  await assert.rejects(run(ctx, w, 'role-remove', { role: music }), /pas dans la liste/);
  assert.match((await run(ctx, w, 'status')).text(), /Actif/);

  const bot = w.addMember('rythm', { bot: true });
  await guildMemberAdd.execute(bot, { ctx }); assert.ok(w.sees(bot).includes('general'));

  const neo = w.addMember('neo', { joined: ctx.now() });
  await run(ctx, w, 'off', {}, { click: 'no' }); assert.ok(gate.isGated(w.guild));
  await run(ctx, w, 'off'); assert.ok(w.sees(neo).includes('general')); assert.ok(!w.sees(neo).includes('staff'));
  await assert.rejects(run(ctx, w, 'off'), /déjà ouverts/);
  assert.match((await click(ctx, w, neo, 'access:accept')).text(), /déjà accès/);
  // Réactiver : ceux qui voyaient les salons les gardent.
  await run(ctx, w, 'setup'); assert.ok(w.sees(neo).includes('general'));
});

test('Oly : /access réservé aux administrateurs, une seule confirmation', async () => {
  const ctx = await makeCtx(); const { w } = usual(); const cfg = await ctx.settings.get(G);
  const msg = (perms) => ({ content: 'oly active le règlement', guild: w.guild, author: { id: A }, member: { permissions: new Perms(perms), roles: { cache: new Map() } } });
  assert.ok(!C.available(commands, C.accessOf(msg([]), cfg), cfg).has('access setup'));
  const message = msg(['Administrator']); const list = C.available(commands, C.accessOf(message, cfg), cfg);
  assert.equal((await C.parseCall({ commande: 'access setup', options: {} }, { list, message, ref: null, ctx })).needsConfirm, false);
});

test('entrée interrompue : le clic suivant termine l\'entrée au lieu d\'enlever le rôle ; un rôle hors liste est refusé', async () => {
  const ctx = await makeCtx(); const { w, mod } = usual();
  await run(ctx, w, 'setup');
  const gaming = w.role('Gaming'); const member = w.role('Membre');
  const neo = w.addMember('neo', { joined: ctx.now() });
  await click(ctx, w, neo, 'access:accept');
  w.hooks.add = (uid, r) => (r === member.id ? 50013 : null);
  assert.match((await click(ctx, w, neo, `access:role:${gaming.id}`)).text(), /Préviens un administrateur/);
  assert.ok(neo.roles.cache.has(gaming.id)); w.hooks.add = null;
  await click(ctx, w, neo, `access:role:${gaming.id}`);
  assert.ok(neo.roles.cache.has(gaming.id) && w.sees(neo).includes('general'));
  for (const r of [mod, member]) assert.match((await click(ctx, w, neo, `access:role:${r.id}`)).text(), /plus proposé/);
  assert.ok(!neo.roles.cache.has(mod.id) && neo.roles.cache.has(member.id));
});

test('panneau des rôles : 25 rôles tiennent en 5 lignes ; au démarrage, mis à jour mais jamais republié', async () => {
  const ctx = await makeCtx(); const { w } = usual();
  await run(ctx, w, 'setup');
  for (let k = 0; k < 22; k += 1) await ctx.access.addChoice(G, w.addRole({ name: `R${k}` }).id);
  const post = [...w.channel('rôles').posts.values()][0];
  assert.equal(await gate.refreshMenu(ctx, w.guild, { repost: false }), true);
  assert.equal(post.payload.components.length, 5); assert.ok(post.payload.components.every((x) => x.components.length === 5));
  assert.match(json(post.payload), /plusieurs/);
  w.channel('rôles').posts.clear();
  assert.equal(await gate.refreshMenu(ctx, w.guild, { repost: false }), false); assert.equal(w.channel('rôles').posts.size, 0);
});
