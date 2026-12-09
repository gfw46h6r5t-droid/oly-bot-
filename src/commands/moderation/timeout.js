'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const embeds = require('../../utils/embeds');
const { send } = require('../../utils/discord');
const { UserError } = require('../../utils/errors');
const { duration } = require('../../utils/format');
const { parseDuration } = require('../../utils/duration');
const { requireMod, assertCanAct, sanction, MAX_TIMEOUT_MS } = require('../../moderation/actions');
const { userOption, reasonOption, resolveTarget } = require('./_helpers');

module.exports = {
  data: new SlashCommandBuilder().setName('timeout').setDescription('Réduit un membre au silence (sourdine temporaire)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers).addUserOption(userOption)
    .addStringOption((o) => o.setName('duration').setDescription('Durée (ex. 10m, 2h, 1j) — 28 jours maximum').setRequired(true))
    .addStringOption(reasonOption),
  async execute(interaction, ctx) {
    await requireMod(interaction, ctx, PermissionFlagsBits.ModerateMembers);
    const { user, member } = await resolveTarget(interaction);
    if (!member) throw new UserError('Ce membre n\'est pas sur le serveur.');
    assertCanAct({ guild: interaction.guild, actor: interaction.member, target: member });
    const durationMs = parseDuration(interaction.options.getString('duration', true), { min: 10_000, max: MAX_TIMEOUT_MS });
    const r = await sanction(ctx, interaction.guild, { action: 'timeout', member, user, moderator: interaction.user, reason: interaction.options.getString('reason'), durationMs });
    await send(interaction, { embeds: [embeds.success('Membre réduit au silence', `<@${user.id}> pour **${duration(durationMs)}** — dossier n°${r.case.id}.`)] });
  },
};
