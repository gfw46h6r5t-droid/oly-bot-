'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const embeds = require('../../utils/embeds');
const { send } = require('../../utils/discord');
const { requireMod } = require('../../moderation/actions');
const { channelOption, resolveChannel, discord, logAction } = require('./_helpers');

module.exports = {
  data: new SlashCommandBuilder().setName('unlock').setDescription('Déverrouille un salon')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels).addChannelOption(channelOption),
  async execute(interaction, ctx) {
    await requireMod(interaction, ctx, PermissionFlagsBits.ManageChannels);
    const channel = await resolveChannel(interaction);
    await discord(() => channel.permissionOverwrites.edit(interaction.guild.roles.everyone, { SendMessages: null, SendMessagesInThreads: null, AddReactions: null }, { reason: 'Salon déverrouillé' }));
    await logAction(interaction, ctx, '🔓 Salon déverrouillé', `<#${channel.id}>`);
    await send(interaction, { embeds: [embeds.success('Salon déverrouillé', `<#${channel.id}> est de nouveau ouvert.`)] });
  },
};
