'use strict';
const log = require('../utils/logger');
const { handleDestructive } = require('../moderation/handlers');

module.exports = {
  name: 'channelDelete',
  async execute(channel, client) {
    if (!channel.guild) return;
    try { await handleDestructive(client.ctx, channel.guild, 'channel', channel.id, `#${channel.name}`); } catch (err) { log.error('Protection anti-suppression : erreur', err); }
  },
};
