'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const embeds = require('../../utils/embeds');
const { send, requireAdmin } = require('../../utils/discord');
const { THEMES } = require('../../setup/templates');
const { pick } = require('../../setup/picker');
const S = require('../../setup/setup');

module.exports = {
  lock: false, // l'écran de choix peut rester ouvert plusieurs minutes ; un verrou par serveur protège la création
  data: new SlashCommandBuilder().setName('setup').setDescription('Crée les salons et rôles du serveur : thèmes au choix, salons à garder ou enlever')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addStringOption((o) => o.setName('theme').setDescription('Thème de départ (tu peux en ajouter d\'autres ensuite)').setRequired(false)
      .addChoices(...Object.entries(THEMES).map(([value, t]) => ({ name: t.label, value })))),

  async execute(interaction, ctx) {
    await requireAdmin(interaction, ctx);
    const { guild } = interaction;
    S.assertPermissions(guild);
    const theme = interaction.options.getString('theme');
    const choice = await pick(interaction, ctx, theme ? [theme] : []);
    if (!choice) return undefined;
    const out = await S.apply(ctx, guild, choice, {
      actorId: interaction.user.id,
      onProgress: (n, total, name) => interaction.editReply({ embeds: [embeds.info('🏗️ Installation en cours…', `${n + 1}/${total} · ${name}`)], components: [] }).catch(() => {}),
    });
    await ctx.audit.log(guild.id, interaction.user.id, 'setup', { themes: choice.themes, removed: [...choice.off], created: out.created, roles: out.roles, errors: out.errors.length });
    return send(interaction, { embeds: [S.reportEmbed(out)], components: [] });
  },
};
