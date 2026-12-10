'use strict';
require('./helpers/discordStub');
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeCtx, G } = require('./helpers/ctx');
const { makeInteraction } = require('./helpers/fakeInteraction');
const { loadCommands } = require('../src/systems/commandLoader');
const schema = require('../src/config/settingsSchema');
const { SECTIONS, keysOf, sectionOfKey, editorOf } = require('../src/panel/sections');
const views = require('../src/panel/views');
const interactionCreate = require('../src/events/interactionCreate');

const commands = loadCommands();
const CH = '12345678901234567';
const CH2 = '22345678901234567';
const ROLE = '32345678901234567';

function comp(ctx, customId, { kind = 'button', values = [], fields = {}, admin = true } = {}) {
  const out = { updates: [], replies: [], modal: null };
  const i = {
    customId, guildId: G, user: { id: 'adm' }, values, out, inGuild: () => true, deferred: false, replied: false,
    member: { id: 'adm', roles: { cache: new Map() } },
    memberPermissions: { has: (p) => admin && p === 'Administrator' },
    isAutocomplete: () => false, isChatInputCommand: () => false,
    isButton: () => kind === 'button', isAnySelectMenu: () => kind === 'select', isStringSelectMenu: () => kind === 'select', isModalSubmit: () => kind === 'modal',
    fields: { getTextInputValue: (k) => fields[k] ?? '' },
    async update(p) { out.updates.push(p); }, async reply(p) { i.replied = true; out.replies.push(p); }, async showModal(m) { out.modal = m; },
    last: () => out.updates.at(-1) ?? out.replies.at(-1),
    text: () => JSON.stringify((i.last()?.embeds ?? []).map((e) => e.toJSON())),
  };
  return i;
}
const client = (ctx) => ({ ctx, commands });
const go = async (ctx, id, opts) => { const i = comp(ctx, id, opts); await interactionCreate.execute(i, client(ctx)); return i; };
const optionsOf = (payload, row = 0) => payload.components[row].components[0].data.options;

test('sections : chaque réglage appartient à exactement une section ; éditeurs adaptés', () => {
  for (const k of Object.keys(schema)) {
    const owners = SECTIONS.filter((s) => s.prefixes.some((p) => k.startsWith(p)));
    assert.equal(owners.length, 1, k);
  }
  assert.equal(sectionOfKey('levels.xpMin').id, 'levels');
  assert.equal(editorOf('levels.enabled'), 'bool');
  assert.equal(editorOf('levels.announce'), 'enum');
  assert.equal(editorOf('levels.announceChannelId'), 'channel');
  assert.equal(editorOf('tickets.categoryChannelId'), 'category');
  assert.equal(editorOf('roles.supportRoleIds'), 'role');
  assert.equal(editorOf('levels.ignoredRoleIds'), 'role');
  assert.equal(editorOf('economy.dailyAmount'), 'text');
  assert.equal(editorOf('inconnu.x'), null);
});

test('limites Discord respectées sur toutes les vues (menus, boutons, libellés)', async () => {
  const ctx = await makeCtx();
  const check = (p) => {
    assert.ok(p.components.length <= 5);
    for (const r of p.components) {
      assert.ok(r.components.length >= 1 && r.components.length <= 5);
      for (const c of r.components) {
        assert.ok(c.data.customId.length <= 100, c.data.customId);
        if (c.data.label) assert.ok(c.data.label.length <= 80);
        for (const o of c.data.options ?? []) { assert.ok(o.label.length >= 1 && o.label.length <= 100); assert.ok(!o.description || o.description.length <= 100); }
        assert.ok((c.data.options?.length ?? 0) <= 25);
      }
    }
    const ids = p.components.flatMap((r) => r.components.map((c) => c.data.customId));
    assert.equal(new Set(ids).size, ids.length, 'identifiants uniques');
    for (const e of p.embeds) assert.ok((e.toJSON().description ?? '').length <= 4096);
  };
  check(await views.home(ctx, G));
  for (const s of SECTIONS) {
    const pages = Math.ceil(keysOf(s.id).length / views.PAGE);
    for (let p = 0; p < pages; p += 1) check(await views.section(ctx, G, s.id, p));
  }
  for (const k of Object.keys(schema)) {
    const ed = await views.editor(ctx, G, sectionOfKey(k).id, 0, k);
    if (editorOf(k) === 'bool') continue;
    if (ed.modal) {
      assert.ok(ed.modal.data.title.length <= 45);
      const input = ed.modal.components[0].components[0].data;
      assert.ok(input.label.length <= 45, k);
      if (input.value) assert.ok(input.value.length <= input.maxLength, k);
    } else check(ed.payload);
  }
});

test('/panel : réservé aux admins, accueil avec modules et sections', async () => {
  const ctx = await makeCtx();
  const user = makeInteraction(ctx, { user: 'u1' });
  await assert.rejects(commands.get('panel').execute(user, ctx), /administrateurs/);
  const i = makeInteraction(ctx, { user: 'adm', admin: true });
  await commands.get('panel').execute(i, ctx);
  const p = i.last();
  assert.equal(p.flags, 64, 'éphémère');
  assert.match(i.text(), /Panneau de configuration/);
  assert.equal(optionsOf(p).length, SECTIONS.length);
  assert.equal(p.components[1].components.length + p.components[2].components.length, 10);
  const direct = makeInteraction(ctx, { user: 'adm', admin: true, options: { section: 'levels' } });
  await commands.get('panel').execute(direct, ctx);
  assert.match(direct.text(), /Niveaux/);
});

test('navigation : section, pages, retour à l\'accueil, fermeture', async () => {
  const ctx = await makeCtx();
  const s = await go(ctx, 'panel:section', { kind: 'select', values: ['economy'] });
  assert.match(s.text(), /Économie · page 1\/\d/);
  const p2 = await go(ctx, 'panel:sec:economy:1');
  assert.match(p2.text(), /page 2\/\d/);
  assert.match((await go(ctx, 'panel:home')).text(), /Panneau de configuration/);
  const c = await go(ctx, 'panel:close');
  assert.deepEqual(c.last().components, []);
});

test('modules : activation / désactivation depuis l\'accueil et une section', async () => {
  const ctx = await makeCtx();
  const off = await go(ctx, 'panel:mod:casino:home');
  assert.equal((await ctx.settings.get(G)).modules.casino, false);
  assert.match(off.text(), /Casino\*\* désactivé/);
  await go(ctx, 'panel:mod:casino:casino');
  assert.equal((await ctx.settings.get(G)).modules.casino, true);
  const r = await go(ctx, 'panel:mod:admin:home');
  assert.match(JSON.stringify(r.out.replies), /Module inconnu/);
});

test('réglage oui/non : bascule immédiate', async () => {
  const ctx = await makeCtx();
  const i = await go(ctx, 'panel:edit:levels:0', { kind: 'select', values: ['levels.enabled'] });
  assert.equal((await ctx.settings.get(G)).levels.enabled, false);
  assert.match(i.text(), /✅/);
  await go(ctx, 'panel:edit:levels:0', { kind: 'select', values: ['levels.enabled'] });
  assert.equal((await ctx.settings.get(G)).levels.enabled, true);
});

test('réglage numérique / texte : formulaire prérempli, validation, valeur enregistrée', async () => {
  const ctx = await makeCtx();
  const open = await go(ctx, 'panel:edit:levels:0', { kind: 'select', values: ['levels.xpMin'] });
  const input = open.out.modal.components[0].components[0].data;
  assert.equal(open.out.modal.data.customId, 'panel:modal:levels:0:levels.xpMin');
  assert.equal(input.value, '15');
  await go(ctx, 'panel:modal:levels:0:levels.xpMin', { kind: 'modal', fields: { value: '30' } });
  assert.equal((await ctx.settings.get(G)).levels.xpMin, 30);
  const bad = await go(ctx, 'panel:modal:levels:0:levels.xpMin', { kind: 'modal', fields: { value: '99999' } });
  assert.match(bad.text(), /⛔.*Maximum/);
  assert.equal((await ctx.settings.get(G)).levels.xpMin, 30);
  await go(ctx, 'panel:modal:automod:0:automod.bannedWords', { kind: 'modal', fields: { value: 'foo, bar' } });
  assert.deepEqual((await ctx.settings.get(G)).automod.bannedWords, ['foo', 'bar']);
  await go(ctx, 'panel:modal:automod:0:automod.bannedWords', { kind: 'modal', fields: { value: '' } });
  assert.deepEqual((await ctx.settings.get(G)).automod.bannedWords, []);
  await go(ctx, 'panel:modal:chat:0:chat.persona', { kind: 'modal', fields: { value: '' } });
  assert.equal((await ctx.settings.get(G)).chat.persona, '');
});

test('choix dans une liste, salons et rôles via sélecteurs, bouton « Aucun »', async () => {
  const ctx = await makeCtx();
  const en = await go(ctx, 'panel:edit:levels:0', { kind: 'select', values: ['levels.announce'] });
  assert.deepEqual(optionsOf(en.last()).map((o) => o.value), ['current', 'channel', 'dm', 'off']);
  await go(ctx, 'panel:set:levels:0:levels.announce', { kind: 'select', values: ['dm'] });
  assert.equal((await ctx.settings.get(G)).levels.announce, 'dm');

  const ch = await go(ctx, 'panel:edit:levels:0', { kind: 'select', values: ['levels.announceChannelId'] });
  assert.equal(ch.last().components[0].components[0].data.maxValues, 1);
  await go(ctx, 'panel:set:levels:0:levels.announceChannelId', { kind: 'select', values: [CH] });
  assert.equal((await ctx.settings.get(G)).levels.announceChannelId, CH);
  const again = await go(ctx, 'panel:edit:levels:0', { kind: 'select', values: ['levels.announceChannelId'] });
  assert.deepEqual(again.last().components[0].components[0].data.defaults, [CH], 'valeur actuelle présélectionnée');
  await go(ctx, 'panel:clear:levels:0:levels.announceChannelId');
  assert.equal((await ctx.settings.get(G)).levels.announceChannelId, null);

  const many = await go(ctx, 'panel:set:levels:0:levels.ignoredChannelIds', { kind: 'select', values: [CH, CH2] });
  assert.deepEqual((await ctx.settings.get(G)).levels.ignoredChannelIds, [CH, CH2]);
  assert.match(many.text(), new RegExp(`<#${CH}> <#${CH2}>`));
  await go(ctx, 'panel:set:roles:0:roles.supportRoleIds', { kind: 'select', values: [ROLE] });
  assert.deepEqual((await ctx.settings.get(G)).roles.supportRoleIds, [ROLE]);
  await go(ctx, 'panel:set:roles:0:roles.supportRoleIds', { kind: 'select', values: [] });
  assert.deepEqual((await ctx.settings.get(G)).roles.supportRoleIds, []);
  const cat = await go(ctx, 'panel:edit:tickets:0', { kind: 'select', values: ['tickets.categoryChannelId'] });
  assert.deepEqual(cat.last().components[0].components[0].data.channelTypes, [4]);
});

test('sécurité : non-admin refusé, clé falsifiée ou hors section refusée', async () => {
  const ctx = await makeCtx();
  const n = await go(ctx, 'panel:mod:casino:home', { admin: false });
  assert.match(JSON.stringify(n.out.replies), /administrateurs/);
  assert.equal((await ctx.settings.get(G)).modules.casino, true);
  const f = await go(ctx, 'panel:set:levels:0:modules.casino', { kind: 'select', values: ['non'] });
  assert.match(JSON.stringify(f.out.replies), /inconnu/);
  const x = await go(ctx, 'panel:modal:levels:0:levels.nope', { kind: 'modal', fields: { value: '1' } });
  assert.match(JSON.stringify(x.out.replies), /inconnu/);
});
