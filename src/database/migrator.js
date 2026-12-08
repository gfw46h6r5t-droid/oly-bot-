'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const log = require('../utils/logger');

const checksum = (sql) => crypto.createHash('sha256').update(sql).digest('hex');

function readMigrations(dialect) {
  const dir = path.join(__dirname, 'migrations', dialect);
  return fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().map((file) => {
    const sql = fs.readFileSync(path.join(dir, file), 'utf8');
    return { id: file.replace(/\.sql$/, ''), sql, checksum: checksum(sql) };
  });
}

/**
 * Applique les migrations en attente, chacune dans sa transaction.
 * Une migration déjà appliquée puis modifiée est refusée (checksum).
 * `beforeApply` permet de sauvegarder la base avant de la modifier.
 */
async function migrate(db, { beforeApply } = {}) {
  await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    id TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at INTEGER NOT NULL)`);
  const applied = new Map((await db.all('SELECT id, checksum FROM schema_migrations')).map((r) => [r.id, r.checksum]));
  const all = readMigrations(db.dialect);

  for (const m of all) {
    if (applied.has(m.id) && applied.get(m.id) !== m.checksum) {
      throw new Error(`La migration déjà appliquée « ${m.id} » a été modifiée. Crée une nouvelle migration à la place.`);
    }
  }
  const pending = all.filter((m) => !applied.has(m.id));
  if (!pending.length) return [];

  if (beforeApply && applied.size > 0) await beforeApply(pending.map((p) => p.id));

  for (const m of pending) {
    await db.transaction(async () => {
      await db.exec(m.sql);
      await db.run('INSERT INTO schema_migrations(id, checksum, applied_at) VALUES(?,?,?)', [m.id, m.checksum, Date.now()]);
    });
    log.info(`Migration appliquée : ${m.id}`);
  }
  return pending.map((p) => p.id);
}

module.exports = { migrate, readMigrations };
