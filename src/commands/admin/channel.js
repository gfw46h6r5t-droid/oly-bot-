'use strict';
const { SlashCommandBuilder, PermissionFlagsBits, ChannelType } = require('discord.js');
const embeds = require('../../utils/embeds');
const { send, requireAdmin } = require('../../utils/discord');
const { UserError, PermissionError } = require('../../utils/errors');
const { confirm } = require('../../utils/confirm');
const { mapDiscordError } = require('../../moderation/actions');

const TEAM = ['ViewChannel', 'SendMessages', 'ReadMessageHistory'];
const show = (c) => (c.type === ChannelType.GuildCategory ? `**${c.name}**` : `<#${c.id}>`);

/** Droit « Gérer les salons », dans le salon visé s'il y en a un (sinon sur le serveur). */
async function requireManage(interaction, ctx, target = null) {
  const perms = target ? interaction.member?.permissionsIn?.(target) ?? interaction.memberPermissions : interaction.memberPermissions;
  if (perms?.has(PermissionFlagsBits.ManageChannels)) return;
  try { await requireAdmin(interaction, ctx); } catch { throw new PermissionError('Il te faut la permission « Gérer les salons ».'); }
}
async function discord(fn) {
  try { return await fn(); } catch (err) {
    const c = err?.code ?? err?.rawError?.code;
    if (c === 50013 || c === 50001) throw new UserError('Il me manque la permission « Gérer les salons » (et « Gérer les rôles » pour un salon privé).');
    if (c === 30013) throw new UserError('Le serveur a atteint le maximum de salons.');
    throw mapDiscordError(err);
  }
}
function cleanName(raw) {
  const name = String(raw).replace(/^#+/, '').trim().slice(0, 100);
  if (!name) throw new UserError('Donne un nom au salon.');
  return name;
}

module.exports = {
  data: new SlashCommandBuilder().setName('channel').setDescription('Créer, renommer ou supprimer un salon')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addSubcommand((s) => s.setName('create').setDescription('Crée un salon textuel ou vocal')
      .addStringOption((o) => o.setName('name').setDescription('Nom du salon').setRequired(true).setMaxLength(100))
      .addStringOption((o) => o.setName('type').setDescription('Textuel par défaut').setRequired(false).addChoices({ name: 'Textuel', value: 'text' }, { name: 'Vocal', value: 'voice' }))
      .addChannelOption((o) => o.setName('category').setDescription('Catégorie où le ranger').setRequired(false).addChannelTypes(ChannelType.GuildCategory))
      .addBooleanOption((o) => o.setName('private').setDescription('Visible seulement par toi et le staff').setRequired(false))
      .addStringOption((o) => o.setName('topic').setDescription('Sujet affiché en haut du salon').setRequired(false).setMaxLength(1000)))
    .addSubcommand((s) => s.setName('category').setDescription('Crée une catégorie de salons')
      .addStringOption((o) => o.setName('name').setDescription('Nom de la catégorie').setRequired(true).setMaxLength(100)))
    .addSubcommand((s) => s.setName('rename').setDescription('Renomme un salon ou une catégorie')
      .addChannelOption((o) => o.setName('channel').setDescription('Salon à renommer').setRequired(true))
      .addStringOption((o) => o.setName('name').setDescription('Nouveau nom').setRequired(true).setMaxLength(100)))
    .addSubcommand((s) => s.setName('delete').setDescription('Supprime un salon et ses messages (admin)')
      .addChannelOption((o) => o.setName('channel').setDescription('Salon à supprimer').setRequired(true))),

  async execute(interaction, ctx) {
    const { guild, options: o } = interaction;
    const sub = o.getSubcommand();
    const reason = `/channel ${sub} par ${interaction.user.username}`;
    const audit = (details) => ctx.audit.log(guild.id, interaction.user.id, `channel_${sub}`, details);

    if (sub === 'create') {
      const parent = o.getChannel('category');
      await requireManage(interaction, ctx, parent);
      const voice = o.getString('type') === 'voice';
      const opts = { name: cleanName(o.getString('name', true)), type: voice ? ChannelType.GuildVoice : ChannelType.GuildText, reason };
      if (parent) opts.parent = parent.id;
      if (!voice && o.getString('topic')) opts.topic = o.getString('topic');
      if (o.getBoolean('private')) {
        const { roles } = await ctx.settings.get(guild.id);
        const team = [...new Set([...roles.adminRoleIds, ...roles.modRoleIds])].filter((id) => guild.roles.cache.has(id));
        opts.permissionOverwrites = [{ id: guild.roles.everyone.id, deny: ['ViewChannel'] }, ...[...team, interaction.user.id, guild.client.user.id].map((id) => ({ id, allow: TEAM }))];
      } else if (parent?.permissionOverwrites?.cache?.size) {
        opts.permissionOverwrites = [...parent.permissionOverwrites.cache.values()]; // mêmes droits que la catégorie : un salon rangé dans STAFF reste privé
      }
      const ch = await discord(() => guild.channels.create(opts));
      await audit({ channelId: ch.id, name: ch.name });
      return send(interaction, { embeds: [embeds.success('Salon créé', `${show(ch)}${parent ? ` dans **${parent.name}**` : ''}${o.getBoolean('private') ? ' · privé' : ''}`)] });
    }
    if (sub === 'category') {
      await requireManage(interaction, ctx);
      const ch = await discord(() => guild.channels.create({ name: cleanName(o.getString('name', true)), type: ChannelType.GuildCategory, reason }));
      await audit({ channelId: ch.id, name: ch.name });
      return send(interaction, { embeds: [embeds.success('Catégorie créée', `**${ch.name}**`)] });
    }
    const target = o.getChannel('channel', true);
    if (sub === 'rename') {
      await requireManage(interaction, ctx, target);
      const before = target.name;
      await discord(() => target.setName(cleanName(o.getString('name', true)), reason));
      await audit({ channelId: target.id, before, after: target.name });
      return send(interaction, { embeds: [embeds.success('Salon renommé', `${before} → ${show(target)}`)] });
    }
    // Suppression : administrateurs seulement, car faite par le bot elle échappe à la protection anti-suppression.
    await requireAdmin(interaction, ctx);
    const isCategory = target.type === ChannelType.GuildCategory;
    const ok = await confirm(interaction, embeds.warn('Supprimer définitivement ?', `${show(target)} (${target.name})\n${isCategory ? 'Les salons qu\'elle contient restent, sans catégorie.' : 'Tous ses messages seront perdus.'}`), { label: 'Supprimer', danger: true });
    if (!ok) return undefined;
    await discord(() => target.delete(reason));
    await audit({ channelId: target.id, name: target.name });
    // Si la commande a été lancée dans le salon supprimé, il n'y a plus d'endroit où répondre.
    if (target.id === interaction.channelId) return undefined;
    return send(interaction, { embeds: [embeds.success('Salon supprimé', target.name)], components: [] });
  },
};
