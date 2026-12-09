'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const embeds = require('../../utils/embeds');
const { send } = require('../../utils/discord');
const { requireMod } = require('../../moderation/actions');
const { reasonOption, channelOption, resolveChannel, discord, logAction } = require('./_helpers');

module.exports = {
  data: new SlashCommandBuilder().setName('lock').setDescription('Verrouille un salon (plus personne ne peut écrire)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels).addChannelOption(channelOption).addStringOption(reasonOption),
  async execute(interaction, ctx) {
    await requireMod(interaction, ctx, PermissionFlagsBits.ManageChannels);
    const channel = await resolveChannel(interaction);
    const reason = interaction.options.getString('reason') || 'Salon verrouillé';
    await discord(() => channel.permissionOverwrites.edit(interaction.guild.roles.everyone, { SendMessages: false, SendMessagesInThreads: false, AddReactions: false }, { reason }));
    await logAction(interaction, ctx, '🔒 Salon verrouillé', `<#${channel.id}> — ${reason}`);
    await send(interaction, { embeds: [embeds.success('Salon verrouillé', `<#${channel.id}> est verrouillé. ${reason}`)] });
  },
};
