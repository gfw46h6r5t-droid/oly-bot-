'use strict';
const log = require('../utils/logger');
const { env } = require('../config/env');
const { loadGuild } = require('../growth/tracker');
const { registerGuild } = require('../systems/registerCommands');

module.exports = {
  name: 'guildCreate',
  async execute(guild, client) {
    await loadGuild(guild).catch(() => {});
    if (env.autoDeployCommands) await registerGuild(client, guild).catch((e) => log.warn(`Commandes non enregistrées sur ${guild.name} (${e.message})`));
  },
};
