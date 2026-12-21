'use strict';
/** Branchement Discord → statistiques : messages, présence vocale. */

async function cfgOf(ctx, guildId) {
  const cfg = await ctx.settings.get(guildId);
  return { on: cfg.modules.stats !== false, ...cfg.stats };
}

/** Salon comptabilisé : le fil est compté dans son salon parent. */
const channelOf = (channel) => (channel?.isThread?.() ? channel.parentId ?? channel.id : channel?.id);

async function onMessage(ctx, message) {
  if (!message.guild || !message.author || message.author.bot || message.system || message.webhookId) return false;
  const c = await cfgOf(ctx, message.guild.id);
  if (!c.on || !c.trackMessages) return false;
  const ch = channelOf(message.channel) ?? message.channelId;
  if (c.ignoredChannelIds.includes(ch) || c.ignoredChannelIds.includes(message.channel?.parentId)) return false;
  ctx.stats.recordMessage(message.guild.id, message.author.id, ch, message.content);
  return true;
}

/** Le salon vocal compte-t-il ? (pas le salon AFK, pas un salon ignoré). */
async function countable(ctx, guild, channel) {
  if (!channel) return false;
  const c = await cfgOf(ctx, guild.id);
  if (!c.on || !c.trackVoice) return false;
  if (channel.id === guild.afkChannelId) return false;
  return !c.ignoredChannelIds.includes(channel.id) && !c.ignoredChannelIds.includes(channel.parentId);
}

async function onVoiceState(ctx, oldState, newState) {
  const member = newState.member ?? oldState.member;
  const guild = newState.guild ?? oldState.guild;
  if (!guild || !member || member.user?.bot) return;
  if (oldState.channelId === newState.channelId) return;
  if (oldState.channelId) ctx.stats.voiceLeave(guild.id, member.id);
  if (newState.channelId && await countable(ctx, guild, newState.channel)) ctx.stats.voiceJoin(guild.id, member.id, newState.channelId);
}

/** Au démarrage : reprend le suivi des membres déjà en vocal. */
async function resumeVoice(ctx, client) {
  let n = 0;
  for (const guild of client.guilds.cache.values()) {
    for (const vs of guild.voiceStates?.cache?.values?.() ?? []) {
      if (!vs.channelId || vs.member?.user?.bot) continue;
      if (await countable(ctx, guild, vs.channel)) { ctx.stats.voiceJoin(guild.id, vs.id, vs.channelId); n += 1; }
    }
  }
  return n;
}

module.exports = { onMessage, onVoiceState, resumeVoice, channelOf };
