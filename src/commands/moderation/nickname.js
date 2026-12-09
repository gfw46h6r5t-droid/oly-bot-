'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const embeds = require('../../utils/embeds');
const { send } = require('../../utils/discord');
const { UserError } = require('../../utils/errors');
const { requireMod, assertCanAct } = require('../../moderation/actions');
const { userOption, resolveTarget, discord, logAction } = require('./_helpers');

module.exports = {
  data: new SlashCommandBuilder().setName('nickname').setDescription('Change (ou réinitialise) le pseudo d\'un membre')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageNicknames).addUserOption(userOption)
    .addStringOption((o) => o.setName('nickname').setDescription('Nouveau pseudo (vide = réinitialiser)').setRequired(false).setMaxLength(32)),
  async execute(interaction, ctx) {
    await requireMod(interaction, ctx, PermissionFlagsBits.ManageNicknames);
    const { user, member } = await resolveTarget(interaction);
    if (!member) throw new UserError('Ce membre n\'est pas sur le serveur.');
    if (user.id !== interaction.user.id) assertCanAct({ guild: interaction.guild, actor: interaction.member, target: member });
    const nick = interaction.options.getString('nickname')?.trim() || null;
    await discord(() => member.setNickname(nick, `Par ${interaction.user.username}`));
    await logAction(interaction, ctx, '✏️ Pseudo modifié', `<@${user.id}> → ${nick ? `**${nick}**` : '_réinitialisé_'}`);
    await send(interaction, { embeds: [embeds.success('Pseudo modifié', nick ? `<@${user.id}> s'appelle maintenant **${nick}**.` : `Le pseudo de <@${user.id}> a été réinitialisé.`)] });
  },
};
