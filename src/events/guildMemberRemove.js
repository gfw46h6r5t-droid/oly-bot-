'use strict';
const log = require('../utils/logger');
const { sendGreeting } = require('../greetings/greetings');
const growth = require('../growth/tracker');

module.exports = {
  name: 'guildMemberRemove',
  async execute(member, client) {
    if (!member.user?.bot) client.ctx.stats.recordMember(member.guild.id, 'leave').catch((err) => log.warn(`Statistiques : départ non compté (${err.message})`));
    try { await growth.onLeave(client.ctx, member); } catch (err) { log.error('Invitations : départ non enregistré', err); }
    try { await sendGreeting(client.ctx, 'goodbye', member); } catch (err) { log.error('Message de départ : erreur', err); }
  },
};
