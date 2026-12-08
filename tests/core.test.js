'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Database } = require('../src/database');
const { migrate, readMigrations } = require('../src/database/migrator');
const { parseAmount } = require('../src/utils/amounts');
const { KeyedLock } = require('../src/utils/mutex');
const { RateLimiter } = require('../src/utils/rateLimit');
const { makeCtx, G, A } = require('./helpers/ctx');

test('migrations : appliquées une fois, idempotentes', async () => {
  const db = Database.open(':memory:');
  const first = await migrate(db);
  assert.deepEqual(first, readMigrations('sqlite').map((m) => m.id));
  assert.deepEqual(await migrate(db), []);
});

test('migrations : une migration modifiée est refusée', async () => {
  const db = Database.open(':memory:');
  await migrate(db);
  await db.run(`UPDATE schema_migrations SET checksum = 'x' WHERE id = '001_core'`);
  await assert.rejects(() => migrate(db), /modifiée/);
});

test('transaction : rollback complet en cas d\'erreur', async () => {
  const ctx = await makeCtx();
  await assert.rejects(ctx.db.transaction(async () => {
    await ctx.accounts.adjust(G, A, { wallet: 500 }, { type: 'admin_give' });
    throw new Error('boom');
  }));
  assert.equal(await ctx.db.get('SELECT * FROM users WHERE user_id = ?', [A]), undefined);
});

test('transaction : les écritures concurrentes ne s\'entrelacent pas', async () => {
  const ctx = await makeCtx();
  await ctx.accounts.ensureAccount(G, A); // 1000
  // 20 retraits simultanés de 100 : seuls 10 peuvent réussir sur 1000 en liquide.
  const results = await Promise.allSettled(Array.from({ length: 20 }, () =>
    ctx.accounts.adjust(G, A, { wallet: -100 }, { type: 'purchase' })));
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 10);
  assert.equal((await ctx.accounts.getAccount(G, A)).wallet, 0);
});

test('parseAmount', () => {
  assert.equal(parseAmount('1 500'), 1500);
  assert.equal(parseAmount('1,5k'), 1500);
  assert.equal(parseAmount('2m'), 2_000_000);
  assert.equal(parseAmount('50%', { all: 200 }), 100);
  assert.equal(parseAmount('tout', { all: 42 }), 42);
  for (const bad of ['', '-5', '0', 'abc', '1e9999', '12.5.5']) assert.throws(() => parseAmount(bad, { all: 10 }));
  assert.throws(() => parseAmount('tout'), /pas accepté/);
});

test('KeyedLock sérialise par clé', async () => {
  const lock = new KeyedLock();
  const order = [];
  await Promise.all([
    lock.run('k', async () => { await new Promise((r) => setTimeout(r, 20)); order.push(1); }),
    lock.run('k', async () => { order.push(2); }),
  ]);
  assert.deepEqual(order, [1, 2]);
});

test('RateLimiter', () => {
  const rl = new RateLimiter({ max: 2, windowMs: 1000 });
  assert.equal(rl.check('u', 0), 0);
  assert.equal(rl.check('u', 10), 0);
  assert.ok(rl.check('u', 20) > 0);
  assert.equal(rl.check('u', 1500), 0);
});

test('réglages : fusion avec défauts, validation, audit', async () => {
  const ctx = await makeCtx();
  assert.equal((await ctx.settings.eco(G)).startingWallet, 1000);
  assert.equal(await ctx.settings.set(G, 'economy.startingWallet', '2500', 'admin'), 2500);
  assert.equal((await ctx.settings.eco(G)).startingWallet, 2500);
  assert.equal((await ctx.settings.eco(G)).dailyAmount, 250);
  await assert.rejects(ctx.settings.set(G, 'economy.startingWallet', '-1'), /Minimum/);
  await assert.rejects(ctx.settings.set(G, 'economy.nope', '1'), /inconnu/);
  await assert.rejects(ctx.settings.set(G, 'economy.inflationMode', 'x'), /possibles/);
  assert.equal(await ctx.settings.set(G, 'modules.casino', 'non'), false);
  assert.equal(await ctx.settings.isModuleEnabled(G, 'casino'), false);
  assert.equal((await ctx.db.all('SELECT * FROM audit_log')).length, 2);
});
