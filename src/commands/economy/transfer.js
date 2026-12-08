'use strict';
const { SlashCommandBuilder } = require('discord.js');
const embeds = require('../../utils/embeds');
const { icons } = require('../../config/theme');
const { money, pct } = require('../../utils/format');
const { parseAmount } = require('../../utils/amounts');
const { send } = require('../../utils/discord');
const { confirm } = require('../../utils/confirm');
const { UserError } = require('../../utils/errors');

module.exports = {
  module: 'economy',
  data: new SlashCommandBuilder().setName('transfer').setDescription('Envoie de l\'argent liquide à un membre')
    .addUserOption((o) => o.setName('user').setDescription('Le destinataire').setRequired(true))
    .addStringOption((o) => o.setName('amount').setDescription('Montant : 500, 1,5k, 50 % ou tout').setRequired(true)),
  async execute(interaction, ctx) {
    const g = interaction.guildId;
    const to = interaction.options.getUser('user', true);
    if (to.bot) throw new UserError('Tu ne peux pas envoyer d\'argent à un bot.');
    if (to.id === interaction.user.id) throw new UserError('Tu ne peux pas te faire un virement à toi-même.');
    const eco = await ctx.settings.eco(g);
    const acc = await ctx.accounts.getAccount(g, interaction.user.id);
    const amount = parseAmount(interaction.options.getString('amount', true), { all: acc.wallet });

    if (eco.confirmAbove > 0 && amount >= eco.confirmAbove) {
      const tax = Math.floor((amount * eco.transferTaxPct) / 100);
      const ok = await confirm(interaction, embeds.warn('Confirmer le virement',
        `Envoyer ${money(eco, amount)} à <@${to.id}> ?\nTaxe (${pct(eco.transferTaxPct)}) : ${money(eco, tax)} — le destinataire reçoit ${money(eco, amount - tax)}.`));
      if (!ok) return;
    }
    const r = await ctx.accounts.transfer(g, interaction.user.id, to.id, amount);
    await send(interaction, { embeds: [embeds.success('Virement effectué', `${icons.money} ${money(eco, r.net)} envoyés à <@${to.id}>.`)
      .addFields({ name: 'Taxe', value: money(eco, r.tax), inline: true }, { name: 'Total débité', value: money(eco, r.amount), inline: true })] });
  },
};
