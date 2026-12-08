'use strict';
const { SlashCommandBuilder } = require('discord.js');
const embeds = require('../../utils/embeds');
const { icons } = require('../../config/theme');
const { money } = require('../../utils/format');
const { parseAmount } = require('../../utils/amounts');
const { send } = require('../../utils/discord');

module.exports = {
  module: 'economy',
  data: new SlashCommandBuilder().setName('withdraw').setDescription('Retire de l\'argent de ta banque')
    .addStringOption((o) => o.setName('amount').setDescription('Montant : 500, 1,5k, 50 % ou tout').setRequired(true)),
  async execute(interaction, ctx) {
    const g = interaction.guildId;
    const eco = await ctx.settings.eco(g);
    const acc = await ctx.accounts.getAccount(g, interaction.user.id);
    const amount = parseAmount(interaction.options.getString('amount', true), { all: acc.bank });
    const r = await ctx.accounts.withdraw(g, interaction.user.id, amount);
    await send(interaction, { embeds: [embeds.success('Retrait effectué', `${icons.wallet} ${money(eco, r.amount)} retirés.`)
      .addFields({ name: 'Liquide', value: money(eco, r.wallet), inline: true }, { name: 'Banque', value: money(eco, r.bank), inline: true })] });
  },
};
