'use strict';
// Enregistre les commandes slash auprès de Discord : `npm run deploy`
const { REST, Routes } = require('discord.js');
const { env, requireDiscordEnv } = require('../src/config/env');
const { loadCommands } = require('../src/systems/commandLoader');

(async () => {
  requireDiscordEnv();
  const body = [...loadCommands().values()].map((c) => c.data.toJSON());
  const rest = new REST({ version: '10' }).setToken(env.token);
  const route = env.devGuildId
    ? Routes.applicationGuildCommands(env.clientId, env.devGuildId)
    : Routes.applicationCommands(env.clientId);
  const res = await rest.put(route, { body });
  console.log(`${res.length} commandes enregistrées ${env.devGuildId ? `sur le serveur ${env.devGuildId}` : 'globalement (délai possible jusqu\'à ~1 h)'}.`);
})().catch((err) => { console.error(String(err.stack || err).split(env.token || '\u0000').join('[REDACTED]')); process.exit(1); });
