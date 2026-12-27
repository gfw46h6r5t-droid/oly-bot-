'use strict';
const { SlashCommandBuilder, PermissionFlagsBits, ChannelType } = require('discord.js');
const embeds = require('../../utils/embeds');
const log = require('../../utils/logger');
const { send, requireAdmin, ephemeral } = require('../../utils/discord');
const { UserError } = require('../../utils/errors');
const { confirm } = require('../../utils/confirm');
const { assertPermissions } = require('../../setup/setup');
const gate = require('../../access/gate');

const ROLE_OPTIONS = ['role1', 'role2', 'role3', 'role4', 'role5'];
const names = (roles) => roles.map((r) => `<@&${r.id}>`).join(', ');

function setupCommand(s) {
  s.setName('setup').setDescription('Cache les salons aux nouveaux : règlement à accepter, puis rôles à choisir')
    .addChannelOption((o) => o.setName('rules').setDescription('Salon du règlement (sinon je le trouve ou je le crée)').setRequired(false).addChannelTypes(ChannelType.GuildText))
    .addChannelOption((o) => o.setName('roles').setDescription('Salon du choix des rôles (sinon je le trouve ou je le crée)').setRequired(false).addChannelTypes(ChannelType.GuildText));
  ROLE_OPTIONS.forEach((name, n) => s.addRoleOption((o) => o.setName(name).setDescription(`Rôle à proposer n° ${n + 1}`).setRequired(false)));
  return s;
}

module.exports = {
  data: new SlashCommandBuilder().setName('access').setDescription('Accès des nouveaux membres : règlement et choix des rôles')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand(setupCommand)
    .addSubcommand((s) => s.setName('role-add').setDescription('Ajoute un rôle au choix')
      .addRoleOption((o) => o.setName('role').setDescription('Rôle à proposer').setRequired(true)))
    .addSubcommand((s) => s.setName('role-remove').setDescription('Retire un rôle du choix (le rôle n\'est pas supprimé)')
      .addRoleOption((o) => o.setName('role').setDescription('Rôle à ne plus proposer').setRequired(true)))
    .addSubcommand((s) => s.setName('status').setDescription('Configuration actuelle'))
    .addSubcommand((s) => s.setName('off').setDescription('Rouvre tous les salons à tout le monde')),

  async execute(interaction, ctx) {
    await requireAdmin(interaction, ctx);
    const { guild, options: o } = interaction;
    const sub = o.getSubcommand();
    const audit = (details = {}) => ctx.audit.log(guild.id, interaction.user.id, `access_${sub}`, details);
    const state = await ctx.access.get(guild.id);

    if (sub === 'status') {
      const at = (id) => (guild.channels.cache.has(id) ? `<#${id}>` : '⚠️ à créer avec `/access setup`');
      const roles = await gate.available(ctx, guild);
      return send(interaction, ephemeral({ embeds: [embeds.info('🚪 Accès des nouveaux', [
        gate.isGated(guild) ? '✅ Actif : les nouveaux ne voient que le règlement et les rôles.' : '❌ Inactif : tout le monde voit les salons.',
        `Règlement : ${at(state.rules_channel_id)}`,
        `Choix des rôles : ${at(state.roles_channel_id)}`,
        `Rôles au choix : ${names(roles) || 'aucun'}`,
        `Rôle qui ouvre les salons : ${guild.roles.cache.has(state.member_role_id) ? `<@&${state.member_role_id}>` : '⚠️ à créer avec `/access setup`'}`,
      ].join('\n'))] }));
    }

    if (sub === 'role-add' || sub === 'role-remove') {
      const role = o.getRole('role', true);
      const adding = sub === 'role-add';
      if (adding) gate.assertChoice(guild, role, await ctx.settings.get(guild.id), state.member_role_id);
      const changed = await (adding ? ctx.access.addChoice : ctx.access.removeChoice)(guild.id, role.id);
      if (!changed) throw new UserError(adding ? 'Ce rôle est déjà proposé.' : 'Ce rôle n\'est pas dans la liste.');
      const shown = await gate.refreshMenu(ctx, guild);
      await audit({ roleId: role.id });
      return send(interaction, ephemeral({ embeds: [embeds.success(adding ? 'Rôle ajouté au choix' : 'Rôle retiré du choix',
        `<@&${role.id}>${shown ? ` · menu à jour dans <#${state.roles_channel_id}>` : '\nLance `/access setup` pour publier le menu.'}`)] }));
    }

    assertPermissions(guild);
    if (sub === 'off') {
      if (!gate.isGated(guild)) throw new UserError('Les salons sont déjà ouverts à tout le monde.');
      const ok = await confirm(interaction, embeds.warn('Rouvrir tous les salons ?', 'Les nouveaux verront tout sans accepter le règlement. Les salons privés du staff restent privés. Je ne supprime aucun salon ni rôle.'), { label: 'Rouvrir' });
      if (!ok) return undefined;
      await gate.open(guild);
      await audit();
      return send(interaction, { embeds: [embeds.success('Salons rouverts', 'Pour réactiver : `/access setup`.')], components: [] });
    }

    if (interaction.client?.limited) throw new UserError('Active « Server Members Intent » (portail développeur Discord → Bot), puis redémarre-moi : sans lui, je ne peux pas laisser l\'accès aux membres déjà là.');
    const roles = [...new Map(ROLE_OPTIONS.map((n) => o.getRole(n)).filter(Boolean).map((r) => [r.id, r])).values()];
    const cfg = await ctx.settings.get(guild.id);
    for (const r of roles) gate.assertChoice(guild, r, cfg, state.member_role_id);
    const current = await gate.available(ctx, guild);
    const offered = [...new Map([...current, ...roles].map((r) => [r.id, r])).values()];
    const ok = await confirm(interaction, embeds.warn('Cacher les salons aux nouveaux ?', [
      'À l\'arrivée, un membre ne verra que deux salons :',
      '• le **règlement**, avec un bouton pour l\'accepter ;',
      `• les **rôles**, pour en choisir un ou plusieurs (un clic pour prendre, un clic pour enlever) : ${names(offered) || `${gate.DEFAULT_CHOICES.map(([n]) => n).join(', ')} (je les crée)`}.`,
      '',
      'Dès que c\'est fait, tous les salons s\'ouvrent.',
      '',
      `Les membres déjà là gardent leur accès : je leur donne le rôle **${gate.MEMBER_ROLE.name}** avant de cacher quoi que ce soit. Sur un grand serveur, ça peut prendre plusieurs minutes.`,
      'Les salons privés du staff restent privés. Pour revenir en arrière : `/access off`.',
    ].join('\n')), { label: 'Activer', time: 120_000 });
    if (!ok) return undefined;

    const progress = (text) => send(interaction, { embeds: [embeds.info('🚪 Mise en place…', text)], components: [] }).catch(() => {});
    await progress('Je prépare les rôles et les salons.');
    const out = await gate.setup(ctx, guild, {
      rulesChannel: o.getChannel('rules'), rolesChannel: o.getChannel('roles'), roles,
      onProgress: (n, total) => progress(`Accès des membres actuels : ${n}/${total}`),
    });
    await audit({ rules: out.rules.id, roles: out.picker.id, choices: out.choices.map((r) => r.id), kept: out.kept, errors: out.errors.length });
    const lines = [
      `Les nouveaux ne voient plus que <#${out.rules.id}> et <#${out.picker.id}>.`,
      `Rôles au choix : ${names(out.choices)}`,
      `Membres actuels qui gardent l'accès : **${out.kept}** rôle(s) <@&${out.memberRole.id}> donné(s).`,
      ...(out.errors.length ? ['', '**À corriger :**', ...out.errors.slice(0, 10).map((x) => `• ${x}`)] : []),
      '',
      'Changer la liste : `/access role-add` et `/access role-remove`.',
    ];
    const report = { embeds: [out.errors.length ? embeds.warn('Accès activé, avec des réserves', lines.join('\n')) : embeds.success('Accès activé', lines.join('\n'))], components: [] };
    try { return await send(interaction, report); } catch (err) {
      // Une réponse à une commande expire après 15 minutes : le compte rendu part alors dans les logs.
      log.warn(`Accès : compte rendu non affiché (${err.message})`);
      return guild.channels.cache.get(cfg.channels.logChannelId)?.send(report).catch(() => {});
    }
  },
};
