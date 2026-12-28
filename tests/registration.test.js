'use strict';
require('./helpers/discordStub');
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadCommands } = require('../src/systems/commandLoader');
const ready = require('../src/events/ready');

test('commandes slash : enregistrées pour le serveur, donc visibles de tous les membres', () => {
  const commands = loadCommands();
  const body = ready.registrationBody(commands);
  assert.equal(body.length, commands.size);
  for (const c of body) { assert.deepEqual(c.integration_types, [0], c.name); assert.deepEqual(c.contexts, [0], c.name); assert.ok(c.name && c.description); }
  assert.equal(ready.reach(new Map([['a', { integrationTypes: [0] }], ['b', { integrationTypes: [1] }], ['c', {}]])), '3 · serveur×1, utilisateur×1, non précisé×1');
});
