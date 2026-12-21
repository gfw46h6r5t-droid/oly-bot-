'use strict';
const { loadGuild } = require('../growth/tracker');

module.exports = { name: 'guildCreate', async execute(guild) { await loadGuild(guild).catch(() => {}); } };
