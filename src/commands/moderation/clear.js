'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const embeds = require('../../utils/embeds');
const { send, ephemeral } = require('../../utils/discord');
const { requireMod } = require('../../moderation/actions');
const { discord, logAction } = require('./_helpers');

module.exports = {
  data: new SlashCommandBuilder().setName('clear').setDescription('Supprime les derniers messages du salon')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addIntegerOption((o) => o.setName('amount').setDescription('Nombre de messages (1-100)').setRequired(true).setMinValue(1).setMaxValue(100)),
  async execute(interaction, ctx) {
    await requireMod(interaction, ctx, PermissionFlagsBits.ManageMessages);
    const amount = interaction.options.getInteger('amount', true);
    await interaction.deferReply?.({ flags: ephemeral({}).flags });
    const deleted = await discord(() => interaction.channel.bulkDelete(amount, true));
    await logAction(interaction, ctx, '🧹 Messages supprimés', `${deleted.size} message(s) dans <#${interaction.channelId ?? interaction.channel.id}>.`);
    await send(interaction, { embeds: [embeds.success('Salon nettoyé', `${deleted.size} message(s) supprimé(s). Les messages de plus de 14 jours ne peuvent pas être supprimés en masse.`)] });
  },
};
