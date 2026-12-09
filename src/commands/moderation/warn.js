'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const embeds = require('../../utils/embeds');
const { send } = require('../../utils/discord');
const { requireMod, assertCanAct, warnUser } = require('../../moderation/actions');
const { userOption, resolveTarget } = require('./_helpers');

module.exports = {
  data: new SlashCommandBuilder().setName('warn').setDescription('Avertit un membre')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers).addUserOption(userOption)
    .addStringOption((o) => o.setName('reason').setDescription('Raison').setRequired(true).setMaxLength(300)),
  async execute(interaction, ctx) {
    await requireMod(interaction, ctx, PermissionFlagsBits.ModerateMembers);
    const { user, member } = await resolveTarget(interaction);
    assertCanAct({ guild: interaction.guild, actor: interaction.member, target: member, userId: user.id });
    const w = await warnUser(ctx, interaction.guild, { member, user, moderator: interaction.user, reason: interaction.options.getString('reason', true) });
    const extra = w.escalated ? `\n⚡ Sanction automatique appliquée : **${w.escalated.case.action}** (${w.count} avertissements).` : w.escalationError ? `\n⚠️ Sanction automatique impossible : ${w.escalationError}` : '';
    await send(interaction, { embeds: [embeds.success('Avertissement enregistré', `<@${user.id}> — dossier n°${w.case.id} · **${w.count}** avertissement(s) actif(s).${w.notified ? '' : '\n_(message privé non délivré)_'}${extra}`)] });
  },
};
