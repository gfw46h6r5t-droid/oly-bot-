'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const embeds = require('../../utils/embeds');
const { send } = require('../../utils/discord');
const { UserError } = require('../../utils/errors');
const { requireMod, modLog } = require('../../moderation/actions');

module.exports = {
  data: new SlashCommandBuilder().setName('unwarn').setDescription('Retire un avertissement')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption((o) => o.setName('user').setDescription('Retire son dernier avertissement actif').setRequired(false))
    .addIntegerOption((o) => o.setName('case').setDescription('Ou le numéro du dossier à retirer').setRequired(false).setMinValue(1)),
  async execute(interaction, ctx) {
    await requireMod(interaction, ctx, PermissionFlagsBits.ModerateMembers);
    const user = interaction.options.getUser('user');
    const caseId = interaction.options.getInteger('case');
    if (!user && !caseId) throw new UserError('Indique un membre ou un numéro de dossier.');
    const r = await ctx.moderation.unwarn(interaction.guildId, interaction.user.id, { caseId, userId: user?.id });
    await modLog(ctx, interaction.guild, embeds.info('✅ Avertissement retiré', `Dossier n°${r.case.id} · <@${r.case.user_id}>\nPar <@${interaction.user.id}>`));
    await send(interaction, { embeds: [embeds.success('Avertissement retiré', `Dossier n°${r.case.id} · <@${r.case.user_id}> a maintenant **${r.remaining}** avertissement(s) actif(s).`)] });
  },
};
