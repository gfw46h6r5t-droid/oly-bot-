'use strict';
require('./helpers/discordStub');
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeCtx, G, A, B, C } = require('./helpers/ctx');
const { makeInteraction } = require('./helpers/fakeInteraction');
const { makeGuild } = require('./helpers/fakeGuild');
const { loadCommands } = require('../src/systems/commandLoader');
const components = require('../src/tickets/components');
const { renderTranscript, fetchHistory } = require('../src/tickets/transcript');
const interactionCreate = require('../src/events/interactionCreate');
const channelDelete = require('../src/events/channelDelete');
const { UserError } = require('../src/utils/errors');

const commands = loadCommands();
const SUPPORT = '22345678901234567';
const LOG = '32345678901234567';
const REP = '42345678901234567';
const PANEL = '52345678901234567';

async function setup({ log = true } = {}) {
  components._limiter.hits.clear();
  const ctx = await makeCtx();
  ctx.sleep = async () => {};
  const guild = makeGuild();
  guild.client.users = {};
  const logCh = guild.makeChannel(LOG);
  guild.makeChannel(REP); guild.makeChannel(PANEL);
  const admin = guild.makeMember('admin1', { pos: 20, perms: ['Administrator'] });
  const staff = guild.makeMember('staff1', { pos: 10, roleIds: [SUPPORT] });
  const user = guild.makeMember(A);
  const other = guild.makeMember(B);
  await ctx.settings.set(G, 'roles.supportRoleIds', SUPPORT);
  if (log) await ctx.settings.set(G, 'tickets.logChannelId', LOG);
  await ctx.settings.set(G, 'tickets.reportChannelId', REP);
  client(ctx);
  return { ctx, guild, logCh, admin, staff, user, other };
}
const fakeClient = { commands };
function client(ctx) { fakeClient.ctx = ctx; }

async function cmd(ctx, name, guild, member, sub, options = {}, channel = null) {
  const i = makeInteraction(ctx, { guild, actor: member, user: member.id, sub, options, channel });
  i.client.commands = commands;
  await commands.get(name).execute(i, ctx);
  return i;
}

function comp(guild, member, { kind = 'button', customId, channel = null, fields = {}, values = [] }) {
  const out = { replies: [], edits: [], modal: null, updates: [] };
  const i = {
    customId, guildId: guild.id, guild, channel, channelId: channel?.id, user: member.user, member, values, out,
    inGuild: () => true, deferred: false, replied: false,
    isAutocomplete: () => false, isChatInputCommand: () => false,
    isButton: () => kind === 'button', isStringSelectMenu: () => kind === 'select', isModalSubmit: () => kind === 'modal',
    fields: { getTextInputValue: (k) => fields[k] ?? '' },
    async reply(p) { i.replied = true; out.replies.push(p); },
    async deferReply() { i.deferred = true; },
    async editReply(p) { out.edits.push(p); },
    async showModal(m) { out.modal = m; },
    async update(p) { out.updates.push(p); },
    text: () => JSON.stringify([...out.replies, ...out.edits].flatMap((p) => p.embeds?.map((e) => e.toJSON()) ?? [])),
  };
  return i;
}
const click = async (ctx, guild, member, customId, channel, kind = 'button', extra = {}) => {
  const i = comp(guild, member, { kind, customId, channel, ...extra });
  await components.handle(i, ctx);
  return i;
};
async function openVia(ctx, guild, member, subject = 'Problème de test', details = 'détails') {
  const cat = (await ctx.tickets.listCategories(G))[0] ?? (await ctx.tickets.addCategory(G, { name: 'Support', emoji: '🎫' }));
  await click(ctx, guild, member, `ticket:open:${cat.id}`);
  const i = await click(ctx, guild, member, `ticket:modal:${cat.id}`, null, 'modal', { fields: { subject, details } });
  const t = await ctx.tickets.byNumber(G, (await ctx.tickets.stats(G)).total);
  return { i, t, channel: guild.channels.cache.get(t.channel_id) };
}
const dms = (guild) => guild.calls.filter((c) => c[0] === 'dm');

test('catégories : création, doublons, emoji, modification, suppression', async () => {
  const ctx = await makeCtx();
  const c = await ctx.tickets.addCategory(G, { name: '  Aide   générale ', emoji: '🛠️', description: 'Questions' });
  assert.equal(c.name, 'Aide générale');
  await assert.rejects(ctx.tickets.addCategory(G, { name: 'aide GÉNÉRALE'.toLowerCase().replace('é', 'é') }), /existe déjà/);
  await assert.rejects(ctx.tickets.addCategory(G, { name: 'X' }), /2 caractères/);
  await assert.rejects(ctx.tickets.addCategory(G, { name: 'Autre', emoji: 'abc' }), /Emoji invalide/);
  const e = await ctx.tickets.editCategory(G, 'aide générale', { name: 'Aide', emoji: null, roleId: SUPPORT });
  assert.equal(e.name, 'Aide'); assert.equal(e.emoji, null); assert.equal(e.role_id, SUPPORT);
  assert.equal((await ctx.tickets.getCategory(G, String(c.id))).name, 'Aide');
  await ctx.tickets.removeCategory(G, 'Aide');
  await assert.rejects(ctx.tickets.getCategory(G, 'Aide'), /introuvable/);
  for (let n = 0; n < 20; n += 1) await ctx.tickets.addCategory(G, { name: `Cat ${n}` });
  await assert.rejects(ctx.tickets.addCategory(G, { name: 'Trop' }), /Maximum 20/);
});

test('réservation : numérotation par serveur, limite par membre, annulation libère la place', async () => {
  const ctx = await makeCtx();
  const a = await ctx.tickets.reserve(G, { userId: A, subject: 'un' });
  const b = await ctx.tickets.reserve(G, { userId: A, subject: 'deux' });
  assert.deepEqual([a.number, b.number], [1, 2]);
  await assert.rejects(ctx.tickets.reserve(G, { userId: A, subject: 'trois' }), /déjà 2 ticket/);
  assert.equal((await ctx.tickets.reserve(G, { userId: B, subject: 'autre' })).number, 3);
  assert.equal((await ctx.tickets.reserve('guild2', { userId: A, subject: 'x' })).number, 1);
  await ctx.tickets.discard(G, b.id);
  assert.equal((await ctx.tickets.reserve(G, { userId: A, subject: 'quatre' })).number, 4);
  await ctx.settings.set(G, 'tickets.maxOpenPerUser', '1');
  await assert.rejects(ctx.tickets.reserve(G, { userId: C, subject: 'a' }).then(() => ctx.tickets.reserve(G, { userId: C, subject: 'b' })), /maximum 1/);
});

test('/ticket panel : catégorie par défaut, boutons puis menu au-delà de 5 catégories, réservé aux admins', async () => {
  const { ctx, guild, admin, user } = await setup();
  await assert.rejects(cmd(ctx, 'ticket', guild, user, 'panel', { channel: guild.channels.cache.get(PANEL) }), /administrateurs/);
  await cmd(ctx, 'ticket', guild, admin, 'panel', { channel: guild.channels.cache.get(PANEL) });
  let msg = guild.sent.at(-1);
  assert.equal(msg.channel, PANEL);
  const btns = msg.components[0].components;
  assert.equal(btns.length, 1);
  assert.match(btns[0].data.customId, /^ticket:open:\d+$/);
  for (let n = 0; n < 5; n += 1) await ctx.tickets.addCategory(G, { name: `Cat ${n}`, emoji: '🎫' });
  await cmd(ctx, 'ticket', guild, admin, 'panel', { channel: guild.channels.cache.get(PANEL) });
  msg = guild.sent.at(-1);
  assert.equal(msg.components[0].components[0].data.customId, 'ticket:select');
  assert.equal(msg.components[0].components[0].data.options.length, 6);
});

test('ouverture : bouton → formulaire → salon privé avec les bons droits et message d\'accueil', async () => {
  const { ctx, guild, user } = await setup();
  const cat = await ctx.tickets.addCategory(G, { name: 'Support', emoji: '🎫' });
  const b = await click(ctx, guild, user, `ticket:open:${cat.id}`);
  assert.ok(b.out.modal, 'formulaire affiché');
  assert.equal(b.out.modal.data.customId, `ticket:modal:${cat.id}`);
  const { i, t, channel } = await openVia(ctx, guild, user, 'Mon compte est bloqué', 'Je ne peux plus me connecter');
  assert.match(i.text(), /Ticket #1 créé/);
  assert.equal(t.status, 'open'); assert.equal(t.subject, 'Mon compte est bloqué');
  const made = guild.calls.find((c) => c[0] === 'channelCreate')[1];
  assert.match(made.name, /^ticket-0001-u-usera$/);
  const ow = Object.fromEntries(made.permissionOverwrites.map((o) => [o.id, o]));
  assert.deepEqual(ow[G].deny, ['ViewChannel']);
  assert.ok(ow[A].allow.includes('SendMessages'));
  assert.ok(ow[SUPPORT].allow.includes('ViewChannel'));
  assert.ok(ow.botid.allow.includes('ManageChannels'));
  const welcome = channel.msgs.at(-1);
  assert.match(JSON.stringify(welcome.embeds.map((e) => e.toJSON())), /Mon compte est bloqué/);
  assert.equal(guild.sent.find((m) => m.channel === channel.id).components[0].components[0].data.customId, 'ticket:close');
  assert.ok(guild.sent.some((m) => m.channel === LOG && /ouvert/.test(JSON.stringify(m.embeds.map((e) => e.toJSON())))));
});

test('ouverture : limite par membre, échec Discord annule la réservation, module désactivable', async () => {
  const { ctx, guild, user } = await setup();
  await openVia(ctx, guild, user, 'premier');
  await openVia(ctx, guild, user, 'second');
  const cat = (await ctx.tickets.listCategories(G))[0];
  await assert.rejects(click(ctx, guild, user, `ticket:modal:${cat.id}`, null, 'modal', { fields: { subject: 'troisième' } }), /déjà 2 ticket/);
  guild.fail('channelCreate');
  await assert.rejects(click(ctx, guild, guild.makeMember(C), `ticket:modal:${cat.id}`, null, 'modal', { fields: { subject: 'raté' } }), /permission|Impossible/i);
  const rows = await ctx.tickets.list(G, { userId: C });
  assert.equal(rows.length, 0, 'ticket annulé');
  await ctx.settings.set(G, 'modules.tickets', 'non');
  await assert.rejects(click(ctx, guild, user, `ticket:open:${cat.id}`), /désactivé/);
});

test('/ticket open : sujet obligatoire, catégorie par défaut', async () => {
  const { ctx, guild, other } = await setup();
  await assert.rejects(cmd(ctx, 'ticket', guild, other, 'open', { subject: 'aide' }), /Aucune catégorie/);
  await ctx.tickets.addCategory(G, { name: 'Support' });
  const i = await cmd(ctx, 'ticket', guild, other, 'open', { subject: 'aide svp', details: 'merci' });
  assert.match(i.text(), /Ticket #1 créé/);
  assert.equal((await ctx.tickets.list(G, { userId: B })).length, 1);
});

test('fermeture : formulaire de raison, verrouillage, transcription au log et en MP, boutons rouvrir/supprimer', async () => {
  const { ctx, guild, user, staff, other } = await setup();
  const { t, channel } = await openVia(ctx, guild, user);
  channel.msgs.unshift({ id: 'u1', author: { id: A, username: 'alice', bot: false }, content: 'Bonjour <script>alert(1)</script>', createdTimestamp: Date.now(), attachments: new Map([['1', { url: 'https://cdn/x.png', name: 'x.png' }]]) });
  await assert.rejects(click(ctx, guild, other, 'ticket:close', channel), /réservée|membre|permission/i); // un tiers n'est pas autorisé
  const b = await click(ctx, guild, user, 'ticket:close', channel);
  assert.equal(b.out.modal.data.customId, 'ticket:closemodal');
  const m = await click(ctx, guild, user, 'ticket:closemodal', channel, 'modal', { fields: { reason: 'Résolu, merci' } });
  assert.match(m.text(), /fermé/);
  const closed = await ctx.tickets.get(G, t.id);
  assert.equal(closed.status, 'closed'); assert.equal(closed.close_reason, 'Résolu, merci'); assert.equal(closed.closed_by, A);
  assert.deepEqual(channel.overwrites.get(A), { SendMessages: false });
  assert.match(channel.name, /^ferme-0001/);
  const logged = guild.sent.find((s) => s.channel === LOG && s.files);
  assert.ok(logged, 'transcription dans les logs');
  const html = logged.files[0].buf.toString();
  assert.match(logged.files[0].name, /^ticket-0001\.html$/);
  assert.ok(html.includes('&lt;script&gt;'), 'HTML échappé');
  assert.ok(!html.includes('<script>alert'));
  assert.ok(html.includes('x.png'));
  assert.equal(dms(guild).length, 1, 'transcription envoyée au membre');
  const last = guild.sent.filter((s) => s.channel === channel.id).at(-1);
  assert.deepEqual(last.components[0].components.map((c) => c.data.customId), ['ticket:reopen', 'ticket:delete']);
  await assert.rejects(ctx.tickets.close(G, t.id, A), /déjà fermé/);
  void staff;
});

test('fermeture : option « fermeture par le membre » désactivable, MP fermés tolérés', async () => {
  const { ctx, guild, user, staff } = await setup();
  const { channel } = await openVia(ctx, guild, user);
  await ctx.settings.set(G, 'tickets.allowUserClose', 'non');
  await assert.rejects(click(ctx, guild, user, 'ticket:close', channel), /équipe de support/);
  guild.members.cache.get(A).user.send = async () => { throw new Error('DM fermés'); };
  const i = await cmd(ctx, 'ticket', guild, staff, 'close', { reason: 'fait' }, channel);
  assert.match(i.text(), /fermé/);
  assert.equal((await ctx.tickets.byChannel(G, channel.id)).status, 'closed');
});

test('réouverture : déverrouille et renomme ; suppression réservée au staff et salon effacé', async () => {
  const { ctx, guild, user, staff } = await setup();
  const { t, channel } = await openVia(ctx, guild, user);
  await cmd(ctx, 'ticket', guild, staff, 'close', {}, channel);
  await assert.rejects(click(ctx, guild, user, 'ticket:delete', channel), /équipe de support/);
  await click(ctx, guild, user, 'ticket:reopen', channel);
  assert.equal((await ctx.tickets.get(G, t.id)).status, 'open');
  assert.deepEqual(channel.overwrites.get(A), { SendMessages: true });
  assert.match(channel.name, /^ticket-0001/);
  await cmd(ctx, 'ticket', guild, staff, 'close', {}, channel);
  await click(ctx, guild, staff, 'ticket:delete', channel);
  assert.equal((await ctx.tickets.get(G, t.id)).status, 'deleted');
  assert.ok(channel.deleted);
  assert.ok(guild.calls.some((c) => c[0] === 'channelDelete'));
});

test('suppression d\'un ticket encore ouvert : transcription faite avant', async () => {
  const { ctx, guild, user, admin } = await setup();
  const { t, channel } = await openVia(ctx, guild, user);
  await cmd(ctx, 'ticket', guild, admin, 'delete', {}, channel);
  assert.ok(guild.sent.some((s) => s.channel === LOG && s.files), 'transcription');
  assert.equal((await ctx.tickets.get(G, t.id)).status, 'deleted');
  assert.ok(channel.deleted);
});

test('prise en charge : réservée au staff, un seul responsable', async () => {
  const { ctx, guild, user, staff, admin } = await setup();
  const { t, channel } = await openVia(ctx, guild, user);
  await assert.rejects(click(ctx, guild, user, 'ticket:claim', channel), /équipe de support/);
  const c = await click(ctx, guild, staff, 'ticket:claim', channel);
  assert.equal(c.out.updates[0].components[0].components[1].data.disabled, true);
  assert.equal((await ctx.tickets.get(G, t.id)).claimed_by, 'staff1');
  await assert.rejects(cmd(ctx, 'ticket', guild, admin, 'claim', {}, channel), /déjà pris en charge par <@staff1>/);
  assert.equal((await ctx.tickets.claim(G, t.id, 'admin1', { force: true })).claimed_by, 'admin1');
});

test('ajout / retrait de membres et transcription à la demande', async () => {
  const { ctx, guild, user, staff, other } = await setup();
  const { channel } = await openVia(ctx, guild, user);
  await assert.rejects(cmd(ctx, 'ticket', guild, user, 'add', { user: B }, channel), /équipe de support/);
  await cmd(ctx, 'ticket', guild, staff, 'add', { user: B }, channel);
  assert.equal(channel.overwrites.get(B).ViewChannel, true);
  await cmd(ctx, 'ticket', guild, staff, 'remove', { user: B }, channel);
  assert.ok(!channel.overwrites.has(B));
  await assert.rejects(cmd(ctx, 'ticket', guild, staff, 'remove', { user: A }, channel), /Impossible de retirer/);
  const i = await cmd(ctx, 'ticket', guild, staff, 'transcript', {}, channel);
  assert.match(i.last().files[0].buf.toString(), /Ticket #1/);
  await assert.rejects(cmd(ctx, 'ticket', guild, staff, 'add', { user: B }, guild.channels.cache.get(PANEL)), /salon de ticket/);
  void other;
});

test('/ticket list : le staff voit tout, un membre seulement ses tickets', async () => {
  const { ctx, guild, user, staff, other } = await setup();
  await openVia(ctx, guild, user, 'sujet A');
  await openVia(ctx, guild, other, 'sujet B');
  const s = await cmd(ctx, 'ticket', guild, staff, 'list', {});
  assert.ok(s.text().includes('sujet A') && s.text().includes('sujet B'));
  const m = await cmd(ctx, 'ticket', guild, user, 'list', {});
  assert.ok(m.text().includes('sujet A') && !m.text().includes('sujet B'));
});

test('administration : catégories, rôles de support, configuration', async () => {
  const { ctx, guild, admin, user } = await setup();
  await assert.rejects(cmd(ctx, 'ticket', guild, user, 'config', {}), /administrateurs/);
  const added = await cmd(ctx, 'ticket', guild, admin, 'category-add', { name: 'Partenariat', emoji: '🤝', role: { id: SUPPORT }, welcome: 'Salut {user}' });
  assert.match(added.text(), /Partenariat/);
  await cmd(ctx, 'ticket', guild, admin, 'category-edit', { category: 'Partenariat', emoji: 'aucun', description: 'Offres' });
  assert.equal((await ctx.tickets.getCategory(G, 'Partenariat')).emoji, null);
  assert.match((await cmd(ctx, 'ticket', guild, admin, 'category-list', {})).text(), /Partenariat/);
  const r = '62345678901234567';
  await cmd(ctx, 'ticket', guild, admin, 'support', { role: { id: r } });
  assert.deepEqual((await ctx.settings.get(G)).roles.supportRoleIds, [SUPPORT, r]);
  await cmd(ctx, 'ticket', guild, admin, 'support', { role: { id: r }, remove: true });
  await cmd(ctx, 'ticket', guild, admin, 'support', { role: { id: SUPPORT }, remove: true });
  assert.deepEqual((await ctx.settings.get(G)).roles.supportRoleIds, []);
  const cfg = await cmd(ctx, 'ticket', guild, admin, 'config', { category: { id: '72345678901234567' }, max_open: 3 });
  assert.match(cfg.text(), /mise à jour/);
  const s = await ctx.settings.get(G);
  assert.equal(s.tickets.categoryChannelId, '72345678901234567'); assert.equal(s.tickets.maxOpenPerUser, 3);
  await cmd(ctx, 'ticket', guild, admin, 'category-remove', { category: 'Partenariat' });
  await assert.rejects(ctx.tickets.getCategory(G, 'Partenariat'), /introuvable/);
});

test('catégorie Discord supprimée : le salon est créé sans parent ; rôle de catégorie ajouté au staff', async () => {
  const { ctx, guild, user } = await setup();
  await ctx.settings.set(G, 'tickets.categoryChannelId', '72345678901234567');
  const real = guild.channels.create;
  let n = 0;
  guild.channels.create = async (o) => { n += 1; if (o.parent) { const e = new Error('Unknown Channel'); e.code = 10003; throw e; } return real(o); };
  const cat = await ctx.tickets.addCategory(G, { name: 'VIP', roleId: '82345678901234567' });
  await click(ctx, guild, user, `ticket:modal:${cat.id}`, null, 'modal', { fields: { subject: 'sans parent' } });
  assert.equal(n, 2);
  const made = guild.calls.find((c) => c[0] === 'channelCreate')[1];
  assert.ok(made.permissionOverwrites.some((o) => o.id === '82345678901234567'));
});

test('salon supprimé à la main : le ticket est marqué supprimé', async () => {
  const { ctx, guild, user } = await setup();
  const { t, channel } = await openVia(ctx, guild, user);
  await channelDelete.execute({ id: channel.id, name: channel.name, guild }, { ctx });
  assert.equal((await ctx.tickets.get(G, t.id)).status, 'deleted');
  assert.equal((await ctx.tickets.reserve(G, { userId: A, subject: 'nouveau' })).number, 2);
});

test('transcription : pagination au-delà de 100 messages, ordre chronologique, échappement', async () => {
  const { guild } = await setup();
  const ch = guild.makeChannel('92345678901234567');
  for (let n = 250; n >= 1; n -= 1) ch.msgs.push({ id: `m${n}`, author: { id: 'x', username: `u<${n}>` }, content: `msg ${n}`, createdTimestamp: n });
  const all = await fetchHistory(ch);
  assert.equal(all.length, 250);
  assert.equal(all[0].id, 'm1'); assert.equal(all.at(-1).id, 'm250');
  assert.equal((await fetchHistory(ch, { max: 120 })).length, 120);
  const html = renderTranscript({ ticket: { number: 7, subject: '<b>x</b>', user_id: A, created_at: 0 }, guildName: 'S', categoryName: null, messages: all.slice(0, 2) });
  assert.ok(html.includes('&lt;b&gt;x&lt;/b&gt;') && html.includes('u&lt;1&gt;') && !html.includes('<b>x</b>'));
});

test('/report : envoi avec boutons, validations, délai entre deux signalements', async () => {
  const { ctx, guild, user, other } = await setup();
  const link = `https://discord.com/channels/${G}/123456789012345678/223456789012345678`;
  const i = await cmd(ctx, 'report', guild, user, undefined, { user: B, reason: 'Insultes répétées', message_link: link });
  assert.match(i.text(), /Signalement envoyé/);
  const m = guild.sent.find((s) => s.channel === REP);
  assert.ok(JSON.stringify(m.embeds.map((e) => e.toJSON())).includes('Insultes répétées'));
  assert.deepEqual(m.components[0].components.map((c) => c.data.customId), ['report:resolve:1', 'report:dismiss:1']);
  await assert.rejects(cmd(ctx, 'report', guild, user, undefined, { user: C, reason: 'Autre souci' }), /Patiente/);
  ctx.advance(61_000);
  await assert.rejects(cmd(ctx, 'report', guild, user, undefined, { user: A, reason: 'moi-même ok' }), /toi-même/);
  await assert.rejects(cmd(ctx, 'report', guild, user, undefined, { user: C, reason: 'abc' }), /5 caractères/);
  await assert.rejects(cmd(ctx, 'report', guild, user, undefined, { user: C, reason: 'Lien douteux', message_link: 'http://evil.example/x' }), /lien/i);
  await assert.rejects(cmd(ctx, 'report', guild, user, undefined, { user: C, reason: 'Autre serveur', message_link: link.replace(G, '999') }), /pas de ce serveur/);
  void other;
});

test('/report : bots refusés ; salon non configuré → erreur claire sans consommer le délai', async () => {
  const { ctx, guild, user } = await setup();
  const bot = guild.makeMember('bot1', { bot: true });
  await assert.rejects(cmd(ctx, 'report', guild, user, undefined, { user: bot.user, reason: 'Un bot qui spamme' }), /bot/);
  await ctx.settings.set(G, 'tickets.reportChannelId', 'aucun');
  await assert.rejects(cmd(ctx, 'report', guild, user, undefined, { user: B, reason: 'Pas de salon' }), /pas encore configurés/);
  await ctx.settings.set(G, 'channels.logChannelId', REP);
  assert.match((await cmd(ctx, 'report', guild, user, undefined, { user: B, reason: 'Avec salon de logs' })).text(), /envoyé/);
});

test('signalement : traité par le staff (une seule fois), refusé aux membres', async () => {
  const { ctx, guild, user, staff, other } = await setup();
  await cmd(ctx, 'report', guild, user, undefined, { user: B, reason: 'Comportement toxique' });
  await assert.rejects(click(ctx, guild, other, 'report:resolve:1'), /équipe de support/);
  const r = await click(ctx, guild, staff, 'report:resolve:1');
  assert.match(JSON.stringify(r.out.updates[0].embeds.map((e) => e.toJSON())), /résolu/);
  assert.equal(r.out.updates[0].components[0].components[0].data.disabled, true);
  assert.equal((await ctx.tickets.getReport(G, 1)).handled_by, 'staff1');
  await assert.rejects(click(ctx, guild, staff, 'report:dismiss:1'), /déjà traité/);
  assert.equal((await ctx.tickets.openReports(G)).length, 0);
});

test('routage interactionCreate : composants du module pris en charge, erreurs affichées à l\'utilisateur', async () => {
  const { ctx, guild, user } = await setup();
  const cat = await ctx.tickets.addCategory(G, { name: 'Support' });
  const ok = comp(guild, user, { customId: `ticket:open:${cat.id}` });
  await interactionCreate.execute(ok, fakeClient);
  assert.ok(ok.out.modal);
  const bad = comp(guild, user, { customId: 'ticket:close', channel: guild.channels.cache.get(PANEL) });
  await interactionCreate.execute(bad, fakeClient);
  assert.match(bad.text(), /plus lié à un ticket/);
  const foreign = comp(guild, user, { customId: 'autre:bouton' });
  foreign.isChatInputCommand = () => false; foreign.isAutocomplete = () => false;
  assert.equal(await interactionCreate.execute(foreign, fakeClient), undefined);
  assert.equal(foreign.out.replies.length, 0);
});

test('anti-spam : trop de clics rapprochés sont refusés', async () => {
  const { ctx, guild, user } = await setup();
  const cat = await ctx.tickets.addCategory(G, { name: 'Support' });
  for (let n = 0; n < 8; n += 1) await click(ctx, guild, user, `ticket:open:${cat.id}`);
  await assert.rejects(click(ctx, guild, user, `ticket:open:${cat.id}`), /Doucement/);
  assert.ok(UserError);
});
