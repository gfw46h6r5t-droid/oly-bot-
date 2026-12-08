'use strict';
// Génère schema.sql (vue d'ensemble) à partir des migrations SQLite.
const fs = require('node:fs');
const path = require('node:path');
const { readMigrations } = require('../src/database/migrator');

const header = '-- Schéma complet (généré par `npm run schema`). La source de vérité reste src/database/migrations/.\n\n';
const body = readMigrations('sqlite').map((m) => `-- ── ${m.id} ──\n${m.sql.trim()}\n`).join('\n');
fs.writeFileSync(path.join(__dirname, '..', 'schema.sql'), header + body);
console.log('schema.sql généré.');
