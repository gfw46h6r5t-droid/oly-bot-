'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const embeds = require('../../utils/embeds');
const { send } = require('../../utils/discord');
const { UserError } = require('../../utils/errors');
const { requireMod, assertCanAct, sanction } = require('../../moderation/actions');
const { userOption, reasonOption, resolveTarget } = require('./_helpers');

module.exports = {
  data: new SlashCommandBuilder().setName('kick').setDescription('Expulse un membre')
    .setDefaultMemberPermissions(PermissionFlagsBits.KickMembers).addUserOption(userOption).addStringOption(reasonOption),
  async execute(interaction, ctx) {
    await requireMod(interaction, ctx, PermissionFlagsBits.KickMembers);
    const { user, member } = await resolveTarget(interaction);
    if (!member) throw new UserError('Ce membre n\'est pas sur le serveur.');
    assertCanAct({ guild: interaction.guild, actor: interaction.member, target: member });
    const r = await sanction(ctx, interaction.guild, { action: 'kick', member, user, moderator: interaction.user, reason: interaction.options.getString('reason') });
    await send(interaction, { embeds: [embeds.success('Membre expulsé', `<@${user.id}> — dossier n°${r.case.id}.`)] });
  },
};
