'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const embeds = require('../../utils/embeds');
const { num } = require('../../utils/format');
const { send, requireAdmin, ephemeral } = require('../../utils/discord');
const { confirm } = require('../../utils/confirm');
const { UserError } = require('../../utils/errors');
const { syncRoles } = require('../../levels/handler');
const { curve } = require('../../levels/levels');

const USER = (o) => o.setName('user').setDescription('Le membre').setRequired(true);
const LEVEL = (o, req = true) => o.setName('level').setDescription('Niveau').setRequired(req).setMinValue(0).setMaxValue(curve.MAX_LEVEL);
const MULT = (o) => o.setName('multiplier').setDescription('Multiplicateur (ex. 1.5 ; 0.5 pour réduire)').setRequired(true).setMinValue(0.1).setMaxValue(10);

module.exports = {
  module: 'admin',
  data: new SlashCommandBuilder().setName('admin-levels').setDescription('Administration des niveaux')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((s) => s.setName('reward-add').setDescription('Rôle attribué à un niveau')
      .addIntegerOption((o) => LEVEL(o).setMinValue(1)).addRoleOption((o) => o.setName('role').setDescription('Rôle').setRequired(true)))
    .addSubcommand((s) => s.setName('reward-remove').setDescription('Retire la récompense d\'un niveau').addIntegerOption((o) => LEVEL(o).setMinValue(1)))
    .addSubcommand((s) => s.setName('boost-role').setDescription('Bonus d\'XP pour un rôle (ex. boosters)')
      .addRoleOption((o) => o.setName('role').setDescription('Rôle').setRequired(true)).addNumberOption(MULT))
    .addSubcommand((s) => s.setName('boost-channel').setDescription('Bonus (ou malus) d\'XP dans un salon ou une catégorie')
      .addChannelOption((o) => o.setName('channel').setDescription('Salon ou catégorie').setRequired(true)).addNumberOption(MULT))
    .addSubcommand((s) => s.setName('boost-remove').setDescription('Supprime un bonus')
      .addRoleOption((o) => o.setName('role').setDescription('Rôle').setRequired(false))
      .addChannelOption((o) => o.setName('channel').setDescription('Salon').setRequired(false)))
    .addSubcommand((s) => s.setName('xp').setDescription('Ajoute ou retire de l\'XP à un membre').addUserOption(USER)
      .addIntegerOption((o) => o.setName('amount').setDescription('Quantité (négatif pour retirer)').setRequired(true).setMinValue(-10_000_000).setMaxValue(10_000_000)))
    .addSubcommand((s) => s.setName('set-level').setDescription('Fixe le niveau d\'un membre').addUserOption(USER).addIntegerOption((o) => LEVEL(o)))
    .addSubcommand((s) => s.setName('reset').setDescription('Remet à zéro l\'XP d\'un membre').addUserOption(USER))
    .addSubcommand((s) => s.setName('sync').setDescription('Réapplique les rôles de récompense d\'un membre').addUserOption(USER))
    .addSubcommand((s) => s.setName('settings').setDescription('Réglages principaux du gain d\'XP')
      .addBooleanOption((o) => o.setName('enabled').setDescription('Gain d\'XP activé').setRequired(false))
      .addStringOption((o) => o.setName('announce').setDescription('Annonce des passages de niveau').setRequired(false)
        .addChoices({ name: 'Dans le salon du message', value: 'current' }, { name: 'Dans un salon dédié', value: 'channel' }, { name: 'En message privé', value: 'dm' }, { name: 'Aucune', value: 'off' }))
      .addChannelOption((o) => o.setName('channel').setDescription('Salon des annonces').setRequired(false))
      .addStringOption((o) => o.setName('message').setDescription('Message ({user} {username} {level} {xp} {server})').setRequired(false).setMaxLength(500))
      .addNumberOption((o) => o.setName('multiplier').setDescription('Multiplicateur global (2 = double XP)').setRequired(false).setMinValue(0.1).setMaxValue(10))
      .addIntegerOption((o) => o.setName('coins').setDescription('Argent par niveau (× niveau atteint, 0 = aucun)').setRequired(false).setMinValue(0).setMaxValue(1e9))),

  async execute(interaction, ctx) {
    await requireAdmin(interaction, ctx);
    const g = interaction.guildId;
    const o = interaction.options;
    const sub = o.getSubcommand();
    const actor = interaction.user.id;
    const reply = (e) => send(interaction, ephemeral({ embeds: [e] }));
    const levelLine = (r) => `niveau **${r.level}** (${num(r.xp)} XP)`;
    const fetchMember = (id) => interaction.guild?.members?.fetch(id).catch(() => null);
    const afterChange = async (userId, r) => {
      const m = await fetchMember(userId);
      if (m) await syncRoles(ctx, interaction.guild, m, r.level);
    };

    if (sub === 'reward-add') {
      const role = o.getRole('role', true);
      if (role.managed || role.id === g) throw new UserError('Ce rôle ne peut pas être attribué par un bot.');
      await ctx.levels.addReward(g, o.getInteger('level', true), role.id);
      return reply(embeds.success('Récompense ajoutée', `<@&${role.id}> au niveau **${o.getInteger('level')}**.\nLes membres l'obtiendront à leur prochain passage de niveau (ou avec \`/admin-levels sync\`).`));
    }
    if (sub === 'reward-remove') {
      await ctx.levels.removeReward(g, o.getInteger('level', true));
      return reply(embeds.success('Récompense supprimée', `Niveau ${o.getInteger('level')}.`));
    }
    if (sub === 'boost-role') {
      const role = o.getRole('role', true);
      await ctx.levels.setBoost(g, 'role', role.id, o.getNumber('multiplier', true));
      return reply(embeds.success('Bonus d\'XP', `<@&${role.id}> : ×${o.getNumber('multiplier')}`));
    }
    if (sub === 'boost-channel') {
      const ch = o.getChannel('channel', true);
      await ctx.levels.setBoost(g, 'channel', ch.id, o.getNumber('multiplier', true));
      return reply(embeds.success('Bonus d\'XP', `<#${ch.id}> : ×${o.getNumber('multiplier')}`));
    }
    if (sub === 'boost-remove') {
      const role = o.getRole('role');
      const ch = o.getChannel('channel');
      if (!role && !ch) throw new UserError('Indique un rôle ou un salon.');
      if (role) await ctx.levels.removeBoost(g, 'role', role.id);
      if (ch) await ctx.levels.removeBoost(g, 'channel', ch.id);
      return reply(embeds.success('Bonus supprimé'));
    }
    if (sub === 'xp') {
      const u = o.getUser('user', true);
      if (u.bot) throw new UserError('Les bots n\'ont pas d\'XP.');
      const r = await ctx.levels.addXp(g, u.id, o.getInteger('amount', true));
      await afterChange(u.id, r);
      await ctx.audit.log(g, actor, 'levels_xp', { userId: u.id, amount: o.getInteger('amount') });
      return reply(embeds.success('XP modifiée', `<@${u.id}> : ${levelLine(r)}`));
    }
    if (sub === 'set-level') {
      const u = o.getUser('user', true);
      if (u.bot) throw new UserError('Les bots n\'ont pas d\'XP.');
      const r = await ctx.levels.setLevel(g, u.id, o.getInteger('level', true));
      await afterChange(u.id, r);
      return reply(embeds.success('Niveau fixé', `<@${u.id}> : ${levelLine(r)}`));
    }
    if (sub === 'reset') {
      const u = o.getUser('user', true);
      if (!(await confirm(interaction, embeds.warn('Remettre l\'XP à zéro ?', `<@${u.id}> perdra tout son XP et ses rôles de niveau.`), { label: 'Remettre à zéro', danger: true }))) return undefined;
      await ctx.levels.reset(g, u.id);
      await afterChange(u.id, { level: 0 });
      return send(interaction, { embeds: [embeds.success('XP remise à zéro', `<@${u.id}>`)], components: [] });
    }
    if (sub === 'sync') {
      const u = o.getUser('user', true);
      const m = await fetchMember(u.id);
      if (!m) throw new UserError('Ce membre n\'est plus sur le serveur.');
      const p = await ctx.levels.get(g, u.id);
      const r = await syncRoles(ctx, interaction.guild, m, p.level);
      return reply(embeds.success('Rôles synchronisés', `Niveau ${p.level} · ajoutés : ${r.added.map((id) => `<@&${id}>`).join(' ') || 'aucun'} · retirés : ${r.removed.map((id) => `<@&${id}>`).join(' ') || 'aucun'}`));
    }
    // settings
    const set = (k, v) => ctx.settings.set(g, k, v, actor);
    const changes = [];
    if (o.getBoolean('enabled') != null) { await set('levels.enabled', o.getBoolean('enabled') ? 'oui' : 'non'); changes.push('activation'); }
    if (o.getString('announce')) { await set('levels.announce', o.getString('announce')); changes.push('annonce'); }
    if (o.getChannel('channel')) { await set('levels.announceChannelId', o.getChannel('channel').id); changes.push('salon'); }
    if (o.getString('message')) { await set('levels.announceMessage', o.getString('message')); changes.push('message'); }
    if (o.getNumber('multiplier') != null) { await set('levels.xpMultiplier', String(o.getNumber('multiplier'))); changes.push('multiplicateur'); }
    if (o.getInteger('coins') != null) { await set('levels.coinsPerLevel', String(o.getInteger('coins'))); changes.push('argent'); }
    const lv = (await ctx.settings.get(g)).levels;
    const ANN = { current: 'dans le salon du message', channel: lv.announceChannelId ? `dans <#${lv.announceChannelId}>` : 'salon dédié ⚠️ non défini', dm: 'en message privé', off: 'aucune' };
    return reply((changes.length ? embeds.success('Niveaux : réglages mis à jour') : embeds.info('⭐ Réglages des niveaux'))
      .setDescription(`Gain d'XP : ${lv.enabled ? '✅' : '❌'}\n${lv.xpMin}–${lv.xpMax} XP par message · délai ${lv.cooldownSec} s · ${lv.minLength} caractères minimum\nMultiplicateur global : ×${lv.xpMultiplier}\nAnnonce : ${ANN[lv.announce]}\n> ${lv.announceMessage}\nArgent par niveau : ${lv.coinsPerLevel ? `${num(lv.coinsPerLevel)} × niveau` : 'aucun'}\nRôles ${lv.stackRoles ? 'cumulés' : 'remplacés (seul le plus haut est gardé)'}\n\nAutres réglages (salons/rôles sans XP…) : \`/admin config-view section:Niveaux\``));
  },
};
