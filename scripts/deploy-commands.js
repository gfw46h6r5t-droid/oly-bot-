'use strict';
// Enregistre les commandes slash sur chaque serveur du bot : `npm run deploy` (le bot le fait aussi à chaque démarrage)
const { REST, Routes } = require('discord.js');
const { env, requireDiscordEnv } = require('../src/config/env');
const { loadCommands } = require('../src/systems/commandLoader');
const { bodyOf } = require('../src/systems/registerCommands');

(async () => {
  requireDiscordEnv();
  const body = bodyOf(loadCommands());
  const rest = new REST({ version: '10' }).setToken(env.token);
  for (const g of await rest.get(Routes.userGuilds())) {
    const res = await rest.put(Routes.applicationGuildCommands(env.clientId, g.id), { body });
    console.log(`${res.length} commandes enregistrées sur ${g.name}.`);
  }
  await rest.put(Routes.applicationCommands(env.clientId), { body: [] }); // pas de doublon global
})().catch((err) => { console.error(String(err.stack || err).split(env.token || '\u0000').join('[REDACTED]')); process.exit(1); });
