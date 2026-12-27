'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const embeds = require('../../utils/embeds');
const { send, requireAdmin } = require('../../utils/discord');
const { confirm } = require('../../utils/confirm');
const { THEMES } = require('../../setup/templates');
const S = require('../../setup/setup');

module.exports = {
  data: new SlashCommandBuilder().setName('setup').setDescription('Crée tous les salons et rôles du serveur, selon un thème')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addStringOption((o) => o.setName('theme').setDescription('Thème du serveur').setRequired(true)
      .addChoices(...Object.entries(THEMES).map(([value, t]) => ({ name: t.label, value })))),

  async execute(interaction, ctx) {
    await requireAdmin(interaction, ctx);
    const { guild } = interaction;
    const theme = interaction.options.getString('theme', true);
    S.assertPermissions(guild);
    const ok = await confirm(interaction, S.previewEmbed(await S.plan(ctx, guild, theme)), { label: 'Tout créer', time: 120_000 });
    if (!ok) return undefined;
    const out = await S.apply(ctx, guild, theme, {
      actorId: interaction.user.id,
      onProgress: (n, total, name) => send(interaction, { embeds: [embeds.info('🏗️ Installation en cours…', `${n + 1}/${total} · ${name}`)], components: [] }).catch(() => {}),
    });
    await ctx.audit.log(guild.id, interaction.user.id, 'setup', { theme, created: out.created, roles: out.roles, errors: out.errors.length });
    return send(interaction, { embeds: [S.reportEmbed(out)], components: [] });
  },
};
