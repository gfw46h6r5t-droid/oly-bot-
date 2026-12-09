'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const embeds = require('../../utils/embeds');
const { send } = require('../../utils/discord');
const { requireMod } = require('../../moderation/actions');
const { channelOption, resolveChannel, discord, logAction } = require('./_helpers');

module.exports = {
  data: new SlashCommandBuilder().setName('slowmode').setDescription('Règle le mode lent d\'un salon')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addIntegerOption((o) => o.setName('seconds').setDescription('Délai entre deux messages (0 = désactivé, max 21600)').setRequired(true).setMinValue(0).setMaxValue(21600))
    .addChannelOption(channelOption),
  async execute(interaction, ctx) {
    await requireMod(interaction, ctx, PermissionFlagsBits.ManageChannels);
    const channel = await resolveChannel(interaction);
    const s = interaction.options.getInteger('seconds', true);
    await discord(() => channel.setRateLimitPerUser(s, 'Mode lent'));
    await logAction(interaction, ctx, '🐌 Mode lent', `<#${channel.id}> : ${s ? `${s} s` : 'désactivé'}`);
    await send(interaction, { embeds: [embeds.success('Mode lent', s ? `<#${channel.id}> : un message toutes les **${s} s**.` : `Mode lent désactivé dans <#${channel.id}>.`)] });
  },
};
