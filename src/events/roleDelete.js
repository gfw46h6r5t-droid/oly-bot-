'use strict';
const log = require('../utils/logger');
const { handleDestructive } = require('../moderation/handlers');

module.exports = {
  name: 'roleDelete',
  async execute(role, client) {
    try { await handleDestructive(client.ctx, role.guild, 'role', role.id, role.name); } catch (err) { log.error('Protection anti-suppression : erreur', err); }
  },
};
