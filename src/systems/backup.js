'use strict';
const fs = require('node:fs');
const path = require('node:path');
const log = require('../utils/logger');

const stamp = (d = new Date()) => d.toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');

/** Sauvegarde cohérente à chaud puis suppression des plus anciennes. */
async function createBackup(db, dir, keep = 28, label = 'auto') {
  const file = path.join(dir, `bot-${stamp()}-${label}.sqlite`);
  await db.backupTo(file);
  const files = fs.readdirSync(dir).filter((f) => f.startsWith('bot-') && f.endsWith('.sqlite')).sort();
  for (const old of files.slice(0, Math.max(0, files.length - keep))) {
    try { fs.unlinkSync(path.join(dir, old)); } catch (err) { log.warn('Suppression sauvegarde impossible', old, err.message); }
  }
  return file;
}

module.exports = { createBackup };
