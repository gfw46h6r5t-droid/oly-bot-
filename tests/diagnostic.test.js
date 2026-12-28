'use strict';
require('./helpers/discordStub');
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeCtx, G, A, B } = require('./helpers/ctx');
const { inspect, toLines } = require('../src/diagnostic/access');

test('diagnostic : droits réels par salon, membres, utilisation ; ne modifie rien', async () => {
  const ctx = await makeCtx();
  const has = (...l) => ({ has: (f) => l.includes(f) });
  const FULL = ['ViewChannel', 'SendMessages', 'UseApplicationCommands', 'EmbedLinks', 'AttachFiles', 'ReadMessageHistory', 'ManageRoles', 'ManageChannels'];
  const role = { id: 'r1', name: 'Membre', position: 1, permissions: has(...FULL) };
  const me = { id: 'bot', roles: { highest: { position: 5 } }, permissions: has(...FULL) };
  await ctx.access.save(G, { member_role_id: 'r1' });
  await ctx.economy?.credit?.(G, A, 1, 'test');
  const member = (id, admin) => ({ id, user: { bot: false }, pending: false, permissions: { has: (f) => admin || f !== 'Administrator' }, roles: { cache: new Map(admin ? [] : [['r1', role]]) } });
  const people = new Map([[A, member(A, false)], [B, member(B, true)]]);
  const guild = {
    id: G, ownerId: 'o', verificationLevel: 2, members: { me, cache: people, fetch: async () => people },
    roles: { everyone: { id: G, permissions: has('SendMessages', 'UseApplicationCommands') }, cache: new Map([['r1', role]]) },
    channels: { cache: new Map([['c1', { id: 'c1', name: 'général', type: 0, permissionsFor: (x) => (x === me ? has('ViewChannel', 'SendMessages') : x === people.get(A) ? has('ViewChannel', 'SendMessages') : has(...FULL)) }]]) },
  };
  const client = { application: { id: 'app', commands: { permissions: { fetch: async () => new Map([['app', [{ id: G, type: 1, permission: false }]]]) } } } };
  const text = toLines(await inspect(ctx, client, guild)).join('\n');
  assert.match(text, /@everyone sans voir \| membre ok \| bot ok/);
  assert.match(text, /"total":2,"withRole":1/);
  assert.match(text, /refusé type 1 @everyone/);
  assert.match(text, /#général \(c1\) : membre ok \| bot sans liens intégrés, images, historique \| bloqués : commandes 1\/1/);
  assert.match(text, /utilisation sur 24 h : économie \d+ membre/);
});
