'use strict';
require('./helpers/discordStub');
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeCtx, G, A, B, DAY } = require('./helpers/ctx');
const { makeInteraction } = require('./helpers/fakeInteraction');
const { makeGuild } = require('./helpers/fakeGuild');
const { loadCommands } = require('../src/systems/commandLoader');
const greet = require('../src/greetings/greetings');
const joinEvent = require('../src/events/guildMemberAdd');
const leaveEvent = require('../src/events/guildMemberRemove');

const commands = loadCommands();
const CH = '12345678901234567';

async function setup() {
  const ctx = await makeCtx();
  const guild = makeGuild(); guild.memberCount = 42;
  const ch = guild.makeChannel(CH); guild.channels.cache.set(CH, ch);
  const admin = guild.makeMember(A, { pos: 20, perms: ['Administrator'] });
  return { ctx, guild, ch, admin };
}
async function run(ctx, opts) {
  const i = makeInteraction(ctx, opts); i.client.commands = commands;
  await commands.get('welcome').execute(i, ctx);
  return i;
}
const enable = async (ctx, kind) => { await ctx.settings.set(G, `${kind}.channelId`, CH); await ctx.settings.set(G, `${kind}.enabled`, 'oui'); };
const payloadText = (p) => (p.content ?? p.embeds.map((e) => JSON.stringify(e.toJSON())).join(' '));

test('modèles : variables, retours à la ligne, inconnues conservées, mentions de masse neutralisées', () => {
  assert.equal(greet.render('Salut {user} ({count}) {inconnu}', { user: '<@1>', count: 5 }), 'Salut <@1> (5) {inconnu}');
  assert.equal(greet.render('a\\nb', {}), 'a\nb');
  assert.ok(!greet.render('@everyone et @here', {}).includes('@everyone'));
  assert.deepEqual(greet.unknownVariables('welcome', '{user} {foo} {joined}'), ['foo', 'joined']);
  assert.deepEqual(greet.unknownVariables('goodbye', '{joined} {username}'), []);
});

test('désactivé par défaut : aucun message tant que rien n\'est configuré', async () => {
  const { ctx, guild, ch } = await setup();
  const m = guild.makeMember('newbie', { pos: 1 });
  assert.deepEqual(await greet.sendGreeting(ctx, 'welcome', m), { sent: false, reason: 'disabled' });
  await ctx.settings.set(G, 'welcome.enabled', 'oui');
  assert.equal((await greet.sendGreeting(ctx, 'welcome', m)).reason, 'disabled', 'activé mais sans salon');
  assert.equal(ch.id, CH);
  assert.equal(guild.sent.length, 0);
});

test('bienvenue : cadre avec variables, mention du membre, nombre de membres', async () => {
  const { ctx, guild } = await setup(); await enable(ctx, 'welcome');
  await ctx.settings.set(G, 'welcome.message', 'Hey {user} ! {count} membres sur {server}\\nBienvenue {username}');
  const m = guild.makeMember('newbie', { pos: 1 });
  const r = await greet.sendGreeting(ctx, 'welcome', m);
  assert.equal(r.sent, true);
  const text = payloadText(guild.sent[0]);
  assert.match(text, /<@newbie>/); assert.match(text, /42 membres/); assert.match(text, /Serveur test/); assert.match(text, /\\n/);
  assert.deepEqual(guild.sent[0].allowedMentions, { users: ['newbie'] });
  assert.ok(guild.sent[0].embeds, 'cadre par défaut');
});

test('texte simple, départ avec durée passée sur le serveur', async () => {
  const { ctx, guild } = await setup(); await enable(ctx, 'goodbye');
  await ctx.settings.set(G, 'goodbye.useEmbed', 'non');
  await ctx.settings.set(G, 'goodbye.message', '{username} part après {joined}. Reste {count} membres.');
  const m = guild.makeMember('leaver', { pos: 1 }); m.joinedTimestamp = ctx.now() - 3 * DAY;
  await greet.sendGreeting(ctx, 'goodbye', m);
  assert.equal(guild.sent[0].embeds, undefined);
  assert.match(guild.sent[0].content, /3 j/); assert.match(guild.sent[0].content, /42 membres/);
  assert.deepEqual(guild.sent[0].allowedMentions, { users: [] });
});

test('message privé de bienvenue, MP fermés tolérés, bots ignorés, module désactivable', async () => {
  const { ctx, guild } = await setup(); await enable(ctx, 'welcome');
  await ctx.settings.set(G, 'welcome.dmEnabled', 'oui');
  const m = guild.makeMember('dmuser', { pos: 1 });
  assert.equal((await greet.sendGreeting(ctx, 'welcome', m)).dm, true);
  const shy = guild.makeMember('shy', { pos: 1, dmFails: true });
  const r = await greet.sendGreeting(ctx, 'welcome', shy);
  assert.equal(r.sent, true); assert.equal(r.dm, false);
  assert.equal((await greet.sendGreeting(ctx, 'welcome', guild.makeMember('robot', { bot: true }))).reason, 'bot');
  await ctx.settings.set(G, 'modules.welcome', 'non');
  assert.equal((await greet.sendGreeting(ctx, 'welcome', m)).reason, 'module');
});

test('salon supprimé ou inaccessible : pas d\'erreur', async () => {
  const { ctx, guild, ch } = await setup(); await enable(ctx, 'welcome');
  ch.send = async () => { throw new Error('Missing Access'); };
  const r = await greet.sendGreeting(ctx, 'welcome', guild.makeMember('x1', { pos: 1 }));
  assert.equal(r.sent, false); assert.equal(r.reason, 'send-failed');
  guild.channels.cache.delete(CH);
  assert.equal((await greet.sendGreeting(ctx, 'welcome', guild.makeMember('x2', { pos: 1 }))).reason, 'channel');
});

test('événements : arrivée et départ ; pas de bienvenue pendant un raid ni pour un membre sanctionné', async () => {
  const { ctx, guild } = await setup(); await enable(ctx, 'welcome'); await enable(ctx, 'goodbye');
  const client = { ctx };
  await joinEvent.execute(guild.makeMember('ok1', { pos: 1 }), client);
  assert.equal(guild.sent.length, 1);
  await leaveEvent.execute(guild.makeMember('ok1', { pos: 1 }), client);
  assert.equal(guild.sent.length, 2);

  await ctx.settings.set(G, 'moderation.raidJoinThreshold', '3');
  for (let i = 0; i < 4; i += 1) await joinEvent.execute(guild.makeMember(`raid${i}`, { pos: 1 }), client);
  const welcomes = guild.sent.filter((m) => m.channel === CH);
  assert.equal(welcomes.length, 3, 'bienvenue + départ de ok1, puis seul l\'arrivant précédant le seuil du raid est accueilli');
  assert.ok(ctx.protection.raidActive(G, ctx.now()));
});

test('/welcome : configuration complète et aperçu', async () => {
  const { ctx, guild, admin } = await setup();
  const base = { user: A, admin: true, guild, actor: admin };
  await assert.rejects(run(ctx, { user: B, sub: 'status' }), /administrateurs/);
  assert.match((await run(ctx, { ...base, sub: 'status' })).text(), /Bienvenue/);
  await assert.rejects(run(ctx, { ...base, sub: 'toggle', options: { type: 'welcome', enabled: true } }), /salon/);
  assert.match((await run(ctx, { ...base, sub: 'channel', options: { type: 'welcome', channel: { id: CH, isTextBased: () => true } } })).text(), /Salon de bienvenue/);
  assert.match((await run(ctx, { ...base, sub: 'toggle', options: { type: 'welcome', enabled: true } })).text(), /Activé/);
  const msg = await run(ctx, { ...base, sub: 'message', options: { type: 'welcome', text: 'Coucou {user} {nimporte}' } });
  assert.match(msg.text(), /Variables inconnues/);
  assert.equal((await ctx.settings.get(G)).welcome.message, 'Coucou {user} {nimporte}');
  await run(ctx, { ...base, sub: 'style', options: { type: 'welcome', embed: false, title: 'Salut' } });
  assert.equal((await ctx.settings.get(G)).welcome.useEmbed, false);
  await run(ctx, { ...base, sub: 'style', options: { type: 'goodbye', image: 'https://exemple.fr/a.png' } });
  assert.equal((await ctx.settings.get(G)).goodbye.imageUrl, 'https://exemple.fr/a.png');
  await run(ctx, { ...base, sub: 'style', options: { type: 'goodbye', image: 'aucun' } });
  assert.equal((await ctx.settings.get(G)).goodbye.imageUrl, null);
  await assert.rejects(run(ctx, { ...base, sub: 'style', options: { type: 'goodbye', image: 'http://pas-https.fr' } }), /https/);
  await assert.rejects(run(ctx, { ...base, sub: 'style', options: { type: 'goodbye' } }), /Indique/);
  await run(ctx, { ...base, sub: 'dm', options: { enabled: true, text: 'MP {username}' } });
  assert.deepEqual([(await ctx.settings.get(G)).welcome.dmEnabled, (await ctx.settings.get(G)).welcome.dmMessage], [true, 'MP {username}']);
  const prev = await run(ctx, { ...base, sub: 'preview', options: { type: 'welcome' } });
  assert.match(prev.last().content, /Coucou <@userA>/);
  const prev2 = await run(ctx, { ...base, sub: 'preview', options: { type: 'goodbye' } });
  assert.ok(prev2.last().embeds.length);
  assert.match((await run(ctx, { ...base, sub: 'variables' })).text(), /\{count\}/);
  await assert.rejects(run(ctx, { ...base, sub: 'channel', options: { type: 'goodbye', channel: { id: CH, isTextBased: () => false } } }), /textuel/);
});

test('réglages : « aucun » efface un salon ou une image', async () => {
  const ctx = await makeCtx();
  await ctx.settings.set(G, 'welcome.channelId', CH);
  assert.equal((await ctx.settings.get(G)).welcome.channelId, CH);
  await ctx.settings.set(G, 'welcome.channelId', 'aucun');
  assert.equal((await ctx.settings.get(G)).welcome.channelId, null);
  await assert.rejects(ctx.settings.set(G, 'welcome.channelId', 'abc'), /invalide/);
});
