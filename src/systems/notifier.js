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
    const dm = async (userId, embed) => { try { const user = await client.users.fetch(userId); await user.send({ embeds: [embed] }); } catch { /* MP fermés */ } };

    for (const e of events) {
      if (e.type === 'seizure') {
        const items = [...e.items.map((i) => `${i.quantity}× ${i.name}`), ...(e.holdings ?? []).map((h) => `${h.label} ${h.symbol}`), ...(e.properties ?? []).map((p) => p.name)].join(', ') || 'aucun';
        lines.push(`📜 Prêt #${e.loanId} échu pour <@${e.userId}> : saisie de ${moneyPlain(eco, e.wallet + e.bank)} (objets : ${items}). Reste dû : ${moneyPlain(eco, e.remaining)}.`);
        const roles = e.items.map((i) => i.roleId).filter(Boolean);
        await tryRoles(guild, e.userId, roles, 'remove');
      } else if (e.type === 'payroll_failed') {
        lines.push(`🏢 **${e.company.name}** n'a pas pu payer ses salariés (impayé n°${e.missed}).`);
      } else if (e.type === 'company_bankrupt') {
        lines.push(`💥 **${e.company.name}** est en faillite ; ${e.staff.length} salarié(s) libéré(s).`);
      } else if (e.type === 'unban_due') {
        try { await guild?.members.unban(e.userId, 'Fin du bannissement temporaire'); lines.push(`🔓 Bannissement temporaire terminé : <@${e.userId}> (dossier n°${e.caseId}).`); } catch (err) { lines.push(`⚠️ Débannissement automatique impossible pour <@${e.userId}> : ${err.message}`); }
      } else if (e.type === 'lottery') {
        lines.push(`🎟️ Loterie n°${e.roundId} : <@${e.winnerId}> remporte ${moneyPlain(eco, e.prize)} (${e.tickets} tickets, ${e.players} joueurs).`);
        await dm(e.winnerId, embeds.success('🎟️ Tu as gagné à la loterie !', `${moneyPlain(eco, e.prize)} ont été versés sur ton compte bancaire.`));
      } else if (e.type === 'market_bankrupt') {
        lines.push(`💥 **${e.name}** (${e.symbol}) fait faillite : ${e.holders} actionnaire(s) ruiné(s).`);
      } else if (e.type === 'dividend') {
        lines.push(`💸 Dividende ${e.symbol} : ${moneyPlain(eco, e.total)} versés aux actionnaires.`);
      } else if (e.type === 'order_filled') {
        await dm(e.userId, embeds.success('Ordre exécuté', `${e.side === 'buy' ? 'Achat' : 'Vente'} de ${e.label} ${e.symbol} à ${e.price} — ${moneyPlain(eco, e.total)}.`));
      } else if (e.type === 'order_expired') {
        await dm(e.userId, embeds.info('Ordre expiré', `Ton ordre #${e.orderId} sur ${e.symbol} a expiré ; les fonds ont été restitués.`));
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
