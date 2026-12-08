'use strict';
const { SlashCommandBuilder } = require('discord.js');
const embeds = require('../../utils/embeds');
const { icons } = require('../../config/theme');
const { money } = require('../../utils/format');
const { send } = require('../../utils/discord');
const { targetUser } = require('./_helpers');

module.exports = {
  module: 'economy',
  data: new SlashCommandBuilder().setName('inventory').setDescription('Affiche ton inventaire ou celui d\'un membre')
    .addUserOption((o) => o.setName('user').setDescription('Le membre').setRequired(false)),
  async execute(interaction, ctx) {
    const user = targetUser(interaction);
    const eco = await ctx.settings.eco(interaction.guildId);
    const inv = await ctx.shop.inventory(interaction.guildId, user.id);
    const lines = inv.items.map((i) => `${i.emoji} **${i.name}** ×${i.quantity} — ${money(eco, i.unit * i.quantity)}`);
    await send(interaction, { embeds: [embeds.info(`${icons.bag} Inventaire de ${user.displayName ?? user.username}`, lines.join('\n') || 'Inventaire vide.')
      .addFields({ name: 'Valeur estimée', value: money(eco, inv.value), inline: true })] });
  },
};
