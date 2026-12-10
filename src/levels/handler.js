'use strict';
const embeds = require('../utils/embeds');
const log = require('../utils/logger');
const { render } = require('../greetings/greetings');
const { num } = require('../utils/format');

/** Applique les rôles de récompense d'un niveau (ajouts/retraits), sans jamais faire échouer l'appelant. */
async function syncRoles(ctx, guild, member, level) {
  const cfg = (await ctx.settings.get(guild.id)).levels;
  const { add, remove } = await ctx.levels.rewardsFor(guild.id, level, { stack: cfg.stackRoles });
  const has = (id) => member.roles?.cache?.has?.(id);
  const added = [];
  const removed = [];
  for (const id of add) {
    if (has(id)) continue;
    try { await member.roles.add(id, `Récompense de niveau ${level}`); added.push(id); } catch (err) { log.warn(`Niveaux : rôle ${id} non attribué (${err.message})`); }
  }
  for (const id of remove) {
    if (!has(id)) continue;
    try { await member.roles.remove(id, 'Récompense de niveau remplacée'); removed.push(id); } catch (err) { log.warn(`Niveaux : rôle ${id} non retiré (${err.message})`); }
  }
  return { added, removed };
}

/** Passage de niveau : argent éventuel, rôles, annonce. */
async function onLevelUp(ctx, guild, member, res, channel = null) {
  const cfg = await ctx.settings.get(guild.id);
  const lv = cfg.levels;
  let coins = 0;
  if (lv.coinsPerLevel > 0 && cfg.modules.economy !== false) {
    for (let l = res.oldLevel + 1; l <= res.level; l += 1) coins += lv.coinsPerLevel * l;
    try { await ctx.accounts.adjust(guild.id, member.id, { wallet: coins }, { type: 'level_reward', note: `Niveau ${res.level}` }); } catch (err) { coins = 0; log.warn(`Niveaux : récompense en argent impossible (${err.message})`); }
  }
  const roles = await syncRoles(ctx, guild, member, res.level);
  if (lv.announce === 'off') return { coins, roles, announced: false };
  const user = member.user ?? member;
  let text = render(lv.announceMessage, {
    user: `<@${member.id}>`, username: member.displayName ?? user.displayName ?? user.username, level: res.level, xp: num(res.xp), server: guild.name,
  });
  if (roles.added.length) text += `\n🎁 Nouveau rôle : ${roles.added.map((id) => `<@&${id}>`).join(' ')}`;
  if (coins) text += `\n💰 +${num(coins)} ${cfg.economy.currencySymbol}`;
  const payload = { content: text, allowedMentions: { users: [member.id] } };
  try {
    if (lv.announce === 'dm') await user.send({ embeds: [embeds.gold(`Niveau ${res.level} sur ${guild.name}`, text)] });
    else {
      const target = lv.announce === 'channel' && lv.announceChannelId ? await guild.channels.fetch(lv.announceChannelId).catch(() => null) : channel;
      if (!target) return { coins, roles, announced: false };
      await target.send(payload);
    }
    return { coins, roles, announced: true };
  } catch { return { coins, roles, announced: false }; }
}

/** Gain d'XP pour un message. Retourne le résultat (ou null si aucun XP). */
async function handleMessage(ctx, message) {
  const guild = message.guild;
  if (!guild || !message.author || message.author.bot || message.system || message.webhookId) return null;
  const cfg = await ctx.settings.get(guild.id);
  if (cfg.modules.levels === false || !cfg.levels.enabled) return null;
  const lv = cfg.levels;
  const text = String(message.content ?? '').trim();
  const hasMedia = (message.attachments?.size ?? 0) > 0;
  if (text.length < lv.minLength && !hasMedia) return null;
  const channelIds = [message.channelId ?? message.channel?.id, message.channel?.parentId].filter(Boolean);
  if (channelIds.some((id) => lv.ignoredChannelIds.includes(id))) return null;
  const roleIds = [...(message.member?.roles?.cache?.keys?.() ?? [])];
  if (roleIds.some((id) => lv.ignoredRoleIds.includes(id))) return null;
  const multiplier = await ctx.levels.multiplierFor(guild.id, { roleIds, channelIds });
  const res = await ctx.levels.award(guild.id, message.author.id, { multiplier });
  if (res?.leveled && message.member) res.levelUp = await onLevelUp(ctx, guild, message.member, res, message.channel);
  return res;
}

module.exports = { handleMessage, onLevelUp, syncRoles };
