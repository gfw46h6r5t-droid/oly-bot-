'use strict';
const { SlashCommandBuilder } = require('discord.js');
const { send } = require('../../utils/discord');
const { UserError } = require('../../utils/errors');
const { build, VIEWS } = require('../../profile/views');

module.exports = {
  module: 'economy',
  data: new SlashCommandBuilder().setName('profile').setDescription('Fiche complète d\'un membre : fortune, placements, patrimoine, niveau, historique')
    .addUserOption((o) => o.setName('user').setDescription('Le membre (toi par défaut)').setRequired(false))
    .addStringOption((o) => o.setName('section').setDescription('Partie du profil à ouvrir').setRequired(false)
      .addChoices(...Object.entries(VIEWS).map(([k, v]) => ({ name: v.label, value: k })))),
  async execute(interaction, ctx) {
    const user = interaction.options.getUser('user') ?? interaction.user;
    if (user.bot) throw new UserError('Les bots n\'ont pas de profil.');
    await interaction.deferReply?.();
    return send(interaction, await build(ctx, (interaction.guild?.id ? interaction.guild : { name: 'Serveur', ...interaction.guild, id: interaction.guildId }), { view: interaction.options.getString('section') ?? 'main', userId: user.id }));
  },
};
