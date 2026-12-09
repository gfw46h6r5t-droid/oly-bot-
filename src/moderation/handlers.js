'use strict';
const embeds = require('../utils/embeds');
const log = require('../utils/logger');
const { RULE_LABELS } = require('./automod');
const { sanction, warnUser, assertCanAct, modLog } = require('./actions');

const AUDIT = { ChannelDelete: 12, RoleDelete: 32 };
const notices = new Map(); // anti-bavardage : un avis par membre toutes les 8 s
const MAX_TIMEOUT_MS = 28 * 86_400_000;

const isExempt = (member, guild, cfg) => {
  if (!member) return false;
  if (member.id === guild.ownerId || member.permissions?.has?.('Administrator')) return true;
  const roles = member.roles?.cache;
  return !!roles && [...cfg.roles.modRoleIds, ...cfg.roles.adminRoleIds, ...cfg.automod.exemptRoleIds].some((id) => roles.has(id));
};

async function notice(ctx, channel, userId, text) {
  const key = `${channel.id}:${userId}`;
  const now = ctx.now();
  if ((notices.get(key) ?? 0) > now - 8000) return;
  notices.set(key, now);
  if (notices.size > 5000) for (const [k, t] of notices) if (t < now - 8000) notices.delete(k);
  try {
    const m = await channel.send({ content: text, allowedMentions: { users: [userId] } });
    const t = setTimeout(() => m.delete?.().catch(() => {}), 7000);
    t.unref?.();
  } catch { /* salon non écrivable */ }
}

/** AutoMod : appelé pour chaque message. Retourne la violation traitée (ou null). */
async function handleMessage(ctx, message) {
  const guild = message.guild;
  if (!guild || !message.author || message.author.bot || message.system || message.webhookId) return null;
  const cfg = await ctx.settings.get(guild.id);
  if (cfg.modules.moderation === false || !cfg.automod.enabled) return null;
  const channelIds = [message.channelId ?? message.channel?.id, message.channel?.parentId].filter(Boolean);
  if (channelIds.some((id) => cfg.automod.exemptChannelIds.includes(id))) return null;
  const member = message.member ?? null;
  if (isExempt(member, guild, cfg)) return null;

  const mentions = message.mentions;
  const mentionCount = (mentions?.users?.size ?? 0) + (mentions?.roles?.size ?? 0) + (mentions?.everyone ? 1 : 0);
  const v = ctx.automod.check({ guildId: guild.id, userId: message.author.id, content: message.content ?? '', mentionCount }, cfg.automod, ctx.now());
  if (!v) return null;

  const label = RULE_LABELS[v.rule];
  const excerpt = String(message.content ?? '').slice(0, 300) || '_(sans texte)_';
  if (v.action === 'report') {
    await modLog(ctx, guild, embeds.warn(`🚩 AutoMod · ${label}`, `<@${message.author.id}> dans <#${message.channel.id}> : ${v.reason}\n> ${excerpt}`));
    return { ...v, done: ['report'] };
  }
  const done = [];
  try { await message.delete(); done.push('delete'); } catch { /* déjà supprimé / permission manquante */ }
  await notice(ctx, message.channel, message.author.id, `🛡️ <@${message.author.id}>, message supprimé : ${v.reason}.`);

  const reason = `AutoMod · ${label} : ${v.reason}`;
  const base = { member, user: message.author, moderator: null, auto: true, rule: label, reason };
  try {
    if (v.action === 'warn') { await warnUser(ctx, guild, base); done.push('warn'); }
    else if (v.action === 'timeout' && member) {
      assertCanAct({ guild, target: member });
      await sanction(ctx, guild, { ...base, action: 'timeout', durationMs: Math.min(MAX_TIMEOUT_MS, cfg.automod.timeoutMinutes * 60_000) });
      ctx.automod.forget(guild.id, message.author.id);
      done.push('timeout');
    } else if (v.action === 'ban') {
      if (member) assertCanAct({ guild, target: member });
      await sanction(ctx, guild, { ...base, action: 'ban' });
      done.push('ban');
    }
  } catch (err) {
    log.warn(`AutoMod : sanction impossible (${message.author.id}) : ${err.message}`);
    await modLog(ctx, guild, embeds.warn('⚠️ AutoMod : sanction impossible', `<@${message.author.id}> — ${label} : ${err.message}`));
  }
  if (!done.some((d) => d !== 'delete') && v.action === 'delete') await modLog(ctx, guild, embeds.info(`🛡️ AutoMod · ${label}`, `<@${message.author.id}> dans <#${message.channel.id}> : ${v.reason}\n> ${excerpt}`));
  return { ...v, done };
}

/** Arrivée d'un membre : détection de raid et comptes récents. */
async function handleJoin(ctx, member) {
  const guild = member.guild;
  if (member.user.bot) return null;
  const cfg = await ctx.settings.get(guild.id);
  if (cfg.modules.moderation === false) return null;
  const mod = cfg.moderation;
  const r = ctx.protection.onJoin(guild.id, { userId: member.id, createdAt: member.user.createdTimestamp }, mod, ctx.now());
  const out = { raid: r.raid, young: r.young, actions: [] };
  const apply = async (m, action, why) => {
    if (!m || action === 'log') return;
    try {
      assertCanAct({ guild, target: m });
      await sanction(ctx, guild, { action, member: m, user: m.user, moderator: null, auto: true, rule: 'Protection', reason: why,
        durationMs: action === 'timeout' ? Math.min(MAX_TIMEOUT_MS, mod.raidLockdownMinutes * 60_000) : null });
      out.actions.push(`${action}:${m.id}`);
    } catch (err) { log.warn(`Protection : ${action} impossible sur ${m.id} : ${err.message}`); }
  };

  if (r.raid === 'started') {
    await modLog(ctx, guild, embeds.error('🚨 Raid probable détecté', `**${r.affected.length}** arrivées en ${mod.raidWindowSec} s. Mode protection actif pendant ${mod.raidLockdownMinutes} min (action : **${mod.raidAction}**).`));
    for (const id of r.affected) await apply(id === member.id ? member : await guild.members.fetch(id).catch(() => null), r.action, 'Vague d\'arrivées suspecte (anti-raid)');
  } else if (r.raid === 'active') {
    await apply(member, r.action, 'Arrivée pendant un raid (anti-raid)');
  } else if (r.young) {
    await modLog(ctx, guild, embeds.warn('🆕 Compte très récent', `<@${member.id}> a créé son compte il y a ${r.ageDays} jour(s).`));
    await apply(member, r.youngAction, `Compte créé il y a moins de ${mod.minAccountAgeDays} jour(s)`);
  }
  return out;
}

/** Suppression d'un salon / rôle : cherche l'auteur dans le journal d'audit et applique la protection anti-« nuke ». */
async function handleDestructive(ctx, guild, kind, targetId, name) {
  const cfg = await ctx.settings.get(guild.id);
  if (cfg.modules.moderation === false || !cfg.moderation.antinukeEnabled) return null;
  let entry;
  try {
    const logs = await guild.fetchAuditLogs({ type: kind === 'channel' ? AUDIT.ChannelDelete : AUDIT.RoleDelete, limit: 5 });
    entry = [...logs.entries.values()].find((e) => e.targetId === targetId && ctx.now() - e.createdTimestamp < 15_000);
  } catch { return null; } // pas la permission « Voir les logs du serveur »
  const executor = entry?.executor;
  if (!executor || executor.id === guild.ownerId || executor.id === guild.client?.user?.id) return null;

  const mod = cfg.moderation;
  const r = ctx.protection.onDestructive(guild.id, executor.id, mod, ctx.now());
  if (!r.triggered) return { triggered: false, count: r.count };
  ctx.protection.resetNuke(guild.id, executor.id);
  const out = { triggered: true, count: r.count, action: mod.nukeAction, executor: executor.id };
  let result = 'journalisé uniquement';
  try {
    const m = await guild.members.fetch(executor.id).catch(() => null);
    if (mod.nukeAction === 'strip' && m) { assertCanAct({ guild, target: m }); await m.roles.set([], 'Protection anti-suppression (AutoMod)'); result = 'tous ses rôles ont été retirés'; }
    else if (mod.nukeAction === 'ban') { if (m) assertCanAct({ guild, target: m }); await sanction(ctx, guild, { action: 'ban', member: m, user: executor, moderator: null, auto: true, rule: 'Protection', reason: 'Suppressions massives de salons/rôles' }); result = 'banni'; }
  } catch (err) { result = `action impossible (${err.message})`; }
  await modLog(ctx, guild, embeds.error('🚨 Suppressions massives détectées', `<@${executor.id}> a supprimé **${r.count}** salon(s)/rôle(s) en ${mod.nukeWindowSec} s (dernier : ${name ?? kind}).\nRésultat : ${result}.`));
  return { ...out, result };
}

module.exports = { handleMessage, handleJoin, handleDestructive, isExempt };
