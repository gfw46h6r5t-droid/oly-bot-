'use strict';
const log = require('../utils/logger');
const { handleMessage } = require('../moderation/handlers');

module.exports = {
  name: 'messageCreate',
  async execute(message, client) {
    try { await handleMessage(client.ctx, message); } catch (err) { log.error('AutoMod : erreur de traitement', err); }
  },
};
