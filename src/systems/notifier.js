'use strict';
const embeds = require('../utils/embeds');
const log = require('../utils/logger');
const { tryRoles } = require('../utils/discord');
const { moneyPlain } = require('../utils/format');

/** Transforme les événements du planificateur en messages de log et en retraits de rôles. */
function createNotifier(client, ctx) {
  return async function onEvent(guildId, events) {
    const guild = client.guilds.cache.get(guildId);
    const cfg = await ctx.settings.get(guildId);
    const eco = cfg.economy;
    const lines = [];

    for (const e of events) {
      if (e.type === 'seizure') {
        const items = e.items.map((i) => `${i.quantity}× ${i.name}`).join(', ') || 'aucun';
        lines.push(`📜 Prêt #${e.loanId} échu pour <@${e.userId}> : saisie de ${moneyPlain(eco, e.wallet + e.bank)} (objets : ${items}). Reste dû : ${moneyPlain(eco, e.remaining)}.`);
        const roles = e.items.map((i) => i.roleId).filter(Boolean);
        await tryRoles(guild, e.userId, roles, 'remove');
      } else if (e.type === 'payroll_failed') {
        lines.push(`🏢 **${e.company.name}** n'a pas pu payer ses salariés (impayé n°${e.missed}).`);
      } else if (e.type === 'company_bankrupt') {
        lines.push(`💥 **${e.company.name}** est en faillite ; ${e.staff.length} salarié(s) libéré(s).`);
      } else if (e.type === 'inflation') {
        lines.push(`📈 Inflation : indice ${e.from} → ${e.to}.`);
      }
    }
    const channelId = cfg.channels.logChannelId;
    if (!channelId || !lines.length) return;
    try {
      const channel = await client.channels.fetch(channelId);
      await channel.send({ embeds: [embeds.info('Journal économique', lines.join('\n').slice(0, 4000))], allowedMentions: { parse: [] } });
    } catch (err) {
      log.warn(`Salon de logs inaccessible (${channelId}) : ${err.message}`);
    }
  };
}

module.exports = { createNotifier };
