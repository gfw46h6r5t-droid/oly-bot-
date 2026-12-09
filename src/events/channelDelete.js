'use strict';
const log = require('../utils/logger');
const { handleDestructive } = require('../moderation/handlers');

module.exports = {
  name: 'channelDelete',
  async execute(channel, client) {
    if (!channel.guild) return;
    try {
      const t = await client.ctx.tickets.byChannel(channel.guild.id, channel.id);
      if (t) await client.ctx.tickets.markDeleted(channel.guild.id, t.id); // salon supprimé à la main
    } catch (err) { log.warn(`Ticket : mise à jour après suppression du salon impossible (${err.message})`); }
    try { await handleDestructive(client.ctx, channel.guild, 'channel', channel.id, `#${channel.name}`); } catch (err) { log.error('Protection anti-suppression : erreur', err); }
  },
};
