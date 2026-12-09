'use strict';
const { ActionRowBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const embeds = require('../utils/embeds');
const { UserError } = require('../utils/errors');
const { EPHEMERAL } = require('../utils/discord');
const { KeyedLock } = require('../utils/mutex');
const { RateLimiter } = require('../utils/rateLimit');
const A = require('./actions');

const PREFIXES = ['ticket:', 'report:'];
const locks = new KeyedLock();
const limiter = new RateLimiter({ max: 8, windowMs: 10_000 });
setInterval(() => limiter.sweep(), 60_000).unref?.();

const isTicketComponent = (interaction) => (interaction.isButton?.() || interaction.isStringSelectMenu?.() || interaction.isModalSubmit?.())
  && PREFIXES.some((p) => interaction.customId?.startsWith(p));

const input = (id, label, style, { required = false, min, max, placeholder } = {}) => {
  const t = new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(required);
  if (min) t.setMinLength(min);
  if (max) t.setMaxLength(max);
  if (placeholder) t.setPlaceholder(placeholder);
  return new ActionRowBuilder().addComponents(t);
};

const reply = (interaction, embed) => (interaction.deferred || interaction.replied
  ? interaction.editReply({ embeds: [embed], components: [] })
  : interaction.reply({ embeds: [embed], flags: EPHEMERAL }));

async function showOpenModal(interaction, ctx, categoryId) {
  const cat = await ctx.tickets.getCategory(interaction.guildId, categoryId);
  const modal = new ModalBuilder().setCustomId(`ticket:modal:${cat.id}`).setTitle(`Ticket · ${cat.name}`.slice(0, 45)).addComponents(
    input('subject', 'Sujet', TextInputStyle.Short, { required: true, min: 3, max: 100, placeholder: 'En quelques mots' }),
    input('details', 'Détails', TextInputStyle.Paragraph, { required: false, max: 1000, placeholder: 'Explique ton problème ou ta demande' }),
  );
  await interaction.showModal(modal);
}

async function loadTicket(ctx, interaction) {
  const t = await ctx.tickets.byChannel(interaction.guildId, interaction.channelId);
  if (!t) throw new UserError('Ce salon n\'est plus lié à un ticket.');
  return t;
}

/** Peut fermer : le membre qui a ouvert (si autorisé) ou le staff. */
async function requireCanClose(ctx, interaction, ticket) {
  const cfg = await ctx.settings.get(interaction.guildId);
  if (interaction.user.id === ticket.user_id && cfg.tickets.allowUserClose) return;
  await A.requireStaff(ctx, interaction, ticket);
}

async function onButton(interaction, ctx, parts) {
  const [kind, action, arg] = parts;
  const g = interaction.guild;
  if (kind === 'ticket' && action === 'open') return showOpenModal(interaction, ctx, arg);
  if (kind === 'ticket' && action === 'close') {
    const t = await loadTicket(ctx, interaction);
    if (t.status !== 'open') throw new UserError('Ce ticket est déjà fermé.');
    await requireCanClose(ctx, interaction, t);
    return interaction.showModal(new ModalBuilder().setCustomId('ticket:closemodal').setTitle(`Fermer le ticket #${t.number}`.slice(0, 45))
      .addComponents(input('reason', 'Raison (facultatif)', TextInputStyle.Paragraph, { required: false, max: 300 })));
  }
  if (kind === 'ticket' && action === 'claim') {
    const t = await loadTicket(ctx, interaction);
    await A.requireStaff(ctx, interaction, t);
    await A.claimTicket(ctx, g, t, interaction.user.id);
    return interaction.update?.({ components: [A.controlRow(true)] }) ?? reply(interaction, embeds.success('Ticket pris en charge'));
  }
  if (kind === 'ticket' && action === 'reopen') {
    const t = await loadTicket(ctx, interaction);
    if (interaction.user.id !== t.user_id) await A.requireStaff(ctx, interaction, t);
    else await requireCanClose(ctx, interaction, t);
    await interaction.deferReply({ flags: EPHEMERAL });
    await A.reopenTicket(ctx, g, t, interaction.user.id);
    return reply(interaction, embeds.success('Ticket rouvert'));
  }
  if (kind === 'ticket' && action === 'delete') {
    const t = await loadTicket(ctx, interaction);
    await A.requireStaff(ctx, interaction, t);
    await interaction.deferReply({ flags: EPHEMERAL });
    await A.deleteTicket(ctx, g, t, interaction.user.id);
    return reply(interaction, embeds.success('Ticket supprimé')).catch(() => {});
  }
  if (kind === 'report' && (action === 'resolve' || action === 'dismiss')) {
    await A.requireStaff(ctx, interaction);
    const status = action === 'resolve' ? 'resolved' : 'dismissed';
    const r = await ctx.tickets.handleReport(interaction.guildId, Number(arg), interaction.user.id, status);
    return interaction.update({ embeds: [A.reportEmbed(r)], components: [A.reportRow(r.id, true)] });
  }
  throw new UserError('Bouton inconnu ou expiré.');
}

async function onModal(interaction, ctx, parts) {
  const [, action, arg] = parts;
  const g = interaction.guild;
  if (action === 'modal') {
    await interaction.deferReply({ flags: EPHEMERAL });
    const { ticket, channel } = await locks.run(`open:${interaction.guildId}:${interaction.user.id}`, () => A.openTicket(ctx, g, interaction.user, {
      categoryId: arg, subject: interaction.fields.getTextInputValue('subject'), details: interaction.fields.getTextInputValue('details') ?? '',
    }));
    return reply(interaction, embeds.success(`Ticket #${ticket.number} créé`, `Rends-toi dans <#${channel.id}>.`));
  }
  if (action === 'closemodal') {
    const t = await loadTicket(ctx, interaction);
    await requireCanClose(ctx, interaction, t);
    await interaction.deferReply({ flags: EPHEMERAL });
    await A.closeTicket(ctx, g, t, interaction.user.id, interaction.fields.getTextInputValue('reason') ?? '');
    return reply(interaction, embeds.success(`Ticket #${t.number} fermé`));
  }
  throw new UserError('Formulaire inconnu ou expiré.');
}

/** Point d'entrée des boutons / menus / formulaires du module (retourne true si l'interaction lui appartient). */
async function handle(interaction, ctx) {
  if (!isTicketComponent(interaction)) return false;
  if (!interaction.inGuild()) throw new UserError('Les tickets ne fonctionnent que dans un serveur.');
  const wait = limiter.check(`${interaction.guildId}:${interaction.user.id}`);
  if (wait) throw new UserError(`Doucement ! Réessaie dans ${Math.ceil(wait / 1000)} s.`);
  if (!(await ctx.settings.isModuleEnabled(interaction.guildId, 'tickets'))) throw new UserError('Ce module est désactivé sur ce serveur.');
  const parts = interaction.customId.split(':');
  if (interaction.isModalSubmit()) await onModal(interaction, ctx, parts);
  else if (interaction.isStringSelectMenu()) await showOpenModal(interaction, ctx, interaction.values[0]);
  else await onButton(interaction, ctx, parts);
  return true;
}

module.exports = { handle, isTicketComponent, _limiter: limiter };
