'use strict';
const log = require('../utils/logger');
const tracking = require('../stats/tracking');

module.exports = {
  name: 'voiceStateUpdate',
  async execute(oldState, newState, client) {
    try { await tracking.onVoiceState(client.ctx, oldState, newState); } catch (err) { log.error('Statistiques vocales : erreur', err); }
  },
};
