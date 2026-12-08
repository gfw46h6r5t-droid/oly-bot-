'use strict';
const { SlashCommandBuilder } = require('discord.js');
const embeds = require('../../utils/embeds');
const { icons } = require('../../config/theme');
const { money } = require('../../utils/format');
const { parseAmount } = require('../../utils/amounts');
const { send } = require('../../utils/discord');

module.exports = {
  module: 'economy',
  data: new SlashCommandBuilder().setName('deposit').setDescription('Dépose de l\'argent liquide à la banque')
    .addStringOption((o) => o.setName('amount').setDescription('Montant : 500, 1,5k, 50 % ou tout').setRequired(true)),
  async execute(interaction, ctx) {
    const g = interaction.guildId;
    const eco = await ctx.settings.eco(g);
    const acc = await ctx.accounts.getAccount(g, interaction.user.id);
    const amount = parseAmount(interaction.options.getString('amount', true), { all: acc.wallet });
    const r = await ctx.accounts.deposit(g, interaction.user.id, amount);
    await send(interaction, { embeds: [embeds.success('Dépôt effectué', `${icons.bank} ${money(eco, r.amount)} déposés.`)
      .addFields({ name: 'Liquide', value: money(eco, r.wallet), inline: true }, { name: 'Banque', value: money(eco, r.bank), inline: true })] });
  },
};
