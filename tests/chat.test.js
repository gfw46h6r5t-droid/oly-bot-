'use strict';
require('./helpers/discordStub');
const test = require('node:test');
const assert = require('node:assert/strict');
const { Database } = require('../src/database');
const { migrate } = require('../src/database/migrator');
const { createContext } = require('../src/context');
const { createLlm } = require('../src/chat/llm');
const { sanitize } = require('../src/chat/chat');
const { makeInteraction } = require('./helpers/fakeInteraction');
const { makeGuild } = require('./helpers/fakeGuild');
const { loadCommands } = require('../src/systems/commandLoader');
const messageCreate = require('../src/events/messageCreate');

const G = 'guild1';
const CH = '12345678901234567';
const commands = loadCommands();

async function setup({ answer = 'Haha, courage pour la suite 😏', available = true } = {}) {
  const calls = [];
  const llm = { available: () => available, async complete(a) { calls.push(a); return typeof answer === 'function' ? answer(a) : answer; } };
  const clock = { t: Date.UTC(2026, 0, 1) };
  const db = Database.open(':memory:');
  await migrate(db);
  const ctx = createContext({ db, now: () => clock.t, llm });
  ctx.clock = clock;
  const guild = makeGuild();
  const ch = guild.makeChannel(CH);
  const replies = [];
  const mk = (content, { author = 'u1', bot = false, id = `m${Math.random()}`, mentionBot = false, repliedToBot = false, channel = ch } = {}) => ({
    id, content, guild, channel, channelId: channel.id, author: { id: author, username: `user_${author}`, bot }, member: { displayName: `Pseudo ${author}` },
    client: { user: { id: 'botid' } }, mentions: { users: { has: (i) => mentionBot && i === 'botid' }, repliedUser: repliedToBot ? { id: 'botid' } : null },
    async reply(p) { replies.push(p); },
  });
  return { ctx, llm, calls, replies, guild, ch, mk, clock };
}

test('mot « oly » : réponse générée à partir du message et du contexte, sans mention de masse', async () => {
  const { ctx, calls, replies, ch, mk } = await setup();
  ch.msgs.push({ id: 'p2', content: 'bon match hier', author: { id: 'u2', username: 'bob' }, member: null });
  ch.msgs.push({ id: 'p1', content: 'ouais gg', author: { id: 'u3', username: 'carl', bot: false } });
  const out = await ctx.chat.handle(mk('oly t\'es vraiment nul, ferme-la'));
  assert.equal(out, 'Haha, courage pour la suite 😏');
  assert.equal(replies.length, 1);
  assert.deepEqual(replies[0].allowedMentions, { parse: [], repliedUser: false });
  assert.match(calls[0].prompt, /t'es vraiment nul, ferme-la/);
  assert.match(calls[0].prompt, /bon match hier/);
  assert.match(calls[0].system, /Tu es Oly/);
  assert.match(calls[0].system, /insulte/i);
});

test('déclenchement : mot entier uniquement, mention du bot, réponse à un de ses messages', async () => {
  const { ctx, replies, mk } = await setup();
  for (const [text, opts] of [['olympique de marseille', {}], ['salut tout le monde', {}], ['bonjour', { author: 'u9' }]]) {
    assert.equal(await ctx.chat.handle(mk(text, opts)), null, text);
  }
  assert.equal(replies.length, 0);
  assert.ok(await ctx.chat.handle(mk('Oly, ça va ?', { author: 'a' })));
  assert.ok(await ctx.chat.handle(mk('hé OLY!', { author: 'b' })));
  assert.ok(await ctx.chat.handle(mk('<@botid> tu fais quoi', { author: 'c', mentionBot: true })));
  assert.ok(await ctx.chat.handle(mk('et toi ?', { author: 'd', repliedToBot: true })));
  await ctx.settings.set(G, 'chat.replyToMentions', 'non');
  assert.equal(await ctx.chat.handle(mk('<@botid> hello', { author: 'e', mentionBot: true })), null);
});

test('ignore bots, messages vides, module/chat désactivés, absence de clé', async () => {
  const { ctx, mk, calls } = await setup();
  assert.equal(await ctx.chat.handle(mk('oly salut', { bot: true })), null);
  assert.equal(await ctx.chat.handle(mk('', { author: 'z', mentionBot: true })), null);
  await ctx.settings.set(G, 'chat.enabled', 'non');
  assert.equal(await ctx.chat.handle(mk('oly salut', { author: 'q' })), null);
  await ctx.settings.set(G, 'chat.enabled', 'oui');
  await ctx.settings.set(G, 'modules.chat', 'non');
  assert.equal(await ctx.chat.handle(mk('oly salut', { author: 'r' })), null);
  assert.equal(calls.length, 0);
  const s2 = await setup({ available: false });
  assert.equal(await s2.ctx.chat.handle(s2.mk('oly salut')), null);
  assert.equal(s2.calls.length, 0);
});

test('limites : délai par membre, plafond horaire, salons autorisés', async () => {
  const { ctx, mk, clock, ch, guild } = await setup();
  assert.ok(await ctx.chat.handle(mk('oly 1')));
  assert.equal(await ctx.chat.handle(mk('oly 2')), null, 'délai');
  clock.t += 9000;
  assert.ok(await ctx.chat.handle(mk('oly 3')));
  await ctx.settings.set(G, 'chat.maxPerHour', '2');
  clock.t += 9000;
  assert.equal(await ctx.chat.handle(mk('oly 4')), null, 'plafond');
  clock.t += 3_600_001;
  await ctx.settings.set(G, 'chat.channelIds', '99999999999999999');
  assert.equal(await ctx.chat.handle(mk('oly 5')), null, 'salon non autorisé');
  await ctx.settings.set(G, 'chat.channelIds', CH);
  clock.t += 9000;
  assert.ok(await ctx.chat.handle(mk('oly 6', { channel: ch })));
  void guild;
});

test('réponse nettoyée : @everyone neutralisé, vide ignoré, panne de l\'API sans réponse', async () => {
  assert.ok(!sanitize('salut @everyone et @here <@&123>').includes('@everyone'));
  assert.equal(sanitize('x'.repeat(5000)).length, 1800);
  const a = await setup({ answer: '   ' });
  assert.equal(await a.ctx.chat.handle(a.mk('oly yo')), null);
  assert.equal(a.replies.length, 0);
  const b = await setup({ answer: () => { throw new Error('boom'); } });
  assert.equal(await b.ctx.chat.handle(b.mk('oly yo')), null);
});

test('personnalité par défaut : méchante, avec des limites qui restent même si la personnalité change', async () => {
  const { ctx, calls, mk } = await setup();
  await ctx.chat.handle(mk('oly bonjour'));
  assert.match(calls[0].system, /ultra méchant/);
  await ctx.settings.set(G, 'chat.persona', 'Tu es pire que tout.');
  await ctx.chat.handle(mk('oly bonjour', { author: 'u2' }));
  assert.ok(!calls[1].system.includes('ultra méchant'));
  for (const c of calls) { assert.match(c.system, /jamais d'attaque sur l'origine/); assert.match(c.system, /3114/); }
});

test('personnalité et mot déclencheur personnalisés', async () => {
  const { ctx, calls, mk } = await setup();
  await ctx.settings.set(G, 'chat.persona', 'Tu es un pirate sarcastique.');
  await ctx.settings.set(G, 'chat.triggerWord', 'capitaine');
  assert.equal(await ctx.chat.handle(mk('oly salut')), null);
  assert.ok(await ctx.chat.handle(mk('Capitaine, on part ?', { author: 'p' })));
  assert.match(calls[0].system, /pirate sarcastique/);
});

test('événement messageCreate : AutoMod supprime → pas de réponse ; simple signalement → réponse', async () => {
  const { ctx, replies, mk } = await setup();
  const client = { ctx };
  const msg = mk('oly salut', { author: 'm1' });
  msg.delete = async () => {};
  await messageCreate.execute(msg, client);
  assert.equal(replies.length, 1);
  const orig = ctx.automod.check;
  ctx.automod.check = () => ({ rule: 'insults', action: 'delete', reason: 'test' });
  await ctx.settings.set(G, 'automod.enabled', 'oui');
  await messageCreate.execute(mk('oly salut', { author: 'm2' }), client);
  assert.equal(replies.length, 1, 'aucune réponse à un message supprimé');
  ctx.automod.check = orig;
});

test('client API : requête correcte, réponse lue, erreurs et absence de clé tolérées', async () => {
  let seen;
  const ok = createLlm({ apiKey: 'k', model: 'm', fetchImpl: async (url, init) => { seen = { url, init }; return { ok: true, json: async () => ({ content: [{ type: 'text', text: ' Salut ' }] }) }; } });
  assert.equal(await ok.complete({ system: 'S', prompt: 'P' }), 'Salut');
  assert.equal(seen.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(seen.init.headers['x-api-key'], 'k');
  const body = JSON.parse(seen.init.body);
  assert.equal(body.model, 'm'); assert.equal(body.system, 'S'); assert.equal(body.messages[0].content, 'P');
  assert.equal(await createLlm({ apiKey: 'k', fetchImpl: async () => ({ ok: false, status: 429 }) }).complete({ system: '', prompt: '' }), null);
  assert.equal(await createLlm({ apiKey: 'k', fetchImpl: async () => { throw new Error('réseau'); } }).complete({ system: '', prompt: '' }), null);
  const none = createLlm({ apiKey: '' });
  assert.equal(none.available(), false);
  assert.equal(await none.complete({ system: '', prompt: '' }), null);
});

test('/oly : réglages réservés aux admins (salons, personnalité, mot, délai, état)', async () => {
  const { ctx, guild } = await setup();
  const admin = guild.makeMember('adm', { perms: ['Administrator'] });
  const user = guild.makeMember('usr');
  const run = async (m, sub, options = {}) => { const i = makeInteraction(ctx, { guild, actor: m, user: m.id, sub, options }); i.client.commands = commands; await commands.get('oly').execute(i, ctx); return i; };
  await assert.rejects(run(user, 'status'), /administrateurs/);
  assert.match((await run(admin, 'status')).text(), /Clé API/);
  await run(admin, 'channel', { channel: { id: CH, isTextBased: () => true } });
  assert.deepEqual((await ctx.settings.get(G)).chat.channelIds, [CH]);
  await run(admin, 'all-channels');
  assert.deepEqual((await ctx.settings.get(G)).chat.channelIds, []);
  await run(admin, 'persona', { text: 'Sarcastique et fan de foot' });
  assert.equal((await ctx.settings.get(G)).chat.persona, 'Sarcastique et fan de foot');
  await run(admin, 'persona', { text: 'aucun' });
  assert.equal((await ctx.settings.get(G)).chat.persona, '');
  await run(admin, 'word', { word: 'Olivier' });
  await run(admin, 'cooldown', { seconds: 20 });
  await run(admin, 'toggle', { enabled: false });
  const c = (await ctx.settings.get(G)).chat;
  assert.equal(c.triggerWord, 'Olivier'); assert.equal(c.cooldownSec, 20); assert.equal(c.enabled, false);
});
