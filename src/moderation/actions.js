'use strict';
const embeds = require('../utils/embeds');
const log = require('../utils/logger');
const { env } = require('../config/env');
const { UserError, PermissionError } = require('../utils/errors');
const { duration, ts } = require('../utils/format');

const LABELS = {
  warn: ['⚠️', 'Avertissement'], timeout: ['🔇', 'Sourdine'], untimeout: ['🔊', 'Fin de sourdine'], kick: ['👢', 'Expulsion'],
  ban: ['🔨', 'Bannissement'], unban: ['🔓', 'Débannissement'], note: ['📝', 'Note'],
};
const VERB = { warn: 'avertis', timeout: 'réduit au silence', kick: 'expulsé', ban: 'banni' };
const MAX_TIMEOUT_MS = 28 * 86_400_000;

/** Traduit les erreurs de l'API Discord en messages compréhensibles. */
function mapDiscordError(err) {
  if (err instanceof UserError) return err;
  const code = err?.code ?? err?.rawError?.code;
  if (code === 50013 || code === 50001) return new UserError('Je n\'ai pas la permission de faire ça. Vérifie mes permissions et que mon rôle est au-dessus de celui du membre.');
  if (code === 10007 || code === 10013 || code === 10026) return new UserError('Membre introuvable.');
  if (code === 10011) return new UserError('Rôle introuvable.');
  if (code === 50035) return new UserError('Valeur refusée par Discord (durée ou texte invalide).');
  return err;
}

/** Autorise les administrateurs, le propriétaire du bot, les rôles modérateurs configurés ou la permission Discord demandée. */
async function requireMod(interaction, ctx, flag = null) {
  if (env.ownerIds.includes(interaction.user.id)) return;
  const perms = interaction.memberPermissions;
  if (perms?.has('Administrator') || (flag && perms?.has(flag))) return;
  const cfg = await ctx.settings.get(interaction.guildId);
  const roles = interaction.member?.roles?.cache;
  if (roles && [...cfg.roles.modRoleIds, ...cfg.roles.adminRoleIds].some((id) => roles.has(id))) return;
  throw new PermissionError('Tu n\'as pas la permission d\'utiliser cette commande.');
}

/** Hiérarchie des rôles : le modérateur ET le bot doivent être au-dessus de la cible. */
function assertCanAct({ guild, actor = null, target = null, userId }) {
  const id = userId ?? target?.id;
  if (actor && id === actor.id) throw new UserError('Tu ne peux pas faire ça sur toi-même.');
  if (id === guild.members?.me?.id || id === guild.client?.user?.id) throw new UserError('Je ne peux pas me sanctionner moi-même.');
  if (id === guild.ownerId) throw new UserError('Impossible : c\'est le propriétaire du serveur.');
  if (!target) return;
  const top = target.roles?.highest?.position ?? 0;
  if (actor && actor.id !== guild.ownerId && (actor.roles?.highest?.position ?? 0) <= top) throw new UserError('Ce membre a un rôle supérieur ou égal au tien.');
  if ((guild.members?.me?.roles?.highest?.position ?? Infinity) <= top) throw new UserError('Ce membre a un rôle supérieur ou égal au mien : place mon rôle plus haut dans la liste des rôles du serveur.');
}

async function modLog(ctx, guild, embed) {
  try {
    const { channels } = await ctx.settings.get(guild.id);
    const id = channels.modLogChannelId ?? channels.logChannelId;
    if (!id) return;
    const channel = await guild.channels.fetch(id);
    await channel?.send({ embeds: [embed], allowedMentions: { parse: [] } });
  } catch (err) {
    log.warn(`Salon de logs de modération inaccessible : ${err.message}`);
  }
}

function caseEmbed(c, userTag) {
  const [icon, label] = LABELS[c.action];
  const e = embeds.info(`${icon} ${label} · dossier n°${c.id}`)
    .addFields({ name: 'Membre', value: `<@${c.user_id}>${userTag ? ` (${userTag})` : ''}`, inline: true },
      { name: 'Par', value: c.moderator_id && !c.auto ? `<@${c.moderator_id}>` : '🤖 Automatique', inline: true });
  if (c.duration_ms) e.addFields({ name: 'Durée', value: duration(c.duration_ms), inline: true });
  e.addFields({ name: 'Raison', value: c.reason || 'Aucune raison précisée' });
  if (c.rule) e.addFields({ name: 'Règle', value: c.rule, inline: true });
  return e;
}

async function dm(user, embed) {
  try { await user.send({ embeds: [embed] }); return true; } catch { return false; }
}

/**
 * Exécute une sanction sur Discord, l'enregistre au dossier, prévient le membre et journalise.
 * `member` : GuildMember (requis pour kick/timeout) ; `user` : User (ban/unban possibles hors serveur).
 */
async function sanction(ctx, guild, { action, member = null, user = null, moderator = null, reason = '', durationMs = null, deleteDays = 0, auto = false, rule = null }) {
  const u = user ?? member?.user;
  if (!u) throw new UserError('Membre introuvable.');
  const cfg = (await ctx.settings.get(guild.id)).moderation;
  const why = String(reason || '').trim() || 'Aucune raison précisée';
  const audit = `${why} — ${auto ? 'AutoMod' : (moderator?.tag ?? moderator?.username ?? moderator?.id ?? '?')}`.slice(0, 480);

  if (['kick', 'timeout', 'untimeout'].includes(action) && !member) throw new UserError('Ce membre n\'est pas sur le serveur.');
  if (action === 'timeout' && (!durationMs || durationMs > MAX_TIMEOUT_MS)) throw new UserError('La durée d\'une sourdine est de 28 jours maximum.');

  let notified = false;
  if (cfg.dmOnSanction && VERB[action]) {
    notified = await dm(u, embeds.warn(`Tu as été ${VERB[action]} sur ${guild.name}`, `**Raison :** ${why}${durationMs ? `\n**Durée :** ${duration(durationMs)}` : ''}`));
  }
  try {
    if (action === 'ban') await guild.members.ban(u.id, { reason: audit, deleteMessageSeconds: Math.min(7, Math.max(0, deleteDays)) * 86_400 });
    else if (action === 'unban') await guild.members.unban(u.id, audit);
    else if (action === 'kick') await member.kick(audit);
    else if (action === 'timeout') await member.timeout(durationMs, audit);
    else if (action === 'untimeout') await member.timeout(null, audit);
  } catch (err) { throw mapDiscordError(err); }

  if (action === 'untimeout') await ctx.moderation.close(guild.id, u.id, 'timeout');
  if (action === 'unban') await ctx.moderation.close(guild.id, u.id, 'ban');
  const c = await ctx.moderation.record(guild.id, { userId: u.id, moderatorId: moderator?.id ?? null, action, reason: why, durationMs, auto, rule });
  await modLog(ctx, guild, caseEmbed(c, u.tag ?? u.username));
  return { case: c, notified };
}

/** Avertissement + sanction automatique éventuelle (sourdine / expulsion / bannissement selon les seuils). */
async function warnUser(ctx, guild, { member = null, user = null, moderator = null, reason = '', auto = false, rule = null }) {
  const u = user ?? member?.user;
  const cfg = (await ctx.settings.get(guild.id)).moderation;
  const why = String(reason || '').trim() || 'Aucune raison précisée';
  const w = await ctx.moderation.warn(guild.id, { userId: u.id, moderatorId: moderator?.id ?? null, reason: why, auto, rule });
  const notified = cfg.dmOnSanction ? await dm(u, embeds.warn(`Avertissement sur ${guild.name}`, `**Raison :** ${why}\nAvertissements actifs : **${w.count}**`)) : false;
  await modLog(ctx, guild, caseEmbed(w.case, u.tag ?? u.username));
  let escalated = null;
  let escalationError = null;
  if (w.escalation) {
    try {
      const target = member ?? (await guild.members.fetch(u.id).catch(() => null));
      if (target || w.escalation.action === 'ban') {
        if (target) assertCanAct({ guild, target });
        escalated = await sanction(ctx, guild, { ...w.escalation, member: target, user: u, moderator: null, auto: true, rule: 'avertissements' });
      }
    } catch (err) {
      escalationError = err.message;
      log.warn(`Sanction automatique impossible (${u.id}) : ${err.message}`);
    }
  }
  return { ...w, notified, escalated, escalationError };
}

module.exports = { LABELS, MAX_TIMEOUT_MS, mapDiscordError, requireMod, assertCanAct, modLog, caseEmbed, sanction, warnUser };
