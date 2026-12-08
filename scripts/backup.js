'use strict';
const { env } = require('../src/config/env');
const { Database } = require('../src/database');
const { createBackup } = require('../src/systems/backup');

(async () => {
  const db = Database.open(env.databasePath);
  console.log(`Sauvegarde : ${await createBackup(db, env.backupDir, env.backupKeep, 'manual')}`);
  await db.close();
})().catch((e) => { console.error(e); process.exit(1); });
