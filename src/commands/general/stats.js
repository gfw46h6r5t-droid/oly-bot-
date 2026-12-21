'use strict';
const { SlashCommandBuilder } = require('discord.js');
const { send } = require('../../utils/discord');
const { UserError } = require('../../utils/errors');
const { build, VIEWS } = require('../../stats/views');

const PERIOD = (o) => o.setName('period').setDescription('Période (14 jours par défaut)').setRequired(false)
  .addChoices({ name: '7 jours', value: 7 }, { name: '14 jours', value: 14 }, { name: '30 jours', value: 30 });
const RANKINGS = ['top', 'msgUsers', 'voiceUsers', 'msgChannels', 'voiceChannels', 'emoji', 'invites'];

module.exports = {
  module: 'stats',
  data: new SlashCommandBuilder().setName('stats').setDescription('Statistiques d\'activité du serveur et des membres')
    .addSubcommand((s) => s.setName('user').setDescription('Carte de statistiques d\'un membre')
      .addUserOption((o) => o.setName('user').setDescription('Le membre (toi par défaut)').setRequired(false)).addIntegerOption(PERIOD))
    .addSubcommand((s) => s.setName('server').setDescription('Vue d\'ensemble du serveur').addIntegerOption(PERIOD))
    .addSubcommand((s) => s.setName('top').setDescription('Classements des membres, salons et émojis')
      .addStringOption((o) => o.setName('ranking').setDescription('Classement').setRequired(false)
        .addChoices(...RANKINGS.map((k) => ({ name: VIEWS[k].label, value: k }))))
      .addIntegerOption(PERIOD))
    .addSubcommand((s) => s.setName('economy').setDescription('Argent, bourse, crypto et casino').addIntegerOption(PERIOD))
    .addSubcommand((s) => s.setName('community').setDescription('Membres, tickets et sanctions').addIntegerOption(PERIOD)),

  async execute(interaction, ctx) {
    const o = interaction.options;
    const sub = o.getSubcommand();
    const days = o.getInteger('period') ?? 14;
    let state;
    if (sub === 'user') {
      const u = o.getUser('user') ?? interaction.user;
      if (u.bot) throw new UserError('Les bots ne sont pas comptés dans les statistiques.');
      state = { view: 'me', target: u.id, days };
    } else if (sub === 'server') state = { view: 'overview', target: '0', days };
    else if (sub === 'top') state = { view: o.getString('ranking') ?? 'top', target: '0', days };
    else state = { view: sub, target: '0', days };
    await interaction.deferReply?.();
    return send(interaction, await build(ctx, (interaction.guild?.id ? interaction.guild : { name: 'Serveur', ...interaction.guild, id: interaction.guildId }), state));
  },
};
