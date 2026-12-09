'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const embeds = require('../../utils/embeds');
const { send } = require('../../utils/discord');
const { UserError } = require('../../utils/errors');
const { requireMod, sanction } = require('../../moderation/actions');
const { userOption, reasonOption, resolveTarget } = require('./_helpers');

module.exports = {
  data: new SlashCommandBuilder().setName('untimeout').setDescription('Lève la sourdine d\'un membre')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers).addUserOption(userOption).addStringOption(reasonOption),
  async execute(interaction, ctx) {
    await requireMod(interaction, ctx, PermissionFlagsBits.ModerateMembers);
    const { user, member } = await resolveTarget(interaction);
    if (!member) throw new UserError('Ce membre n\'est pas sur le serveur.');
    if (!member.isCommunicationDisabled?.()) throw new UserError('Ce membre n\'est pas en sourdine.');
    const r = await sanction(ctx, interaction.guild, { action: 'untimeout', member, user, moderator: interaction.user, reason: interaction.options.getString('reason') });
    await send(interaction, { embeds: [embeds.success('Sourdine levée', `<@${user.id}> peut de nouveau parler — dossier n°${r.case.id}.`)] });
  },
};
