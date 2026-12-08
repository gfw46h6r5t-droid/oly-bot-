'use strict';
const { SlashCommandBuilder } = require('discord.js');
const embeds = require('../../utils/embeds');
const { icons } = require('../../config/theme');
const { money, moneyPlain } = require('../../utils/format');
const { paginate } = require('../../utils/paginate');

const MEDALS = ['🥇', '🥈', '🥉'];

module.exports = {
  module: 'economy',
  data: new SlashCommandBuilder().setName('leaderboard').setDescription('Classement des membres les plus riches'),
  async execute(interaction, ctx) {
    const g = interaction.guildId;
    const eco = await ctx.settings.eco(g);
    await paginate(interaction, async (page) => {
      const [lb, wealth] = await Promise.all([ctx.leaderboard.richest(g, { page, size: 10 }), ctx.leaderboard.serverWealth(g)]);
      const lines = lb.rows.map((r, i) => {
        const n = page * 10 + i;
        return `${MEDALS[n] ?? `**${n + 1}.**`} <@${r.user_id}> — ${money(eco, r.total)}`;
      });
      const e = embeds.gold(`${icons.trophy} Classement des fortunes`, lines.join('\n') || 'Aucun membre pour le moment.')
        .addFields(
          { name: 'Richesse des membres', value: money(eco, wealth.wallet + wealth.bank), inline: true },
          { name: 'Entreprises', value: money(eco, wealth.companies), inline: true },
          { name: 'Trésor du serveur', value: money(eco, wealth.treasury), inline: true },
        ).setFooter({ text: `Page ${page + 1}/${lb.pages} · ${wealth.members} membres · total ${moneyPlain(eco, wealth.total)}` });
      return { embed: e, pages: lb.pages };
    });
  },
};
