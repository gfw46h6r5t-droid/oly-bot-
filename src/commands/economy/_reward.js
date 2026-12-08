'use strict';
const { SlashCommandBuilder } = require('discord.js');
const embeds = require('../../utils/embeds');
const { icons } = require('../../config/theme');
const { money, ts } = require('../../utils/format');
const { send } = require('../../utils/discord');

/** Fabrique /daily, /weekly et /monthly. */
module.exports = function rewardCommand(kind, description, title) {
  return {
    module: 'economy',
    data: new SlashCommandBuilder().setName(kind).setDescription(description),
    async execute(interaction, ctx) {
      const eco = await ctx.settings.eco(interaction.guildId);
      const r = await ctx.rewards.claim(interaction.guildId, interaction.user.id, kind);
      const e = embeds.success(title, `${icons.gift} Tu reçois ${money(eco, r.net)} en liquide.`);
      if (r.bonus) e.addFields({ name: 'Bonus de série', value: `+${money(eco, r.bonus)} (jour ${r.streak})`, inline: true });
      if (r.tax) e.addFields({ name: 'Taxe', value: `−${money(eco, r.tax)}`, inline: true });
      e.addFields({ name: 'Prochaine récompense', value: ts(r.nextAt), inline: true });
      await send(interaction, { embeds: [e] });
    },
  };
};
