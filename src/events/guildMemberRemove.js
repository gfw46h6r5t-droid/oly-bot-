'use strict';
const log = require('../utils/logger');
const { sendGreeting } = require('../greetings/greetings');

module.exports = {
  name: 'guildMemberRemove',
  async execute(member, client) {
    try { await sendGreeting(client.ctx, 'goodbye', member); } catch (err) { log.error('Message de départ : erreur', err); }
  },
};
