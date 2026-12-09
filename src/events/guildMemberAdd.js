'use strict';
const log = require('../utils/logger');
const { handleJoin } = require('../moderation/handlers');

module.exports = {
  name: 'guildMemberAdd',
  async execute(member, client) {
    try { await handleJoin(client.ctx, member); } catch (err) { log.error('Protection anti-raid : erreur', err); }
  },
};
