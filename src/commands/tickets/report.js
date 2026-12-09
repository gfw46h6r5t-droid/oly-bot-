'use strict';
const { SlashCommandBuilder } = require('discord.js');
const embeds = require('../../utils/embeds');
const { send, ephemeral, EPHEMERAL } = require('../../utils/discord');
const { UserError } = require('../../utils/errors');
const { postReport } = require('../../tickets/actions');

const LINK = /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/channels\/([\w@]+)\/\d+\/\d+$/;

module.exports = {
  module: 'tickets',
  data: new SlashCommandBuilder().setName('report').setDescription('Signale un membre ou un message à l\'équipe de modération')
    .addUserOption((o) => o.setName('user').setDescription('Membre signalé').setRequired(true))
    .addStringOption((o) => o.setName('reason').setDescription('Que s\'est-il passé ?').setRequired(true).setMinLength(5).setMaxLength(500))
    .addStringOption((o) => o.setName('message_link').setDescription('Lien du message concerné (facultatif)').setRequired(false).setMaxLength(200)),

  async execute(interaction, ctx) {
    const target = interaction.options.getUser('user', true);
    if (target.bot) throw new UserError('Tu ne peux pas signaler un bot. Contacte l\'équipe par un ticket.');
    const link = interaction.options.getString('message_link');
    if (link && !LINK.test(link.trim())) throw new UserError('Le lien du message est invalide (clic droit sur le message → « Copier le lien du message »).');
    if (link && !link.includes(`/${interaction.guildId}/`)) throw new UserError('Ce lien ne vient pas de ce serveur.');
    await interaction.deferReply?.({ flags: EPHEMERAL });
    const report = await ctx.tickets.createReport(interaction.guildId, { reporterId: interaction.user.id, targetId: target.id, reason: interaction.options.getString('reason', true), messageLink: link?.trim() ?? null });
    try { await postReport(ctx, interaction.guild, report); } catch (err) {
      await ctx.tickets.discardReport(interaction.guildId, report.id).catch(() => {});
      throw err;
    }
    return send(interaction, ephemeral({ embeds: [embeds.success('Signalement envoyé', `Merci, l'équipe a reçu ton signalement n°${report.id}. Il reste confidentiel.`)] }));
  },
};
