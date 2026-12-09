'use strict';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, AttachmentBuilder, ChannelType } = require('discord.js');
const embeds = require('../utils/embeds');
const log = require('../utils/logger');
const { env } = require('../config/env');
const { UserError, PermissionError } = require('../utils/errors');
const { render } = require('../greetings/greetings');
const { mapDiscordError } = require('../moderation/actions');
const { renderTranscript, fetchHistory } = require('./transcript');

const USER_PERMS = { ViewChannel: true, SendMessages: true, ReadMessageHistory: true, AttachFiles: true, EmbedLinks: true };
const BOT_PERMS = ['ViewChannel', 'SendMessages', 'ReadMessageHistory', 'AttachFiles', 'EmbedLinks', 'ManageChannels'];
const sleepReal = (ms) => new Promise((r) => { setTimeout(r, ms).unref?.(); });

const slug = (s, n = 20) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, n) || 'membre';
const channelName = (t, username, closed = false) => `${closed ? 'ferme' : 'ticket'}-${String(t.number).padStart(4, '0')}-${slug(username)}`;

function staffRoleIds(cfg, category = null) {
  return [...new Set([...cfg.roles.supportRoleIds, ...cfg.roles.modRoleIds, ...cfg.roles.adminRoleIds, category?.role_id].filter(Boolean))];
}

/** Équipe de support : administrateur, propriétaire, rôle de support/modération/administration ou rôle de la catégorie. */
function isStaff(member, guild, cfg, category = null) {
  if (!member) return false;
  if (env.ownerIds.includes(member.id) || member.id === guild.ownerId || member.permissions?.has?.('Administrator')) return true;
  const roles = member.roles?.cache;
  return !!roles && staffRoleIds(cfg, category).some((id) => roles.has(id));
}

async function requireStaff(ctx, interaction, ticket = null) {
  const cfg = await ctx.settings.get(interaction.guildId);
  const category = ticket?.category_id ? await ctx.tickets.getCategory(interaction.guildId, ticket.category_id).catch(() => null) : null;
  if (!isStaff(interaction.member, interaction.guild, cfg, category)) throw new PermissionError('Cette action est réservée à l\'équipe de support.');
  return cfg;
}

async function fetchChannel(guild, id) {
  if (!id) return null;
  try { return await guild.channels.fetch(id); } catch { return null; }
}

async function ticketLog(ctx, guild, payload) {
  try {
    const cfg = await ctx.settings.get(guild.id);
    const ch = await fetchChannel(guild, cfg.tickets.logChannelId ?? cfg.channels.logChannelId);
    if (ch) await ch.send({ allowedMentions: { parse: [] }, ...payload });
  } catch (err) { log.warn(`Logs des tickets inaccessibles : ${err.message}`); }
}

const controlRow = (claimed = false) => new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId('ticket:close').setLabel('Fermer').setEmoji('🔒').setStyle(ButtonStyle.Danger),
  new ButtonBuilder().setCustomId('ticket:claim').setLabel(claimed ? 'Pris en charge' : 'Prendre en charge').setEmoji('🙋').setStyle(ButtonStyle.Primary).setDisabled(claimed),
);
const closedRow = () => new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId('ticket:reopen').setLabel('Rouvrir').setEmoji('🔓').setStyle(ButtonStyle.Success),
  new ButtonBuilder().setCustomId('ticket:delete').setLabel('Supprimer').setEmoji('🗑️').setStyle(ButtonStyle.Danger),
);

/** Panneau d'ouverture : boutons (≤ 5 catégories) ou menu déroulant. Crée une catégorie « Support » si aucune n'existe. */
async function panelPayload(ctx, guild) {
  let cats = await ctx.tickets.listCategories(guild.id);
  if (!cats.length) cats = [await ctx.tickets.addCategory(guild.id, { name: 'Support', emoji: '🎫', description: 'Une question ou un problème' })];
  const { tickets: cfg } = await ctx.settings.get(guild.id);
  const embed = embeds.info(cfg.panelTitle, cfg.panelDescription);
  if (cats.length > 1) embed.addFields({ name: 'Catégories', value: cats.map((c) => `${c.emoji ?? '🎫'} **${c.name}**${c.description ? ` — ${c.description}` : ''}`).join('\n').slice(0, 1024) });
  let components;
  if (cats.length <= 5) {
    const row = new ActionRowBuilder();
    for (const c of cats) {
      const b = new ButtonBuilder().setCustomId(`ticket:open:${c.id}`).setLabel(c.name.slice(0, 80)).setStyle(ButtonStyle.Primary);
      if (c.emoji) b.setEmoji(c.emoji);
      row.addComponents(b);
    }
    components = [row];
  } else {
    const menu = new StringSelectMenuBuilder().setCustomId('ticket:select').setPlaceholder('Choisis une catégorie…')
      .addOptions(cats.map((c) => ({ label: c.name.slice(0, 100), value: String(c.id), description: c.description?.slice(0, 100) || undefined, emoji: c.emoji || undefined })));
    components = [new ActionRowBuilder().addComponents(menu)];
  }
  return { embeds: [embed], components };
}

async function createChannel(guild, cfg, category, ticket, user) {
  const staff = staffRoleIds(cfg, category);
  const overwrites = [
    { id: guild.roles.everyone.id, deny: ['ViewChannel'] },
    { id: user.id, allow: Object.keys(USER_PERMS) },
    ...staff.map((id) => ({ id, allow: Object.keys(USER_PERMS) })),
    { id: guild.client.user.id, allow: BOT_PERMS },
  ];
  const base = {
    name: channelName(ticket, user.username), type: ChannelType.GuildText, permissionOverwrites: overwrites,
    topic: `Ticket #${ticket.number} · ${category?.name ?? 'Support'} · <@${user.id}>`.slice(0, 1024), reason: `Ticket #${ticket.number} ouvert par ${user.username}`,
  };
  try {
    return await guild.channels.create(cfg.tickets.categoryChannelId ? { ...base, parent: cfg.tickets.categoryChannelId } : base);
  } catch (err) {
    const code = err?.code ?? err?.rawError?.code;
    if (cfg.tickets.categoryChannelId && (code === 10003 || code === 50035)) return guild.channels.create(base); // catégorie Discord supprimée
    throw mapDiscordError(err);
  }
}

/** Ouvre un ticket : réserve le numéro, crée le salon privé, envoie l'accueil. Retourne { ticket, channel }. */
async function openTicket(ctx, guild, user, { categoryId, subject, details }) {
  const cfg = await ctx.settings.get(guild.id);
  const category = await ctx.tickets.getCategory(guild.id, categoryId);
  const ticket = await ctx.tickets.reserve(guild.id, { userId: user.id, categoryId: category.id, subject, details });
  let channel;
  try {
    channel = await createChannel(guild, cfg, category, ticket, user);
  } catch (err) {
    await ctx.tickets.discard(guild.id, ticket.id);
    throw err instanceof UserError ? err : new UserError('Impossible de créer le salon du ticket. Vérifie que j\'ai la permission « Gérer les salons ».');
  }
  await ctx.tickets.attachChannel(guild.id, ticket.id, channel.id);
  const staff = staffRoleIds(cfg, category);
  const vars = { user: `<@${user.id}>`, number: ticket.number, category: category.name, subject: ticket.subject };
  const embed = embeds.info(`${category.emoji ?? '🎫'} Ticket #${ticket.number} · ${category.name}`, render(category.welcome_message || cfg.tickets.welcomeMessage, vars));
  if (ticket.details) embed.addFields({ name: 'Détails', value: ticket.details.slice(0, 1024) });
  const ping = cfg.tickets.pingSupport && staff.length ? staff.map((r) => `<@&${r}>`).join(' ') : '';
  try {
    await channel.send({ content: `<@${user.id}> ${ping}`.trim(), embeds: [embed], components: [controlRow()], allowedMentions: { users: [user.id], roles: cfg.tickets.pingSupport ? staff : [] } });
  } catch (err) { log.warn(`Ticket #${ticket.number} : message d'accueil impossible (${err.message})`); }
  await ticketLog(ctx, guild, { embeds: [embeds.info(`🎫 Ticket #${ticket.number} ouvert`, `Par <@${user.id}> · ${category.name}\nSujet : ${ticket.subject}\nSalon : <#${channel.id}>`)] });
  return { ticket: await ctx.tickets.get(guild.id, ticket.id), channel };
}

async function sendTranscript(ctx, guild, ticket, channel, category) {
  if (!channel) return { logged: false, dm: false };
  const messages = await fetchHistory(channel);
  const html = renderTranscript({ ticket, guildName: guild.name, categoryName: category?.name, messages });
  const file = () => new AttachmentBuilder(Buffer.from(html, 'utf8'), { name: `ticket-${String(ticket.number).padStart(4, '0')}.html` });
  const cfg = (await ctx.settings.get(guild.id)).tickets;
  const summary = embeds.info(`📄 Transcription · ticket #${ticket.number}`, `**Sujet :** ${ticket.subject}\n**Membre :** <@${ticket.user_id}>\n**Fermé par :** ${ticket.closed_by ? `<@${ticket.closed_by}>` : '—'}\n**Raison :** ${ticket.close_reason ?? '—'}\n**Messages :** ${messages.length}`);
  const logCh = await fetchChannel(guild, cfg.logChannelId ?? (await ctx.settings.get(guild.id)).channels.logChannelId);
  let logged = false;
  let dm = false;
  if (logCh) { try { await logCh.send({ embeds: [summary], files: [file()], allowedMentions: { parse: [] } }); logged = true; } catch (err) { log.warn(`Transcription non envoyée : ${err.message}`); } }
  if (cfg.dmTranscript) {
    try {
      const member = await guild.members.fetch(ticket.user_id);
      await member.user.send({ embeds: [embeds.info(`Ton ticket #${ticket.number} sur ${guild.name} est fermé`, `Sujet : ${ticket.subject}\nRaison : ${ticket.close_reason ?? '—'}\nTu trouveras la transcription en pièce jointe.`)], files: [file()] });
      dm = true;
    } catch { /* messages privés fermés ou membre parti */ }
  }
  return { logged, dm };
}

/** Ferme un ticket : verrouille l'écriture du membre, envoie la transcription, propose Rouvrir / Supprimer. */
async function closeTicket(ctx, guild, ticket, closerId, reason = '') {
  const closed = await ctx.tickets.close(guild.id, ticket.id, closerId, reason);
  const channel = await fetchChannel(guild, closed.channel_id);
  const category = closed.category_id ? await ctx.tickets.getCategory(guild.id, closed.category_id).catch(() => null) : null;
  let transcript = { logged: false, dm: false };
  try { transcript = await sendTranscript(ctx, guild, closed, channel, category); } catch (err) { log.warn(`Transcription du ticket #${closed.number} : ${err.message}`); }
  if (channel) {
    try {
      await channel.permissionOverwrites.edit(closed.user_id, { SendMessages: false }, { reason: `Ticket #${closed.number} fermé` });
      const owner = await guild.members.fetch(closed.user_id).catch(() => null);
      await channel.setName?.(channelName(closed, owner?.user?.username ?? closed.user_id, true));
    } catch (err) { log.warn(`Ticket #${closed.number} : verrouillage partiel (${err.message})`); }
    await channel.send({ embeds: [embeds.warn(`Ticket #${closed.number} fermé`, `Fermé par <@${closerId}>${closed.close_reason ? `\n**Raison :** ${closed.close_reason}` : ''}`)], components: [closedRow()], allowedMentions: { parse: [] } }).catch(() => {});
  }
  return { ticket: closed, transcript };
}

async function reopenTicket(ctx, guild, ticket, byId) {
  const t = await ctx.tickets.reopen(guild.id, ticket.id);
  const channel = await fetchChannel(guild, t.channel_id);
  if (!channel) throw new UserError('Le salon de ce ticket n\'existe plus.');
  try {
    await channel.permissionOverwrites.edit(t.user_id, { SendMessages: true }, { reason: `Ticket #${t.number} rouvert` });
    const owner = await guild.members.fetch(t.user_id).catch(() => null);
    await channel.setName?.(channelName(t, owner?.user?.username ?? t.user_id));
  } catch (err) { throw mapDiscordError(err); }
  await channel.send({ content: `<@${t.user_id}>`, embeds: [embeds.success(`Ticket #${t.number} rouvert`, `Rouvert par <@${byId}>.`)], components: [controlRow(!!t.claimed_by)], allowedMentions: { users: [t.user_id] } }).catch(() => {});
  await ticketLog(ctx, guild, { embeds: [embeds.info(`🔓 Ticket #${t.number} rouvert`, `Par <@${byId}>`)] });
  return t;
}

/** Supprime le salon après un délai (transcription faite d'abord si le ticket était encore ouvert). */
async function deleteTicket(ctx, guild, ticket, byId) {
  let t = ticket;
  if (t.status === 'open') t = (await closeTicket(ctx, guild, t, byId, 'Supprimé par le staff')).ticket;
  await ctx.tickets.markDeleted(guild.id, t.id);
  const channel = await fetchChannel(guild, t.channel_id);
  const delay = (await ctx.settings.get(guild.id)).tickets.deleteDelaySec;
  if (channel) {
    await channel.send({ embeds: [embeds.warn('Suppression du ticket', `Ce salon sera supprimé dans ${delay} s.`)] }).catch(() => {});
    await (ctx.sleep ?? sleepReal)(delay * 1000);
    try { await channel.delete(`Ticket #${t.number} supprimé par ${byId}`); } catch (err) { throw mapDiscordError(err); }
  }
  await ticketLog(ctx, guild, { embeds: [embeds.info(`🗑️ Ticket #${t.number} supprimé`, `Par <@${byId}>`)] });
  return t;
}

async function claimTicket(ctx, guild, ticket, userId, { force = false } = {}) {
  const t = await ctx.tickets.claim(guild.id, ticket.id, userId, { force });
  const channel = await fetchChannel(guild, t.channel_id);
  await channel?.send({ embeds: [embeds.info('🙋 Ticket pris en charge', `<@${userId}> s'occupe de ce ticket.`)], allowedMentions: { parse: [] } }).catch(() => {});
  return t;
}

async function addToTicket(ctx, guild, ticket, userId, byId) {
  if (ticket.status !== 'open') throw new UserError('Rouvre d\'abord le ticket.');
  const channel = await fetchChannel(guild, ticket.channel_id);
  if (!channel) throw new UserError('Le salon de ce ticket n\'existe plus.');
  try { await channel.permissionOverwrites.edit(userId, USER_PERMS, { reason: `Ajouté au ticket #${ticket.number} par ${byId}` }); } catch (err) { throw mapDiscordError(err); }
  await channel.send({ content: `<@${userId}>`, embeds: [embeds.info('Membre ajouté', `<@${userId}> a été ajouté au ticket par <@${byId}>.`)], allowedMentions: { users: [userId] } }).catch(() => {});
}

async function removeFromTicket(ctx, guild, ticket, userId, byId) {
  if (userId === ticket.user_id) throw new UserError('Impossible de retirer le membre qui a ouvert le ticket. Ferme le ticket à la place.');
  const channel = await fetchChannel(guild, ticket.channel_id);
  if (!channel) throw new UserError('Le salon de ce ticket n\'existe plus.');
  try { await channel.permissionOverwrites.delete(userId, `Retiré du ticket #${ticket.number} par ${byId}`); } catch (err) { throw mapDiscordError(err); }
  await channel.send({ embeds: [embeds.info('Membre retiré', `<@${userId}> a été retiré du ticket par <@${byId}>.`)], allowedMentions: { parse: [] } }).catch(() => {});
}

/** Transcription à la demande (envoyée dans le salon courant). */
async function transcriptNow(ctx, guild, ticket) {
  const channel = await fetchChannel(guild, ticket.channel_id);
  if (!channel) throw new UserError('Le salon de ce ticket n\'existe plus.');
  const category = ticket.category_id ? await ctx.tickets.getCategory(guild.id, ticket.category_id).catch(() => null) : null;
  const html = renderTranscript({ ticket, guildName: guild.name, categoryName: category?.name, messages: await fetchHistory(channel) });
  return new AttachmentBuilder(Buffer.from(html, 'utf8'), { name: `ticket-${String(ticket.number).padStart(4, '0')}.html` });
}

// ---------- signalements ----------
const reportRow = (id, disabled = false) => new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId(`report:resolve:${id}`).setLabel('Résolu').setEmoji('✅').setStyle(ButtonStyle.Success).setDisabled(disabled),
  new ButtonBuilder().setCustomId(`report:dismiss:${id}`).setLabel('Classer').setEmoji('🗑️').setStyle(ButtonStyle.Secondary).setDisabled(disabled),
);

function reportEmbed(r, status = r.status) {
  const e = embeds.warn(`🚩 Signalement n°${r.id}${status === 'open' ? '' : status === 'resolved' ? ' · résolu' : ' · classé'}`, r.reason)
    .addFields({ name: 'Signalé', value: `<@${r.target_user_id}>`, inline: true }, { name: 'Par', value: `<@${r.reporter_id}>`, inline: true });
  if (r.message_link) e.addFields({ name: 'Message', value: r.message_link.slice(0, 1024) });
  if (r.handled_by) e.addFields({ name: 'Traité par', value: `<@${r.handled_by}>`, inline: true });
  return e;
}

async function postReport(ctx, guild, report) {
  const cfg = await ctx.settings.get(guild.id);
  const ch = await fetchChannel(guild, cfg.tickets.reportChannelId ?? cfg.channels.modLogChannelId ?? cfg.channels.logChannelId);
  if (!ch) throw new UserError('Les signalements ne sont pas encore configurés : un administrateur doit définir le salon avec `/ticket config reports:#salon`.');
  const staff = cfg.roles.modRoleIds;
  const msg = await ch.send({ content: staff.length ? staff.map((r) => `<@&${r}>`).join(' ') : undefined, embeds: [reportEmbed(report)], components: [reportRow(report.id)], allowedMentions: { roles: staff } });
  await ctx.tickets.attachReportMessage(guild.id, report.id, ch.id, msg?.id ?? null);
  return msg;
}

module.exports = {
  staffRoleIds, isStaff, requireStaff, panelPayload, openTicket, closeTicket, reopenTicket, deleteTicket, claimTicket,
  addToTicket, removeFromTicket, transcriptNow, postReport, reportEmbed, reportRow, controlRow, closedRow, channelName, slug,
};
