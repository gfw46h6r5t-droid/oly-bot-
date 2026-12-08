'use strict';
const { env } = require('../src/config/env');
const { Database } = require('../src/database');
const { migrate } = require('../src/database/migrator');

(async () => {
  const db = Database.open(env.databasePath);
  const applied = await migrate(db);
  console.log(applied.length ? `Migrations appliquées : ${applied.join(', ')}` : 'Base déjà à jour.');
  await db.close();
})().catch((e) => { console.error(e); process.exit(1); });
