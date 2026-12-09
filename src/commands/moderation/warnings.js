'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const embeds = require('../../utils/embeds');
const { paginate } = require('../../utils/paginate');
const { ts, duration } = require('../../utils/format');
const { requireMod, LABELS } = require('../../moderation/actions');
const { userOption } = require('./_helpers');

module.exports = {
  data: new SlashCommandBuilder().setName('warnings').setDescription('Dossier de sanctions d\'un membre')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers).addUserOption(userOption)
    .addBooleanOption((o) => o.setName('all').setDescription('Afficher aussi bans, expulsions, sourdines…').setRequired(false)),
  async execute(interaction, ctx) {
    await requireMod(interaction, ctx, PermissionFlagsBits.ModerateMembers);
    const user = interaction.options.getUser('user', true);
    const all = interaction.options.getBoolean('all') ?? false;
    const g = interaction.guildId;
    return paginate(interaction, async (page) => {
      const r = await ctx.moderation.cases(g, user.id, { warnsOnly: !all, page });
      const lines = r.rows.map((c) => `**#${c.id}** ${LABELS[c.action][0]} ${LABELS[c.action][1]}${c.action === 'warn' && !c.active ? ' _(retiré)_' : ''} · ${ts(c.created_at, 'd')}${c.duration_ms ? ` · ${duration(c.duration_ms)}` : ''}\n> ${c.reason || '—'} · ${c.auto ? '🤖' : c.moderator_id ? `<@${c.moderator_id}>` : '—'}`);
      return { pages: r.pages, embed: embeds.info(`Dossier de ${user.displayName ?? user.username}`, `${r.active} avertissement(s) actif(s)\n\n${lines.join('\n') || 'Aucun dossier.'}`).setFooter({ text: `Page ${page + 1}/${r.pages}` }) };
    }, { ephemeral: true });
  },
};
