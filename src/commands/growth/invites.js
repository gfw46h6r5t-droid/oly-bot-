'use strict';
const { SlashCommandBuilder } = require('discord.js');
const embeds = require('../../utils/embeds');
const { send, requireAdmin, ephemeral } = require('../../utils/discord');
const { UserError } = require('../../utils/errors');
const { num } = require('../../utils/format');

const MEDALS = ['🥇', '🥈', '🥉'];
const USER = (req) => (o) => o.setName('user').setDescription('Le membre').setRequired(req);

module.exports = {
  module: 'invites',
  data: new SlashCommandBuilder().setName('invites').setDescription('Invitations : compteur, classement, récompenses')
    .addSubcommand((s) => s.setName('info').setDescription('Invitations d\'un membre').addUserOption(USER(false)))
    .addSubcommand((s) => s.setName('top').setDescription('Classement des meilleurs inviteurs'))
    .addSubcommand((s) => s.setName('who').setDescription('Qui a invité ce membre ?').addUserOption(USER(true)))
    .addSubcommand((s) => s.setName('rewards').setDescription('Ce qu\'on gagne en invitant'))
    .addSubcommand((s) => s.setName('bumps').setDescription('Classement des bumps Disboard et prochain bump'))
    .addSubcommand((s) => s.setName('reward-add').setDescription('Rôle donné à partir d\'un nombre d\'invitations (admin)')
      .addIntegerOption((o) => o.setName('count').setDescription('Invitations nécessaires').setRequired(true).setMinValue(1).setMaxValue(100000))
      .addRoleOption((o) => o.setName('role').setDescription('Rôle').setRequired(true)))
    .addSubcommand((s) => s.setName('reward-remove').setDescription('Supprime un palier (admin)')
      .addIntegerOption((o) => o.setName('count').setDescription('Palier').setRequired(true).setMinValue(1)))
    .addSubcommand((s) => s.setName('bonus').setDescription('Ajoute ou retire des invitations à un membre (admin)').addUserOption(USER(true))
      .addIntegerOption((o) => o.setName('amount').setDescription('Nombre (négatif pour retirer)').setRequired(true).setMinValue(-100000).setMaxValue(100000)))
    .addSubcommand((s) => s.setName('reset').setDescription('Remet à zéro les invitations d\'un membre (admin)').addUserOption(USER(true))),

  async execute(interaction, ctx) {
    const g = interaction.guildId;
    const o = interaction.options;
    const sub = o.getSubcommand();
    const cfg = await ctx.settings.get(g);
    const sym = cfg.economy.currencySymbol;
    if (['reward-add', 'reward-remove', 'bonus', 'reset'].includes(sub)) await requireAdmin(interaction, ctx);

    if (sub === 'info') {
      const u = o.getUser('user') ?? interaction.user;
      const c = await ctx.growth.counts(g, u.id);
      const next = (await ctx.growth.listRewards(g)).find((r) => r.count > c.total);
      const e = embeds.info(`📣 Invitations de ${u.displayName ?? u.username}`, `**${num(c.total)}** invitation${c.total > 1 ? 's' : ''} valide${c.total > 1 ? 's' : ''}`)
        .addFields(
          { name: '✅ Restés', value: num(c.valid), inline: true }, { name: '📤 Partis', value: num(c.left), inline: true },
          { name: '⚠️ Comptes récents', value: num(c.fake), inline: true }, { name: '↩️ Retours', value: num(c.rejoins), inline: true },
          { name: '⏳ En validation', value: num(c.pending), inline: true }, { name: '🎁 Bonus', value: num(c.bonus), inline: true },
        );
      if (next) e.addFields({ name: 'Prochain palier', value: `<@&${next.role_id}> à ${next.count} invitations (encore ${next.count - c.total})` });
      e.setFooter({ text: 'Une invitation compte quand le nouveau membre reste sur le serveur. Les comptes trop récents ne comptent pas.' });
      return send(interaction, { embeds: [e] });
    }
    if (sub === 'top') {
      const rows = await ctx.growth.top(g, 15);
      return send(interaction, { embeds: [embeds.gold('📣 Meilleurs inviteurs', rows.length ? rows.map((r, i) => `${MEDALS[i] ?? `**${i + 1}.**`} <@${r.id}> — **${num(r.n)}** invitation${r.n > 1 ? 's' : ''}`).join('\n') : 'Personne n\'a encore invité de membre. Lance-toi avec `/invites rewards` !')] });
    }
    if (sub === 'who') {
      const u = o.getUser('user', true);
      const r = await ctx.growth.inviterOf(g, u.id);
      if (!r) return send(interaction, { embeds: [embeds.info('📣 Inviteur inconnu', `Le bot ne sait pas qui a invité <@${u.id}> (arrivé avant le suivi des invitations).`)] });
      const by = r.inviter_id ? `<@${r.inviter_id}>` : r.code === 'vanity' ? 'le lien personnalisé du serveur' : 'un lien inconnu';
      return send(interaction, { embeds: [embeds.info('📣 Inviteur', `<@${u.id}> a été invité par ${by}${r.code && r.code !== 'vanity' ? ` (code \`${r.code}\`)` : ''}, <t:${Math.floor(r.joined_at / 1000)}:R>.${r.fake ? '\n⚠️ Compte récent : invitation non comptée.' : ''}${r.rejoin ? '\n↩️ Retour sur le serveur : invitation non comptée.' : ''}`)] });
    }
    if (sub === 'rewards') {
      const tiers = await ctx.growth.listRewards(g);
      const iv = cfg.invites;
      return send(interaction, { embeds: [embeds.gold('🎁 Invite tes amis !', `Chaque ami qui rejoint avec **ton lien** et reste **${iv.holdHours} h** te rapporte **${num(iv.rewardCoins)} ${sym}**.`)
        .addFields({ name: 'Rôles à débloquer', value: tiers.length ? tiers.map((r) => `**${r.count}** invitation${r.count > 1 ? 's' : ''} → <@&${r.role_id}>`).join('\n') : 'Aucun palier pour le moment.' },
          { name: 'Comment faire ?', value: 'Clic droit sur le serveur (ou appui long) → **Inviter des amis** → copie **ton** lien et partage-le.\nSuis tes invitations avec `/invites info`.' })
        .setFooter({ text: `Comptes de moins de ${iv.minAccountAgeDays} jours, retours et départs ne comptent pas.` })] });
    }
    if (sub === 'bumps') {
      const [st, rows] = await Promise.all([ctx.growth.bumpState(g), ctx.growth.bumpTop(g, 10)]);
      const next = st?.next_at && st.next_at > ctx.now() ? `<t:${Math.ceil(st.next_at / 1000)}:R>` : '**maintenant** — tape `/bump` !';
      return send(interaction, { embeds: [embeds.info('⏫ Bumps Disboard', `Prochain bump : ${next}\nBumps au total : **${num(st?.total ?? 0)}** · récompense : **${num(cfg.bump.rewardCoins)} ${sym}**`)
        .addFields({ name: 'Meilleurs bumpeurs', value: rows.length ? rows.map((r, i) => `${MEDALS[i] ?? `**${i + 1}.**`} <@${r.id}> — ${num(r.n)}`).join('\n') : 'Aucun bump enregistré. Le bot Disboard doit être sur le serveur.' })] });
    }
    if (sub === 'reward-add') {
      const role = o.getRole('role', true);
      if (role.managed || role.id === g) throw new UserError('Ce rôle ne peut pas être attribué par un bot.');
      await ctx.growth.addReward(g, o.getInteger('count', true), role.id);
      return send(interaction, ephemeral({ embeds: [embeds.success('Palier ajouté', `<@&${role.id}> à **${o.getInteger('count')}** invitations.`)] }));
    }
    if (sub === 'reward-remove') {
      await ctx.growth.removeReward(g, o.getInteger('count', true));
      return send(interaction, ephemeral({ embeds: [embeds.success('Palier supprimé')] }));
    }
    if (sub === 'bonus') {
      const u = o.getUser('user', true);
      const c = await ctx.growth.addBonus(g, u.id, o.getInteger('amount', true));
      await ctx.audit.log(g, interaction.user.id, 'invites_bonus', { userId: u.id, amount: o.getInteger('amount') });
      return send(interaction, ephemeral({ embeds: [embeds.success('Invitations modifiées', `<@${u.id}> : **${c.total}** invitation(s).`)] }));
    }
    const u = o.getUser('user', true);
    await ctx.growth.resetUser(g, u.id);
    await ctx.audit.log(g, interaction.user.id, 'invites_reset', { userId: u.id });
    return send(interaction, ephemeral({ embeds: [embeds.success('Invitations remises à zéro', `<@${u.id}>`)] }));
  },
};
