'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const embeds = require('../../utils/embeds');
const { send } = require('../../utils/discord');
const { confirm } = require('../../utils/confirm');
const { duration } = require('../../utils/format');
const { parseDuration } = require('../../utils/duration');
const { requireMod, assertCanAct, sanction } = require('../../moderation/actions');
const { userOption, reasonOption, resolveTarget } = require('./_helpers');

module.exports = {
  data: new SlashCommandBuilder().setName('ban').setDescription('Bannit un membre (définitivement ou temporairement)')
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
    .addUserOption(userOption).addStringOption(reasonOption)
    .addStringOption((o) => o.setName('duration').setDescription('Durée (ex. 7j) — vide = définitif').setRequired(false))
    .addIntegerOption((o) => o.setName('delete_days').setDescription('Supprimer ses messages des N derniers jours (0-7)').setRequired(false).setMinValue(0).setMaxValue(7)),
  async execute(interaction, ctx) {
    await requireMod(interaction, ctx, PermissionFlagsBits.BanMembers);
    const { user, member } = await resolveTarget(interaction);
    assertCanAct({ guild: interaction.guild, actor: interaction.member, target: member, userId: user.id });
    const reason = interaction.options.getString('reason');
    const d = interaction.options.getString('duration');
    const durationMs = d ? parseDuration(d, { min: 60_000 }) : null;
    if (!(await confirm(interaction, embeds.warn('Confirmer le bannissement', `<@${user.id}> sera banni ${durationMs ? `pour **${duration(durationMs)}**` : '**définitivement**'}.\nRaison : ${reason || 'aucune'}`), { label: 'Bannir', danger: true }))) return;
    const r = await sanction(ctx, interaction.guild, { action: 'ban', member, user, moderator: interaction.user, reason, durationMs, deleteDays: interaction.options.getInteger('delete_days') ?? 0 });
    await send(interaction, { embeds: [embeds.success('Membre banni', `<@${user.id}> — dossier n°${r.case.id}${durationMs ? ` · ${duration(durationMs)}` : ''}.`)] });
  },
};
