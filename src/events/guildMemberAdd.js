'use strict';
const log = require('../utils/logger');
const { handleJoin } = require('../moderation/handlers');
const { sendGreeting } = require('../greetings/greetings');
const growth = require('../growth/tracker');
const { onBotJoin } = require('../access/gate');

module.exports = {
  name: 'guildMemberAdd',
  async execute(member, client) {
    const { ctx } = client;
    if (!member.user?.bot) ctx.stats.recordMember(member.guild.id, 'join').catch((err) => log.warn(`Statistiques : arrivée non comptée (${err.message})`));
    try { await onBotJoin(ctx, member); } catch (err) { log.warn(`Accès : rôle non donné au bot ajouté (${err.message})`); }
    let invite = null;
    try { invite = await growth.onJoin(ctx, member); } catch (err) { log.error('Invitations : erreur', err); }
    let protection = null;
    try { protection = await handleJoin(ctx, member); } catch (err) { log.error('Protection anti-raid : erreur', err); }
    // Pas de bienvenue pour un membre sanctionné par la protection ni pendant un raid.
    if (protection?.actions?.length || ctx.protection.raidActive(member.guild.id, ctx.now())) return;
    try { await sendGreeting(ctx, 'welcome', member, invite ? { inviter: invite.inviter, invites: invite.invites } : {}); } catch (err) { log.error('Message de bienvenue : erreur', err); }
  },
};
