'use strict';
const log = require('../utils/logger');
const { sendGreeting } = require('../greetings/greetings');

module.exports = {
  name: 'guildMemberRemove',
  async execute(member, client) {
    if (!member.user?.bot) client.ctx.stats.recordMember(member.guild.id, 'leave').catch((err) => log.warn(`Statistiques : départ non compté (${err.message})`));
    try { await sendGreeting(client.ctx, 'goodbye', member); } catch (err) { log.error('Message de départ : erreur', err); }
  },
};
