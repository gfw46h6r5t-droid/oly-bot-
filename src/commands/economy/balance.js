'use strict';
const { SlashCommandBuilder } = require('discord.js');
const embeds = require('../../utils/embeds');
const { icons } = require('../../config/theme');
const { money } = require('../../utils/format');
const { send } = require('../../utils/discord');
const { targetUser } = require('./_helpers');

module.exports = {
  module: 'economy',
  data: new SlashCommandBuilder().setName('balance').setDescription('Affiche ton solde ou celui d\'un membre')
    .addUserOption((o) => o.setName('user').setDescription('Le membre à consulter').setRequired(false)),
  async execute(interaction, ctx) {
    const g = interaction.guildId;
    const user = targetUser(interaction);
    const eco = await ctx.settings.eco(g);
    const acc = await ctx.accounts.getAccount(g, user.id);
    const [debt, rank] = await Promise.all([ctx.accounts.debtOf(g, user.id), ctx.leaderboard.rankOf(g, user.id)]);
    const e = embeds.info(`${icons.wallet} Solde de ${user.displayName ?? user.username}`)
      .setThumbnail(user.displayAvatarURL())
      .addFields(
        { name: `${icons.wallet} Liquide`, value: money(eco, acc.wallet), inline: true },
        { name: `${icons.bank} Banque`, value: money(eco, acc.bank), inline: true },
        { name: `${icons.money} Total`, value: money(eco, acc.wallet + acc.bank), inline: true },
        { name: `${icons.trophy} Classement`, value: `#${rank}`, inline: true },
      );
    if (debt) e.addFields({ name: `${icons.loan} Dette`, value: money(eco, debt), inline: true });
    await send(interaction, { embeds: [e] });
  },
};
