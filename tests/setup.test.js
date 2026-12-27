'use strict';
require('./helpers/discordStub');
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeCtx, G, A } = require('./helpers/ctx');
const { makeInteraction } = require('./helpers/fakeInteraction');
const { loadCommands } = require('../src/systems/commandLoader');
const { virtualInteraction } = require('../src/chat/virtualInteraction');
const C = require('../src/chat/commands');
const { bare } = require('../src/utils/names');
const { THEMES, mergeThemes, keyOf } = require('../src/setup/templates');

const commands = loadCommands();
const ALL = ['ManageChannels', 'ManageRoles', 'ViewChannel', 'SendMessages', 'EmbedLinks', 'AttachFiles', 'ReadMessageHistory', 'KickMembers', 'BanMembers', 'ModerateMembers', 'ManageMessages'];
const err = (code) => Object.assign(new Error(`Discord ${code}`), { code });

/** Serveur simulé qui refuse, comme Discord, d'accorder un droit que le bot n'a pas. */
function world({ perms = ALL, failOn = () => null } = {}) {
  const channels = new Map(); const roles = new Map(); const sent = [];
  let n = 100;
  const id = () => `7000000000000${String(n++).padStart(5, '0')}`;
  const check = (o) => {
    const e = failOn(o); if (e) throw err(e);
    for (const ow of o.permissionOverwrites ?? []) for (const f of [...(ow.allow ?? []), ...(ow.deny ?? [])]) if (typeof f === 'string' && !perms.includes(f)) throw err(50013);
    for (const f of o.permissions ?? []) if (!perms.includes(f)) throw err(50013);
  };
  const addChannel = (o) => {
    const ow = new Map((o.permissionOverwrites ?? []).map((x) => [x.id, { id: x.id, allow: x.allow, deny: x.deny instanceof Set ? x.deny : new Set(x.deny ?? []) }]));
    const c = { id: id(), name: o.name, type: o.type, parentId: o.parent ?? null, made: o, permissionOverwrites: { cache: ow }, isTextBased: () => o.type === 0,
      send: async (p) => { sent.push({ to: c.name, ...p }); return { id: 'm' }; }, setName: async (x) => { c.name = x; }, delete: async () => { channels.delete(c.id); } };
    channels.set(c.id, c); return c;
  };
  const guild = {
    id: G, name: 'Neuf', ownerId: 'owner', client: { user: { id: 'botid' } },
    members: { me: { id: 'botid', permissions: { has: (f) => perms.includes(f) } }, cache: new Map() },
    roles: { everyone: { id: G }, cache: roles, create: async (o) => { check(o); const r = { ...o, id: id() }; roles.set(r.id, r); return r; } },
    channels: { cache: channels, fetch: async (x) => channels.get(x) ?? null, create: async (o) => { check(o); return addChannel(o); } },
  };
  const byName = (name, type) => [...channels.values()].find((c) => bare(c.name) === bare(name) && (type === undefined || c.type === type));
  return { guild, channels, roles, sent, addChannel, byName };
}
const run = async (ctx, name, opts) => { const i = makeInteraction(ctx, opts); i.client.commands = commands; await commands.get(name).execute(i, ctx); return i; };

/** Lance /setup et joue une suite de clics : [action, argument ou valeurs]. Vérifie chaque écran envoyé à Discord. */
async function setup(ctx, w, clicks, { theme, admin = true } = {}) {
  const i = makeInteraction(ctx, { user: A, admin, guild: w.guild, options: { theme } });
  const screens = [];
  const show = (p) => { checkScreen(p); screens.push(p); };
  const reply = i.reply; i.reply = async (p) => { show(p); return reply(p); };
  i.fetchReply = async () => ({ createMessageComponentCollector: ({ filter }) => {
    const on = {};
    const col = { ended: false, on(e, f) { on[e] = f; return col; }, stop(r) { col.ended = true; on.end(new Map(), r); } };
    setImmediate(() => { // tous les clics arrivent d'un coup, comme quelqu'un de pressé
      for (const [action, arg] of clicks) {
        const c = { user: { id: A }, customId: `su:${i.id}|${action}${typeof arg === 'string' ? `|${arg}` : ''}`, values: Array.isArray(arg) ? arg : undefined, update: async (p) => show(p), deferUpdate: async () => {} };
        assert.equal(filter({ ...c, user: { id: 'autre' } }), false);
        if (filter(c)) on.collect(c);
      }
      if (!clicks.some(([a]) => a === 'create' || a === 'cancel')) setTimeout(() => col.stop('time'), 20);
    });
    return col;
  } });
  await commands.get('setup').execute(i, ctx);
  i.screens = screens;
  return i;
}
function checkScreen(p) {
  assert.ok(p.components.length <= 5, 'cinq lignes au plus');
  const ids = [];
  for (const row of p.components) {
    assert.ok(row.components.length >= 1 && row.components.length <= 5);
    for (const c of row.components) { ids.push(c.data.customId); assert.ok(c.data.customId.length <= 100); if (c.data.label !== undefined) assert.ok(c.data.label.length >= 1 && c.data.label.length <= 80); if (c.data.options) { assert.equal(row.components.length, 1); assert.ok(c.data.options.length <= 25); } }
  }
  assert.equal(new Set(ids).size, ids.length, 'identifiants uniques');
  const e = p.embeds[0].toJSON();
  assert.ok((e.fields ?? []).length <= 25);
  assert.ok(JSON.stringify(e).length < 6000);
}
const go = [['create']];

test('modèles : noms valides, sans doublon, dans les limites de Discord', () => {
  for (const [k, t] of Object.entries(THEMES)) {
    const keys = t.categories.flatMap((c) => [`4:${bare(c.name)}`, ...c.channels.map((x) => `${x.voice ? 2 : 0}:${bare(x.name)}`)]);
    assert.equal(new Set(keys).size, keys.length, `${k} : doublon`);
    for (const c of t.categories.flatMap((x) => x.channels)) {
      assert.ok(c.name.length <= 100 && (c.topic?.length ?? 0) <= 1024);
      if (!c.voice) assert.ok(!/\s/.test(c.name) && c.name === c.name.toLowerCase(), c.name);
    }
    for (const use of ['welcome', 'goodbye', 'levels', 'log', 'modLog', 'ticketLog', 'report', 'ticketPanel', 'rules']) assert.equal(t.categories.flatMap((c) => c.channels).filter((c) => c.use === use).length, 1, `${k} : ${use}`);
  }
});

for (const theme of Object.keys(THEMES)) {
  test(`/setup ${theme} : salons, rôles et réglages, puis aucun doublon au second passage`, async () => {
    const ctx = await makeCtx(); const w = world();
    let i = await setup(ctx, w, go, { theme });
    assert.match(i.text(), /Serveur prêt/, i.text());
    const cfg = await ctx.settings.get(G);
    assert.equal(cfg.welcome.channelId, w.byName('bienvenue').id); assert.equal(cfg.welcome.enabled, true);
    assert.equal(cfg.goodbye.channelId, w.byName('départs').id); assert.equal(cfg.goodbye.enabled, true);
    assert.equal(cfg.levels.announce, 'channel'); assert.equal(cfg.levels.announceChannelId, w.byName('niveaux').id);
    assert.equal(cfg.channels.logChannelId, w.byName('logs').id);
    assert.equal(cfg.tickets.categoryChannelId, w.byName('support', 4).id);
    // Tout ce qui est réservé au staff est invisible pour @everyone, mais visible du bot et de l'équipe.
    const staffCat = w.byName('staff', 4);
    const staff = [staffCat, ...[...w.channels.values()].filter((c) => c.parentId === staffCat.id)];
    assert.equal(staff.length, 7);
    for (const c of staff) {
      assert.ok(c.permissionOverwrites.cache.get(G).deny.has('ViewChannel'), c.name);
      for (const who of ['botid', cfg.roles.modRoleIds[0], cfg.roles.supportRoleIds[0]]) assert.ok(c.permissionOverwrites.cache.get(who).allow.includes('ViewChannel'), c.name);
    }
    for (const x of ['logs', 'logs-modération', 'logs-tickets', 'signalements']) assert.ok(staff.includes(w.byName(x)));
    // Lecture seule : le bot peut quand même y écrire.
    assert.ok(w.byName('annonces').permissionOverwrites.cache.get(G).deny.has('SendMessages'));
    assert.ok(w.byName('annonces').permissionOverwrites.cache.get('botid').allow.includes('SendMessages'));
    assert.deepEqual((await ctx.levels.listRewards(G)).map((r) => r.level), [5, 10, 20, 30, 50]);
    assert.deepEqual(w.sent.map((s) => bare(s.to)).sort(), ['ouvrir un ticket', 'reglement']);
    const before = [w.channels.size, w.roles.size, w.sent.length, JSON.stringify(cfg)];
    i = await setup(ctx, w, go, { theme });
    assert.match(i.text(), /\*\*0\*\* salon/);
    assert.deepEqual([w.channels.size, w.roles.size, w.sent.length, JSON.stringify(await ctx.settings.get(G))], before);
  });
}

test('plusieurs thèmes : fusion sans doublon, toutes combinaisons affichables', async () => {
  const ids = Object.keys(THEMES);
  const ctx = await makeCtx();
  for (let m = 1; m < 2 ** ids.length; m += 1) {
    const themes = ids.filter((_, k) => m & (1 << k));
    const cats = mergeThemes(themes);
    const keys = cats.flatMap((c) => c.channels.map(keyOf));
    assert.equal(new Set(keys).size, keys.length);
    for (const t of themes) for (const c of THEMES[t].categories.flatMap((x) => x.channels)) assert.ok(keys.includes(keyOf(c)), `${c.name} manque`);
    // Chaque onglet doit tenir dans les limites de Discord (checkScreen).
    await setup(ctx, world(), [...cats.map((c) => ['tab', [bare(c.name)]]), ['tab', ['roles']], ['cancel']], { theme: themes[0] });
    await setup(ctx, world(), [['themes', themes], ...cats.map((c) => ['tab', [bare(c.name)]]), ['cancel']]);
  }
  assert.equal(THEMES.gaming.categories.find((c) => bare(c.name) === 'bot').channels.length, 3, 'les modèles ne sont pas modifiés');
});

test('/setup : plusieurs thèmes, on touche un salon pour l\'enlever, encore pour le remettre', async () => {
  const ctx = await makeCtx(); const w = world();
  const i = await setup(ctx, w, [
    ['themes', ['gaming', 'rp']],
    ['tab', ['communaute']], ['item', 't:memes'], ['item', 't:medias'], ['item', 't:medias'], // memes enlevé, médias remis
    ['tab', ['informations']], ['item', 't:departs'],
    ['tab', ['vocal']], ['all', 'vocal'],
    ['tab', ['roles']], ['item', 'r:levels'], ['item', 'r:support'],
    ['create'], ['item', 't:general'], // clic après « Tout créer » : ignoré
  ]);
  assert.match(i.text(), /Serveur prêt/);
  assert.match(JSON.stringify(i.screens.at(-1).embeds[0].toJSON()), /❌ ~~😂・memes~~/);
  assert.equal(w.byName('memes'), undefined); assert.ok(w.byName('médias')); assert.ok(w.byName('général', 0));
  assert.ok(w.byName('cherche-joueurs')); assert.ok(w.byName('taverne'), 'les deux thèmes');
  assert.equal(w.byName('vocal', 4), undefined, 'catégorie vidée : pas créée');
  assert.equal(w.byName('départs'), undefined);
  const cfg = await ctx.settings.get(G);
  assert.equal(cfg.goodbye.enabled, false); assert.equal(cfg.goodbye.channelId, null);
  assert.equal(cfg.welcome.enabled, true);
  assert.deepEqual([...w.roles.values()].map((r) => bare(r.name)), ['moderateur']);
  assert.equal((await ctx.levels.listRewards(G)).length, 0);
});

test('/setup : sans thème, écran de choix d\'abord ; expiration sans rien créer ; tout enlevé = bouton désactivé', async () => {
  const ctx = await makeCtx(); let w = world();
  let i = await setup(ctx, w, []);
  assert.equal(i.screens[0].components.length, 2);
  assert.match(i.text(), /expirée/); assert.equal(w.channels.size + w.roles.size, 0);
  w = world();
  const cats = mergeThemes(['rp']);
  i = await setup(ctx, w, [...cats.map((c) => ['all', bare(c.name)]), ['all', 'roles'], ['cancel']], { theme: 'rp' });
  const create = i.screens.at(-2).components.at(-1).components[0].data;
  assert.equal(create.disabled, true);
});

test('/setup garde l\'existant : salons, réglages déjà faits ; un salon « logs » public ne sert pas au staff', async () => {
  const ctx = await makeCtx(); const w = world();
  const general = w.addChannel({ name: 'general', type: 0 });
  const publicLogs = w.addChannel({ name: 'logs', type: 0 });
  const mine = w.addChannel({ name: 'accueil', type: 0 });
  await ctx.settings.set(G, 'welcome.channelId', mine.id);
  await ctx.settings.set(G, 'goodbye.channelId', '10000000000000099'); // salon supprimé depuis
  const i = await setup(ctx, w, go, { theme: 'communaute' });
  assert.match(JSON.stringify(i.out.replies[0].embeds[0].toJSON()), /général ✔️/);
  assert.equal([...w.channels.values()].filter((c) => bare(c.name) === 'general' && c.type === 0).length, 1);
  assert.equal(general.name, 'general');
  const cfg = await ctx.settings.get(G);
  assert.equal(cfg.welcome.channelId, mine.id);
  assert.equal(cfg.welcome.enabled, false, 'choix de l\'admin conservé');
  assert.equal(cfg.goodbye.channelId, w.byName('départs').id);
  assert.notEqual(cfg.channels.logChannelId, publicLogs.id);
  assert.ok(w.channels.get(cfg.channels.logChannelId).permissionOverwrites.cache.get(G).deny.has('ViewChannel'));
});

test('/setup : annulation, non-admin, permission manquante', async () => {
  const ctx = await makeCtx(); let w = world();
  await setup(ctx, w, [['cancel']], { theme: 'rp' });
  assert.equal(w.channels.size + w.roles.size, 0);
  await assert.rejects(setup(ctx, w, go, { theme: 'rp', admin: false }), /administrateurs/);
  w = world({ perms: ['ViewChannel', 'ManageChannels'] });
  await assert.rejects(setup(ctx, w, go, { theme: 'rp' }), /Gérer les rôles/);
});

test('/setup : bot sans tous les droits, module coupé, erreur en route puis reprise', async () => {
  const ctx = await makeCtx();
  await ctx.settings.set(G, 'modules.casino', 'non');
  let broken = true;
  const w = world({ perms: ['ManageChannels', 'ManageRoles', 'ViewChannel', 'SendMessages'], failOn: (o) => (broken && bare(o.name) === 'annonces' ? 50013 : null) });
  let i = await setup(ctx, w, go, { theme: 'economie' });
  assert.match(i.text(), /installé en partie/); assert.match(i.text(), /annonces : permission manquante/);
  assert.equal(w.byName('casino'), undefined);
  assert.ok(w.byName('meme') ?? w.byName('memes'), 'le reste continue');
  broken = false;
  i = await setup(ctx, w, go, { theme: 'economie' });
  assert.match(i.text(), /\*\*1\*\* salon/); assert.ok(w.byName('annonces'));
});

test('/channel : créer (vocal, catégorie privée, privé), renommer, supprimer', async () => {
  const ctx = await makeCtx(); const w = world();
  const o = (sub, options, extra = {}) => ({ user: A, sub, options, guild: w.guild, perms: [16n], ...extra });
  await run(ctx, 'channel', o('create', { name: '#memes' }));
  const memes = w.byName('memes'); assert.equal(memes.name, 'memes'); assert.equal(memes.type, 0);
  await run(ctx, 'channel', o('create', { name: 'Duo', type: 'voice' })); assert.equal(w.byName('duo').type, 2);
  const cat = w.addChannel({ name: 'STAFF', type: 4, permissionOverwrites: [{ id: G, deny: ['ViewChannel'] }] });
  await run(ctx, 'channel', o('create', { name: 'plans', category: cat }));
  assert.equal(w.byName('plans').parentId, cat.id);
  assert.ok(w.byName('plans').permissionOverwrites.cache.get(G).deny.has('ViewChannel'), 'reste privé dans une catégorie privée');
  await run(ctx, 'channel', o('create', { name: 'secret', private: true }));
  assert.ok(w.byName('secret').permissionOverwrites.cache.get(G).deny.has('ViewChannel'));
  assert.ok(w.byName('secret').permissionOverwrites.cache.has(A));
  await run(ctx, 'channel', o('rename', { channel: memes, name: 'blagues' })); assert.equal(memes.name, 'blagues');
  await assert.rejects(run(ctx, 'channel', o('delete', { channel: memes })), /administrateurs/);
  await run(ctx, 'channel', o('delete', { channel: memes }, { admin: true, click: 'no' })); assert.ok(w.channels.has(memes.id));
  await run(ctx, 'channel', o('delete', { channel: memes }, { admin: true })); assert.ok(!w.channels.has(memes.id));
  await assert.rejects(run(ctx, 'channel', o('create', { name: 'x' }, { perms: [] })), /Gérer les salons/);
  // Droit retiré dans un salon précis : refusé pour ce salon.
  const actor = { id: A, roles: { cache: new Map() }, permissions: { has: () => true }, permissionsIn: (c) => ({ has: () => c.id !== cat.id }) };
  await assert.rejects(run(ctx, 'channel', { user: A, sub: 'create', options: { name: 'intrus', category: cat }, guild: w.guild, actor: { ...actor, permissions: { has: (p) => p === 16n } } }), /Gérer les salons/);
});

test('Oly : « crée un salon blagues dans communauté » compris malgré les emojis, sans confirmation ; membre refusé', async () => {
  const ctx = await makeCtx(); const w = world();
  const cat = w.addChannel({ name: '💬 COMMUNAUTÉ', type: 4 });
  w.addChannel({ name: 'communauté', type: 0 }); // même nom, autre type
  const mk = (perms) => ({ id: 'm1', content: 'oly crée un salon blagues dans communauté', guild: w.guild, channel: { id: 'c' }, author: { id: A, username: 'a' }, member: { permissions: { has: (p) => perms.includes(p) }, roles: { cache: new Map() } }, client: { commands } });
  const cfg = await ctx.settings.get(G);
  const message = mk([16n]);
  const list = C.available(commands, C.accessOf(message, cfg), cfg);
  assert.ok(list.has('channel create')); assert.ok(!list.has('setup')); assert.ok(!list.has('channel delete'));
  const call = await C.parseCall({ commande: 'channel create', options: { name: 'blagues', category: 'communauté' } }, { list, message, ref: null, ctx });
  assert.equal(call.values.category.id, cat.id);
  assert.equal(call.needsConfirm, false);
  assert.ok(!C.available(commands, C.accessOf(mk([]), cfg), cfg).has('channel create'));
  void virtualInteraction;
});
