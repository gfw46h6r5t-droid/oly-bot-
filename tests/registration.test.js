'use strict';
require('./helpers/discordStub');
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadCommands } = require('../src/systems/commandLoader');
const { registerAll, globalBodyOf } = require('../src/systems/registerCommands');
const guildCreate = require('../src/events/guildCreate');

function world(refuse = []) {
  const commands = loadCommands();
  const sets = {};
  const save = (where) => async (body) => { if (refuse.includes(where)) throw Object.assign(new Error('Missing Access'), { code: 50001 }); sets[where] = body; return new Map(body.map((c, i) => [i, { ...c, defaultMemberPermissions: c.default_member_permissions ?? null }])); };
  const guild = (id) => ({ id, name: id, commands: { set: save(id) } });
  return { commands, sets, guild, client: { commands, guilds: { cache: new Map([['g1', guild('g1')], ['g2', guild('g2')]]) }, application: { commands: { set: save('global') } } } };
}

test('commandes slash : enregistrées sur chaque serveur, liste globale vidée (pas de doublon)', async () => {
  const w = world();
  assert.deepEqual(await registerAll(w.client), { failed: 0 });
  assert.equal(w.sets.g1.length, w.commands.size); assert.equal(w.sets.g2.length, w.commands.size);
  assert.deepEqual(w.sets.global, []);
  assert.ok(w.sets.g1.length <= 100, 'limite de Discord');
  for (const n of ['daily', 'work', 'casino', 'stats', 'help']) assert.equal(w.sets.g1.find((c) => c.name === n)?.default_member_permissions ?? null, null, `${n} visible de tous`);
});

test('commandes slash : secours global (portée serveur) si un serveur refuse ; nouveau serveur équipé à l\'arrivée', async () => {
  const w = world(['g2']);
  assert.deepEqual(await registerAll(w.client), { failed: 1 });
  assert.equal(w.sets.global.length, w.commands.size);
  for (const c of globalBodyOf(w.commands)) assert.deepEqual([c.integration_types, c.contexts], [[0], [0]], c.name);
  await guildCreate.execute({ ...w.guild('g3'), invites: { fetch: async () => new Map() } }, w.client);
  assert.equal(w.sets.g3?.length ?? 0, require('../src/config/env').env.autoDeployCommands ? w.commands.size : 0);
});
