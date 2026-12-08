'use strict';
require('./helpers/discordStub');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Database } = require('../src/database');
const { migrate } = require('../src/database/migrator');
const { createContext } = require('../src/context');
const { createBackup } = require('../src/systems/backup');
const { createScheduler } = require('../src/systems/scheduler');
const { createNotifier } = require('../src/systems/notifier');
const { makeCtx, G, A, DAY } = require('./helpers/ctx');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bot-'));

test('base fichier : persistance après réouverture, WAL, clés étrangères', async () => {
  const dir = tmp();
  const file = path.join(dir, 'sub', 'bot.sqlite');
  let db = Database.open(file);
  await migrate(db);
  assert.equal((await db.get('PRAGMA journal_mode')).journal_mode, 'wal');
  assert.equal((await db.get('PRAGMA foreign_keys')).foreign_keys, 1);
  const ctx = createContext({ db });
  await ctx.accounts.deposit(G, A, 300);
  await db.close();
  db = Database.open(file);
  assert.deepEqual(await migrate(db), []);
  const acc = await createContext({ db }).accounts.getAccount(G, A);
  assert.deepEqual([acc.wallet, acc.bank], [700, 300]);
  await db.close();
});

test('sauvegarde : copie lisible, rotation, sauvegarde avant migration', async () => {
  const dir = tmp();
  const db = Database.open(path.join(dir, 'bot.sqlite'));
  await migrate(db);
  const ctx = createContext({ db });
  await ctx.accounts.getAccount(G, A);
  const backups = path.join(dir, 'backups');
  const files = [];
  for (let i = 0; i < 4; i += 1) { files.push(await createBackup(db, backups, 2, `t${i}`)); await new Promise((r) => setTimeout(r, 1100)); }
  assert.equal(fs.readdirSync(backups).length, 2);
  const copy = Database.open(files.at(-1));
  assert.equal((await copy.get('SELECT wallet FROM users WHERE user_id = ?', [A])).wallet, 1000);
  await copy.close();
  await db.close();
});

test('planificateur : événements de saisie et de salaires, sauvegarde périodique', async () => {
  const ctx = await makeCtx();
  const dir = tmp();
  const seen = [];
  const sched = createScheduler(ctx, { onEvent: async (g, ev) => seen.push(...ev), backup: { dir, keep: 5, intervalMs: DAY } });
  await ctx.accounts.getAccount(G, A);
  await ctx.loans.take(G, A, 1000);
  await ctx.accounts.adjust(G, A, { wallet: -2000 }, { type: 'purchase' });
  ctx.advance(8 * DAY);
  await sched.tick();
  const seizure = seen.find((e) => e.type === 'seizure');
  assert.ok(seizure);
  assert.equal(seizure.remaining, 1010); // 1000 + 1 jour d'intérêts (1 %)
  assert.equal(fs.readdirSync(dir).length, 1);
  await sched.tick(); // pas de nouvelle sauvegarde avant l'intervalle
  assert.equal(fs.readdirSync(dir).length, 1);
});

test('notifier : log dans le salon configuré et retrait de rôle saisi', async () => {
  const ctx = await makeCtx();
  await ctx.settings.set(G, 'channels.logChannelId', '123456789012345678');
  const sent = [];
  const removed = [];
  const guild = { members: { fetch: async () => ({ roles: { remove: async (r) => removed.push(r) } }) } };
  const client = { guilds: { cache: new Map([[G, guild]]) }, channels: { fetch: async () => ({ send: async (m) => sent.push(m) }) } };
  await createNotifier(client, ctx)(G, [{ type: 'seizure', loanId: 1, userId: A, wallet: 10, bank: 0, items: [{ name: 'VIP', quantity: 1, roleId: '77' }], remaining: 5 },
    { type: 'company_bankrupt', company: { name: 'Acme' }, staff: ['x'] }]);
  assert.deepEqual(removed, ['77']);
  assert.equal(sent.length, 1);
  assert.match(JSON.stringify(sent[0].embeds[0].toJSON()), /Acme/);
});

test('sécurité : le token est masqué dans les logs', () => {
  const { env } = require('../src/config/env');
  const log = require('../src/utils/logger');
  env.token = 'SECRET.TOKEN.VALUE';
  assert.equal(log.redact('erreur avec SECRET.TOKEN.VALUE dedans'), 'erreur avec [REDACTED] dedans');
  env.token = '';
});

test('aucun secret dans le code source', () => {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'node_modules' ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)]));
  const root = path.join(__dirname, '..');
  const tokenLike = /[MN][A-Za-z\d]{23,25}\.[\w-]{6}\.[\w-]{27,}/;
  for (const f of [...walk(path.join(root, 'src')), ...walk(path.join(root, 'scripts'))]) {
    assert.doesNotMatch(fs.readFileSync(f, 'utf8'), tokenLike, f);
  }
  assert.ok(!fs.existsSync(path.join(root, '.env')));
});
