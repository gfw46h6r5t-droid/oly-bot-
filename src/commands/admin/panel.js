'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { requireAdmin, ephemeral, send } = require('../../utils/discord');
const views = require('../../panel/views');
const { sectionById, SECTIONS } = require('../../panel/sections');

module.exports = {
  module: 'admin',
  lock: false,
  data: new SlashCommandBuilder().setName('panel').setDescription('Panneau de configuration du bot (administrateurs)')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addStringOption((o) => o.setName('section').setDescription('Ouvrir directement une section').setRequired(false)
      .addChoices(...SECTIONS.map((s) => ({ name: s.name, value: s.id })))),
  async execute(interaction, ctx) {
    await requireAdmin(interaction, ctx);
    const id = interaction.options.getString('section');
    const payload = id && sectionById(id) ? await views.section(ctx, interaction.guildId, id, 0) : await views.home(ctx, interaction.guildId);
    return send(interaction, ephemeral(payload));
  },
};
