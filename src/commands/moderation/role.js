'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const embeds = require('../../utils/embeds');
const { send } = require('../../utils/discord');
const { UserError } = require('../../utils/errors');
const { requireMod, assertCanAct } = require('../../moderation/actions');
const { userOption, resolveTarget, discord, logAction } = require('./_helpers');

module.exports = {
  data: new SlashCommandBuilder().setName('role').setDescription('Ajoute ou retire un rôle à un membre')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
    .addStringOption((o) => o.setName('action').setDescription('Action').setRequired(true).addChoices({ name: 'Ajouter', value: 'add' }, { name: 'Retirer', value: 'remove' }))
    .addUserOption(userOption)
    .addRoleOption((o) => o.setName('role').setDescription('Le rôle').setRequired(true)),
  async execute(interaction, ctx) {
    await requireMod(interaction, ctx, PermissionFlagsBits.ManageRoles);
    const { user, member } = await resolveTarget(interaction);
    if (!member) throw new UserError('Ce membre n\'est pas sur le serveur.');
    const role = interaction.options.getRole('role', true);
    const action = interaction.options.getString('action', true);
    const guild = interaction.guild;
    if (role.id === guild.id) throw new UserError('Le rôle @everyone ne peut pas être modifié.');
    if (role.managed) throw new UserError('Ce rôle est géré par une intégration : impossible de l\'attribuer à la main.');
    const actorTop = interaction.member?.roles?.highest?.position ?? 0;
    if (interaction.user.id !== guild.ownerId && actorTop <= role.position) throw new UserError('Ce rôle est supérieur ou égal à ton rôle le plus haut.');
    if ((guild.members?.me?.roles?.highest?.position ?? Infinity) <= role.position) throw new UserError('Ce rôle est supérieur ou égal au mien : monte mon rôle dans la liste des rôles.');
    if (user.id !== interaction.user.id) assertCanAct({ guild, actor: interaction.member, target: member });
    await discord(() => (action === 'add' ? member.roles.add(role.id, `Par ${interaction.user.username}`) : member.roles.remove(role.id, `Par ${interaction.user.username}`)));
    await logAction(interaction, ctx, '🎭 Rôle modifié', `${action === 'add' ? 'Ajout' : 'Retrait'} de <@&${role.id}> pour <@${user.id}>`);
    await send(interaction, { embeds: [embeds.success('Rôle modifié', `${action === 'add' ? 'Ajout' : 'Retrait'} de <@&${role.id}> pour <@${user.id}>.`)] });
  },
};
