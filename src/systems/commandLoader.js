'use strict';
const fs = require('node:fs');
const path = require('node:path');

const COMMANDS_DIR = path.join(__dirname, '..', 'commands');

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return walk(full);
    return e.name.endsWith('.js') && !e.name.startsWith('_') ? [full] : [];
  });
}

/**
 * Charge toutes les commandes de src/commands/**.
 * Une commande exporte : { data, module, execute, autocomplete?, lock? }.
 * Le module (économie, modération…) sert à l'activation par serveur ; par défaut, le nom du dossier.
 */
function loadCommands(dir = COMMANDS_DIR) {
  const commands = new Map();
  for (const file of walk(dir)) {
    const cmd = require(file);
    if (!cmd?.data || typeof cmd.execute !== 'function') throw new Error(`Commande invalide : ${file}`);
    const name = cmd.data.name;
    if (commands.has(name)) throw new Error(`Commande en double : /${name} (${file})`);
    cmd.module = cmd.module || path.basename(path.dirname(file));
    commands.set(name, cmd);
  }
  return commands;
}

module.exports = { loadCommands };
