'use strict';
require('./helpers/discordStub');
const test = require('node:test');
const assert = require('node:assert/strict');
const { Database } = require('../src/database');
const { migrate } = require('../src/database/migrator');
const { createContext } = require('../src/context');
const { createLlm } = require('../src/chat/llm');
const C = require('../src/chat/commands');
const { makeGuild } = require('./helpers/fakeGuild');
const { loadCommands } = require('../src/systems/commandLoader');
const { _limiter } = require('../src/systems/dispatch');

const G = 'guild1';
const commands = loadCommands();
const CH = '12345678901234567';
const ADMIN = '111111111111111111';
const MOD = '222222222222222222';
const LUCAS = '333333333333333333';
const EVE = '444444444444444444';
const BANF = 4n; const MODF = 1099511627776n;

/** Modèle simulé : `plan` = suite de réponses ({ text } ou { calls: [[commande, options]] }). */
async function setup(...plan) {
  _limiter.hits.clear();
  const seen = [];
  const llm = {
    available: () => true,
    async complete() { throw new Error('non utilisé'); },
    async run(a) {
      seen.push(structuredClone(a));
      const step = plan.shift();
      if (!step) return null;
      const calls = (step.calls ?? []).map(([commande, options = {}], i) => ({ id: `t${i}`, name: 'executer_commande', input: { commande, options } }));
      return { text: step.text ?? null, calls, content: calls.map((c) => ({ type: 'tool_use', ...c })) };
    },
  };
  const clock = { t: Date.UTC(2026, 0, 1) };
  const db = Database.open(':memory:');
  await migrate(db);
  const ctx = createContext({ db, now: () => clock.t, llm });
  const guild = makeGuild();
  guild.roles.cache = new Map([['555555555555555555', { id: '555555555555555555', name: 'VIP', position: 2 }]]);
  const ch = guild.makeChannel(CH, { name: 'général', type: 0 });
  const mk = (id, name, o) => { const m = guild.makeMember(id, o); m.displayName = name; m.user.username = name.toLowerCase(); m.user.displayAvatarURL = () => null; return m; };
  mk(ADMIN, 'Boss', { pos: 40, perms: ['Administrator'] });
  mk(MOD, 'Modo', { pos: 30, perms: [BANF, MODF] });
  mk(LUCAS, 'Lucas', { pos: 5 });
  mk(EVE, 'Eve', { pos: 5 });
  const posts = []; // une entrée par message du bot, avec toutes ses versions
  const clicks = { answer: 'yes' };
  let n = 0;
  const say = (author, content, { quote = null } = {}) => {
    const member = guild.members.cache.get(author);
    const id = `msg${n += 1}`;
    if (quote) ch.messages.fetch = async (q) => (q === quote.id ? quote : new Map());
    const message = {
      id, content, guild, channel: ch, channelId: CH, author: member.user, member, reactions: [],
      client: { user: { id: 'botid' }, commands, users: { fetch: async () => { throw new Error('inconnu'); } } },
      mentions: { users: new Map(), members: new Map([...guild.members.cache].filter(([k]) => content.includes(k))) },
      reference: quote ? { messageId: quote.id } : null,
      async react(e) { message.reactions.push(e); },
      async reply(p) {
        const post = { versions: [p], edit: async (q) => { post.versions.push(q); return post; }, awaitMessageComponent: async ({ filter }) => {
          const btn = post.versions.at(-1).components[0].components.find((b) => b.data.customId.endsWith(`:${clicks.answer}`));
          const other = { user: { id: EVE }, customId: btn.data.customId };
          assert.equal(filter(other), author === EVE, 'seul l\'auteur peut confirmer');
          const i = { user: { id: author }, customId: btn.data.customId, deferUpdate: async () => {} };
          assert.ok(filter(i));
          return i;
        }, createMessageComponentCollector: () => ({ on() {}, stop() {} }) };
        posts.push(post);
        return post;
      },
    };
    return message;
  };
  const texts = (post) => post.versions.map((v) => `${v.content ?? ''} ${JSON.stringify(v.embeds?.map((e) => e.toJSON()) ?? [])}`);
  const done = (a) => guild.calls.filter((c) => c[0] === a);
  return { ctx, guild, ch, say, posts, texts, seen, clicks, clock, done };
}

test('« oly mute @Lucas 5 min » : exécuté directement avec les droits de l\'auteur, et journalisé', async () => {
  const w = await setup({ calls: [['timeout', { user: `<@${LUCAS}>`, duration: '5m' }]] });
  const r = await w.ctx.chat.handle(w.say(MOD, `oly mute <@${LUCAS}> 5 min`));
  assert.equal(r, '/timeout');
  assert.deepEqual(w.done('timeout').map((c) => c.slice(1, 3)), [[LUCAS, 300_000]]);
  assert.match(w.texts(w.posts[0]).at(-1), /réduit au silence/);
  assert.equal(w.posts[0].versions[0].flags, undefined);
  assert.equal(w.posts[0].versions[0].allowedMentions.repliedUser, false);
  const log = await w.ctx.db.get("SELECT * FROM audit_log WHERE action = 'oly.command'");
  assert.equal(log.actor_id, MOD);
});

test('« oly ban @Lucas 5 min » : une seule confirmation, puis bannissement temporaire ; annulable', async () => {
  const w = await setup({ calls: [['ban', { user: `<@${LUCAS}>`, duration: '5m' }]] }, { calls: [['ban', { user: `<@${LUCAS}>`, duration: '5m' }]] });
  await w.ctx.chat.handle(w.say(MOD, `oly ban <@${LUCAS}> 5 min`));
  assert.equal(w.done('ban').length, 1);
  assert.equal(w.posts.length, 1);
  assert.equal(w.posts[0].versions.length, 2, 'demande puis résultat, dans le même message');
  assert.match(w.texts(w.posts[0])[0], /Confirmer le bannissement/);
  assert.match(w.texts(w.posts[0])[1], /Membre banni/);
  assert.deepEqual(w.posts[0].versions[1].components, []);
  w.clock.t += 10_000; w.clicks.answer = 'no';
  await w.ctx.chat.handle(w.say(MOD, `oly ban <@${LUCAS}> 5 min`));
  assert.equal(w.done('ban').length, 1, 'annulé');
});

test('« oly ajoute l\'article Épée à 5000 sur la boutique » : admin uniquement', async () => {
  const add = { calls: [['admin item-add', { name: 'Épée', price: '5 000' }]] };
  const w = await setup(add, add, { text: 'T\'as pas les droits pour ça 😅' });
  await w.ctx.chat.handle(w.say(ADMIN, 'oly ajoute l\'article Épée à 5000 sur la boutique'));
  const items = async () => (await w.ctx.shop.list(G)).items.filter((i) => i.name === 'Épée');
  assert.equal((await items())[0].base_price ?? (await items())[0].price, 5000);
  // Un membre : la commande ne figure pas dans sa liste et l'appel est refusé même si le modèle le tente.
  await w.ctx.chat.handle(w.say(EVE, 'oly ajoute l\'article Bouclier à 1 sur la boutique'));
  assert.ok(!w.seen[1].system[0].text.includes('admin item-add'));
  assert.match(JSON.stringify(w.seen[2].messages), /pas autorisée/);
  assert.equal((await w.ctx.shop.list(G)).items.some((i) => i.name === 'Bouclier'), false);
  assert.match(w.posts.at(-1).versions[0].content, /pas les droits/);
});

test('sécurité : un membre ne peut ni sanctionner ni administrer, quoi que dise le modèle', async () => {
  for (const call of [['timeout', { user: `<@${LUCAS}>`, duration: '5m' }], ['ban', { user: `<@${LUCAS}>` }], ['admin config-set', { key: 'chat.enabled', value: 'non' }], ['invites bonus', { user: `<@${EVE}>`, amount: 99 }], ['role', { action: 'add', user: `<@${EVE}>`, role: 'VIP' }]]) {
    const w = await setup({ calls: [call] }, { calls: [call] });
    await w.ctx.chat.handle(w.say(EVE, `oly fais-le <@${LUCAS}> <@${EVE}>`));
    assert.equal(w.guild.calls.length, 0, call[0]);
    assert.match(w.posts.at(-1).versions[0].content, /pas autorisée/, call[0]);
  }
});

test('sécurité : la hiérarchie des rôles reste appliquée par la commande elle-même', async () => {
  const w = await setup({ calls: [['timeout', { user: `<@${ADMIN}>`, duration: '5m' }]] });
  await w.ctx.chat.handle(w.say(MOD, `oly mute <@${ADMIN}> 5 min`));
  assert.equal(w.done('timeout').length, 0);
  assert.match(w.texts(w.posts[0]).at(-1), /supérieur ou égal/);
});

test('sécurité : cible venue de l\'historique et non du message → confirmation obligatoire', async () => {
  const w = await setup({ calls: [['timeout', { user: `<@${LUCAS}>`, duration: '1h' }]] });
  w.clicks.answer = 'no';
  await w.ctx.chat.handle(w.say(MOD, 'oly vas-y fais-le'));
  assert.match(w.texts(w.posts[0])[0], /Je lance cette commande/);
  assert.match(w.texts(w.posts[0])[0], new RegExp(LUCAS));
  assert.equal(w.done('timeout').length, 0);
});

test('actions sensibles (kick, réglages) : confirmation d\'Oly avant exécution', async () => {
  const w = await setup({ calls: [['kick', { user: `<@${LUCAS}>` }]] }, { calls: [['admin config-set', { key: 'economy.dailyAmount', value: '750' }]] });
  await w.ctx.chat.handle(w.say(ADMIN, `oly vire <@${LUCAS}>`));
  assert.match(w.texts(w.posts[0])[0], /Je lance cette commande/);
  assert.equal(w.done('kick').length, 1);
  w.clock.t += 5000;
  await w.ctx.chat.handle(w.say(ADMIN, 'oly mets le daily à 750'));
  assert.equal((await w.ctx.settings.get(G)).economy.dailyAmount, 750);
  assert.ok(C.isDirect('timeout') && C.isDirect('casino slots') && !C.isDirect('kick') && !C.isDirect('commande-future'));
});

test('membre désigné par son pseudo : exact accepté, homonymes et inconnus refusés', async () => {
  const w = await setup({ calls: [['timeout', { user: 'lucas', duration: '5m' }]] });
  await w.ctx.chat.handle(w.say(MOD, 'oly mute lucas 5 min'));
  assert.equal(w.done('timeout').length, 1);
  const x = await setup({ calls: [['timeout', { user: 'lucas', duration: '5m' }]] }, { text: 'Lequel ? Mentionne-le.' });
  const twin = x.guild.makeMember('666666666666666666', { pos: 5 }); twin.displayName = 'Lucas92'; twin.user.username = 'lucas92';
  await x.ctx.chat.handle(x.say(MOD, 'oly mute lucas 5 min'));
  assert.equal(x.done('timeout').length, 0);
  assert.match(JSON.stringify(x.seen[1].messages.at(-1)), /Plusieurs membres.*lucas.*lucas92/);
  const y = await setup({ calls: [['timeout', { user: 'zorro', duration: '5m' }]] });
  await y.ctx.chat.handle(y.say(MOD, 'oly mute zorro 5 min'));
  assert.match(y.posts[0].versions[0].content, /Je ne trouve personne/);
});

test('« oly mute-le 10 min » en répondant à un message : l\'auteur cité est la cible', async () => {
  const w = await setup({ calls: [['timeout', { user: `<@${LUCAS}>`, duration: '10m' }]] });
  const quote = { id: 'q1', content: 'spam spam', author: { id: LUCAS, username: 'lucas' }, member: { displayName: 'Lucas' } };
  await w.ctx.chat.handle(w.say(MOD, 'oly mute-le 10 min', { quote }));
  assert.match(w.seen[0].messages[0].content, new RegExp(`Message cité, de Lucas \\(<@${LUCAS}>\\)[^]*spam spam`));
  assert.equal(w.done('timeout')[0][2], 600_000);
});

test('valeurs contrôlées : option inconnue, manquante, hors limites, choix ; correction par le modèle au 2e essai', async () => {
  const w = await setup({ calls: [['slowmode', {}]] }, { calls: [['slowmode', { seconds: 10 }]] });
  await w.ctx.chat.handle(w.say(ADMIN, 'oly mode lent 10 secondes'));
  assert.match(JSON.stringify(w.seen[1].messages.at(-1)), /Il manque.*seconds/);
  assert.equal(w.seen[1].messages.at(-1).content[0].is_error, true);
  assert.deepEqual(w.done('slowmode').map((c) => c.slice(1)), [[CH, 10]]);

  const m = w.say(ADMIN, 'oly test');
  const cfg = await w.ctx.settings.get(G);
  const list = C.available(commands, C.accessOf(m, cfg), cfg);
  const parse = (commande, options) => C.parseCall({ commande, options }, { list, message: m, ref: null, ctx: w.ctx });
  await assert.rejects(parse('timeout', { user: 'moi', duration: '5m', truc: 1 }), /Option inconnue/);
  await assert.rejects(parse('clear', { amount: 5000 }), /au plus 100/);
  await assert.rejects(parse('clear', { amount: 'beaucoup' }), /nombre entier/);
  await assert.rejects(parse('casino coinflip', { bet: '100', side: 'tranche' }), /doit être : Pile, Face/);
  await assert.rejects(parse('panel', {}), /n'existe pas/);
  await assert.rejects(parse('report', { user: 'moi', reason: 'x' }), /n'existe pas/);
  assert.equal((await parse('/casino coinflip', { bet: 100, side: 'Pile' })).values.side, 'pile');
  for (const [v, n] of [['5 000', 5000], ['5.000', 5000], ['5k', 5000], [5000, 5000], ['1,5k', 1500]]) assert.equal((await parse('admin item-add', { name: 'X', price: v })).values.price, n, String(v));
  assert.equal((await parse('role', { action: 'add', user: 'moi', role: 'vip' })).values.role.name, 'VIP');
  assert.equal((await parse('lock', { channel: 'ici' })).values.channel.id, CH);
});

test('objet de la boutique retrouvé malgré la casse et les accents', async () => {
  const w = await setup();
  await w.ctx.shop.add(G, { name: 'Épée dorée', price: 100, description: '', emoji: '🗡️' });
  const m = w.say(ADMIN, 'oly passe l\'épée dorée à 200');
  const cfg = await w.ctx.settings.get(G);
  const list = C.available(commands, C.accessOf(m, cfg), cfg);
  const r = await C.parseCall({ commande: 'admin item-edit', options: { name: 'épée', price: 200 } }, { list, message: m, ref: null, ctx: w.ctx });
  assert.equal(r.values.name, 'Épée dorée');
});

test('membre ordinaire : ses propres commandes marchent ; plusieurs ordres à la suite', async () => {
  const w = await setup({ calls: [['daily'], ['balance']] });
  const r = await w.ctx.chat.handle(w.say(EVE, 'oly prends mon daily et montre mon solde'));
  assert.equal(r, '/daily /balance');
  assert.equal(w.posts.length, 2);
  assert.equal(await w.ctx.db.get("SELECT 1 FROM audit_log WHERE action = 'oly.command'"), undefined);
});

test('conversation normale, module coupé, option désactivée, panne', async () => {
  const w = await setup({ text: 'Mdr t\'as failli toi 😂' });
  assert.equal(await w.ctx.chat.handle(w.say(MOD, 'oly j\'ai failli bannir lucas hier')), 'Mdr t\'as failli toi 😂');
  assert.equal(w.guild.calls.length, 0);
  assert.ok(w.seen[0].system[0].cache_control);
  await w.ctx.settings.set(G, 'modules.casino', 'non');
  const cfg = await w.ctx.settings.get(G);
  assert.ok(![...C.available(commands, { admin: true, mod: true, has: () => true }, cfg).keys()].some((k) => k.startsWith('casino')));
  w.clock.t += 60_000;
  const down = w.say(ADMIN, 'oly ban');
  assert.equal(await w.ctx.chat.handle(down), null);
  assert.deepEqual(down.reactions, ['⚠️']);
  const fast = w.say(ADMIN, 'oly encore');
  await w.ctx.chat.handle(fast);
  assert.deepEqual(fast.reactions, ['⏳'], 'le staff voit que l\'ordre n\'est pas passé');
  await w.ctx.settings.set(G, 'chat.commands', 'non');
  w.clock.t += 60_000;
  assert.equal(await w.ctx.chat.handle(w.say(ADMIN, 'oly salut')), null, 'mode conversation seule');
  assert.equal(w.seen.length, 2);
});

test('rôle modérateur configuré sans permission Discord : modération oui, administration non', async () => {
  const w = await setup();
  await w.ctx.settings.set(G, 'roles.modRoleIds', '777777777777777777');
  w.guild.members.cache.get(EVE).roles.cache.set('777777777777777777', {});
  const cfg = await w.ctx.settings.get(G);
  const list = C.available(commands, C.accessOf(w.say(EVE, 'oly'), cfg), cfg);
  assert.ok(list.has('timeout') && list.has('ban') && !list.has('automod toggle') && !list.has('admin take') && !list.has('promo setup'));
});

test('client API avec outils : requête, appels extraits, réponse tronquée ignorée', async () => {
  let body;
  const reply = (stop) => async (u, init) => { body = JSON.parse(init.body); return { ok: true, json: async () => ({ stop_reason: stop, content: [{ type: 'text', text: 'ok' }, { type: 'tool_use', id: 'a', name: 'executer_commande', input: { commande: 'daily', options: {} } }] }) }; };
  const a = await createLlm({ apiKey: 'k', model: 'm', fetchImpl: reply('tool_use') }).run({ system: 'S', messages: [], tools: [C.TOOL] });
  assert.equal(body.tools[0].name, 'executer_commande');
  assert.deepEqual(a.calls[0], { id: 'a', name: 'executer_commande', input: { commande: 'daily', options: {} } });
  const t = await createLlm({ apiKey: 'k', fetchImpl: reply('max_tokens') }).run({ system: 'S', messages: [], tools: [] });
  assert.deepEqual(t.calls, []);
  assert.equal(await createLlm({ apiKey: 'k', fetchImpl: async () => ({ ok: false, status: 500 }) }).run({}), null);
});

test('liste DIRECT : chaque entrée correspond à une vraie commande', async () => {
  const w = await setup();
  const list = C.available(commands, { admin: true, mod: true, has: () => true }, await w.ctx.settings.get(G));
  for (const p of C.DIRECT) assert.ok(p.endsWith(' *') ? [...list.keys()].some((k) => k.startsWith(p.slice(0, -1))) : list.has(p), p);
});
