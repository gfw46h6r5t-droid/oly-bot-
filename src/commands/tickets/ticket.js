'use strict';
const { SlashCommandBuilder } = require('discord.js');
const embeds = require('../../utils/embeds');
const { send, requireAdmin, ephemeral, EPHEMERAL } = require('../../utils/discord');
const { UserError } = require('../../utils/errors');
const { confirm } = require('../../utils/confirm');
const A = require('../../tickets/actions');

const CAT = (o) => o.setName('category').setDescription('Catégorie').setRequired(true).setAutocomplete(true);
const USER = (o) => o.setName('user').setDescription('Le membre').setRequired(true);
const STATUS = { open: '🟢 ouvert', closed: '🔒 fermé', deleted: '🗑️ supprimé' };

module.exports = {
  module: 'tickets',
  data: new SlashCommandBuilder().setName('ticket').setDescription('Tickets de support')
    .addSubcommand((s) => s.setName('open').setDescription('Ouvre un ticket privé avec l\'équipe')
      .addStringOption((o) => o.setName('subject').setDescription('Sujet').setRequired(true).setMinLength(3).setMaxLength(100))
      .addStringOption((o) => o.setName('category').setDescription('Catégorie (la première par défaut)').setRequired(false).setAutocomplete(true))
      .addStringOption((o) => o.setName('details').setDescription('Détails (facultatif)').setRequired(false).setMaxLength(1000)))
    .addSubcommand((s) => s.setName('close').setDescription('Ferme le ticket de ce salon')
      .addStringOption((o) => o.setName('reason').setDescription('Raison').setRequired(false).setMaxLength(300)))
    .addSubcommand((s) => s.setName('reopen').setDescription('Rouvre le ticket de ce salon'))
    .addSubcommand((s) => s.setName('delete').setDescription('Supprime le ticket de ce salon (équipe)'))
    .addSubcommand((s) => s.setName('claim').setDescription('Prend le ticket en charge (équipe)'))
    .addSubcommand((s) => s.setName('add').setDescription('Ajoute un membre au ticket (équipe)').addUserOption(USER))
    .addSubcommand((s) => s.setName('remove').setDescription('Retire un membre du ticket (équipe)').addUserOption(USER))
    .addSubcommand((s) => s.setName('transcript').setDescription('Génère la transcription HTML du ticket (équipe)'))
    .addSubcommand((s) => s.setName('list').setDescription('Liste les tickets (équipe : tous, sinon les tiens)')
      .addUserOption((o) => o.setName('user').setDescription('Filtrer par membre').setRequired(false))
      .addStringOption((o) => o.setName('status').setDescription('Statut').setRequired(false).addChoices({ name: 'Ouverts', value: 'open' }, { name: 'Fermés', value: 'closed' })))
    .addSubcommand((s) => s.setName('panel').setDescription('Publie le panneau d\'ouverture de tickets (admin)')
      .addChannelOption((o) => o.setName('channel').setDescription('Salon (celui-ci par défaut)').setRequired(false)))
    .addSubcommand((s) => s.setName('category-add').setDescription('Crée une catégorie de tickets (admin)')
      .addStringOption((o) => o.setName('name').setDescription('Nom').setRequired(true).setMaxLength(40))
      .addStringOption((o) => o.setName('emoji').setDescription('Emoji').setRequired(false))
      .addStringOption((o) => o.setName('description').setDescription('Description courte').setRequired(false).setMaxLength(100))
      .addRoleOption((o) => o.setName('role').setDescription('Rôle de support dédié à cette catégorie').setRequired(false))
      .addStringOption((o) => o.setName('welcome').setDescription('Message d\'accueil ({user} {number} {category} {subject})').setRequired(false).setMaxLength(1000)))
    .addSubcommand((s) => s.setName('category-edit').setDescription('Modifie une catégorie (admin)').addStringOption(CAT)
      .addStringOption((o) => o.setName('name').setDescription('Nouveau nom').setRequired(false).setMaxLength(40))
      .addStringOption((o) => o.setName('emoji').setDescription('Emoji (« aucun » pour retirer)').setRequired(false))
      .addStringOption((o) => o.setName('description').setDescription('Description').setRequired(false).setMaxLength(100))
      .addRoleOption((o) => o.setName('role').setDescription('Rôle dédié').setRequired(false))
      .addStringOption((o) => o.setName('welcome').setDescription('Message d\'accueil (« aucun » pour le défaut)').setRequired(false).setMaxLength(1000)))
    .addSubcommand((s) => s.setName('category-remove').setDescription('Supprime une catégorie (admin)').addStringOption(CAT))
    .addSubcommand((s) => s.setName('category-list').setDescription('Liste les catégories (admin)'))
    .addSubcommand((s) => s.setName('config').setDescription('Salons et limites des tickets (admin)')
      .addChannelOption((o) => o.setName('category').setDescription('Catégorie Discord qui accueille les tickets').setRequired(false))
      .addChannelOption((o) => o.setName('logs').setDescription('Salon des logs et transcriptions').setRequired(false))
      .addChannelOption((o) => o.setName('reports').setDescription('Salon des signalements (/report)').setRequired(false))
      .addIntegerOption((o) => o.setName('max_open').setDescription('Tickets ouverts max par membre').setRequired(false).setMinValue(1).setMaxValue(20)))
    .addSubcommand((s) => s.setName('support').setDescription('Ajoute ou retire un rôle de support (admin)')
      .addRoleOption((o) => o.setName('role').setDescription('Rôle').setRequired(true))
      .addBooleanOption((o) => o.setName('remove').setDescription('Retirer ce rôle').setRequired(false))),

  async autocomplete(interaction, ctx) {
    const q = String(interaction.options.getFocused() ?? '').toLowerCase();
    return (await ctx.tickets.listCategories(interaction.guildId)).filter((c) => c.name.toLowerCase().includes(q)).map((c) => ({ name: c.name.slice(0, 100), value: c.name }));
  },

  async execute(interaction, ctx) {
    const g = interaction.guildId;
    const guild = interaction.guild;
    const o = interaction.options;
    const sub = o.getSubcommand();
    const reply = (e, extra = {}) => send(interaction, ephemeral({ embeds: [e], ...extra }));
    const ADMIN = ['panel', 'category-add', 'category-edit', 'category-remove', 'category-list', 'config', 'support'];
    if (ADMIN.includes(sub)) await requireAdmin(interaction, ctx);
    const none = (v) => (v && ['aucun', 'aucune', 'none'].includes(v.toLowerCase()) ? null : v);

    // ----- administration -----
    if (sub === 'panel') {
      const ch = o.getChannel('channel') ?? interaction.channel;
      if (!ch?.isTextBased?.()) throw new UserError('Choisis un salon textuel.');
      const payload = await A.panelPayload(ctx, guild);
      try { await ch.send(payload); } catch { throw new UserError('Je ne peux pas écrire dans ce salon (permission manquante).'); }
      return reply(embeds.success('Panneau publié', `Le panneau d'ouverture de tickets est dans <#${ch.id}>.`));
    }
    if (sub === 'category-add') {
      const c = await ctx.tickets.addCategory(g, { name: o.getString('name'), emoji: o.getString('emoji'), description: o.getString('description') ?? '', roleId: o.getRole('role')?.id ?? null, welcome: o.getString('welcome') });
      return reply(embeds.success('Catégorie créée', `${c.emoji ?? '🎫'} **${c.name}**\nRepublie le panneau avec \`/ticket panel\` pour l'afficher.`));
    }
    if (sub === 'category-edit') {
      const emoji = o.getString('emoji');
      const welcome = o.getString('welcome');
      const c = await ctx.tickets.editCategory(g, o.getString('category'), {
        name: o.getString('name') ?? undefined, description: o.getString('description') ?? undefined,
        emoji: emoji == null ? undefined : none(emoji), roleId: o.getRole('role') ? o.getRole('role').id : undefined, welcome: welcome == null ? undefined : none(welcome),
      });
      return reply(embeds.success('Catégorie modifiée', `${c.emoji ?? '🎫'} **${c.name}**`));
    }
    if (sub === 'category-remove') {
      const c = await ctx.tickets.getCategory(g, o.getString('category'));
      if (!(await confirm(interaction, embeds.warn('Supprimer la catégorie ?', `**${c.name}** — les tickets existants restent ouverts.`), { label: 'Supprimer', danger: true }))) return undefined;
      await ctx.tickets.removeCategory(g, c.id);
      return send(interaction, { embeds: [embeds.success('Catégorie supprimée', c.name)], components: [] });
    }
    if (sub === 'category-list') {
      const cats = await ctx.tickets.listCategories(g);
      return reply(embeds.info('🗂️ Catégories de tickets', cats.length ? cats.map((c) => `${c.emoji ?? '🎫'} **${c.name}**${c.role_id ? ` · <@&${c.role_id}>` : ''}${c.description ? `\n> ${c.description}` : ''}`).join('\n') : 'Aucune catégorie. `/ticket panel` en crée une par défaut, ou utilise `/ticket category-add`.'));
    }
    if (sub === 'config') {
      const sets = [['category', 'tickets.categoryChannelId'], ['logs', 'tickets.logChannelId'], ['reports', 'tickets.reportChannelId']];
      let changed = 0;
      for (const [opt, key] of sets) {
        const ch = o.getChannel(opt);
        if (ch) { await ctx.settings.set(g, key, ch.id, interaction.user.id); changed += 1; }
      }
      const max = o.getInteger('max_open');
      if (max != null) { await ctx.settings.set(g, 'tickets.maxOpenPerUser', String(max), interaction.user.id); changed += 1; }
      const cfg = await ctx.settings.get(g);
      const t = cfg.tickets;
      const ch = (id) => (id ? `<#${id}>` : '⚠️ non défini');
      const roles = cfg.roles.supportRoleIds.length ? cfg.roles.supportRoleIds.map((r) => `<@&${r}>`).join(' ') : '⚠️ aucun (seuls les administrateurs et modérateurs voient les tickets)';
      return reply((changed ? embeds.success('Tickets : configuration mise à jour') : embeds.info('🎫 Configuration des tickets'))
        .setDescription(`Catégorie Discord : ${ch(t.categoryChannelId)}\nLogs : ${ch(t.logChannelId ?? cfg.channels.logChannelId)}\nSignalements : ${ch(t.reportChannelId ?? cfg.channels.modLogChannelId ?? cfg.channels.logChannelId)}\nMax ouverts par membre : **${t.maxOpenPerUser}**\nRôles de support : ${roles}\n\nAutres réglages : \`/admin config-view section:Tickets\``));
    }
    if (sub === 'support') {
      const role = o.getRole('role', true);
      const cfg = await ctx.settings.get(g);
      const cur = cfg.roles.supportRoleIds;
      const remove = o.getBoolean('remove') === true;
      const next = remove ? cur.filter((r) => r !== role.id) : [...new Set([...cur, role.id])];
      await ctx.settings.set(g, 'roles.supportRoleIds', next.length ? next.join(',') : 'aucun', interaction.user.id);
      return reply(embeds.success('Rôles de support', `${remove ? 'Retiré' : 'Ajouté'} : <@&${role.id}>\nActuels : ${next.length ? next.map((r) => `<@&${r}>`).join(' ') : 'aucun'}`));
    }

    // ----- membres -----
    if (sub === 'open') {
      let catName = o.getString('category');
      if (!catName) {
        const first = (await ctx.tickets.listCategories(g))[0];
        if (!first) throw new UserError('Aucune catégorie de tickets n\'existe encore. Demande à un administrateur de publier le panneau (`/ticket panel`).');
        catName = String(first.id);
      }
      await interaction.deferReply?.({ flags: EPHEMERAL });
      const { ticket, channel } = await A.openTicket(ctx, guild, interaction.user, { categoryId: catName, subject: o.getString('subject'), details: o.getString('details') ?? '' });
      return reply(embeds.success(`Ticket #${ticket.number} créé`, `Rends-toi dans <#${channel.id}>.`));
    }
    if (sub === 'list') {
      const cfg = await ctx.settings.get(g);
      const staff = A.isStaff(interaction.member, guild, cfg) || interaction.memberPermissions?.has('Administrator');
      const filterUser = staff ? o.getUser('user')?.id ?? null : interaction.user.id;
      const rows = await ctx.tickets.list(g, { userId: filterUser, status: o.getString('status') });
      const st = staff ? await ctx.tickets.stats(g) : null;
      return reply(embeds.info('🎫 Tickets', rows.length ? rows.map((t) => `**#${t.number}** ${STATUS[t.status]} · <@${t.user_id}> · ${t.subject.slice(0, 40)}${t.channel_id && t.status !== 'deleted' ? ` · <#${t.channel_id}>` : ''}${t.claimed_by ? ` · 🙋 <@${t.claimed_by}>` : ''}`).join('\n') : 'Aucun ticket.')
        .setFooter({ text: st ? `${st.open} ouvert(s) · ${st.closed} fermé(s) · ${st.total} au total` : 'Ultimate Economy' }));
    }

    // ----- commandes de salon de ticket -----
    const t = await ctx.tickets.requireByChannel(g, interaction.channelId ?? interaction.channel?.id);
    if (sub === 'close') {
      const cfg = await ctx.settings.get(g);
      if (!(interaction.user.id === t.user_id && cfg.tickets.allowUserClose)) await A.requireStaff(ctx, interaction, t);
      await interaction.deferReply?.({ flags: EPHEMERAL });
      await A.closeTicket(ctx, guild, t, interaction.user.id, o.getString('reason') ?? '');
      return reply(embeds.success(`Ticket #${t.number} fermé`));
    }
    if (sub === 'reopen') {
      if (interaction.user.id !== t.user_id) await A.requireStaff(ctx, interaction, t);
      await interaction.deferReply?.({ flags: EPHEMERAL });
      await A.reopenTicket(ctx, guild, t, interaction.user.id);
      return reply(embeds.success(`Ticket #${t.number} rouvert`));
    }
    await A.requireStaff(ctx, interaction, t);
    if (sub === 'delete') {
      await interaction.deferReply?.({ flags: EPHEMERAL });
      await A.deleteTicket(ctx, guild, t, interaction.user.id);
      return reply(embeds.success(`Ticket #${t.number} supprimé`)).catch(() => undefined);
    }
    if (sub === 'claim') { await A.claimTicket(ctx, guild, t, interaction.user.id); return reply(embeds.success('Ticket pris en charge')); }
    if (sub === 'add') { const u = o.getUser('user', true); await A.addToTicket(ctx, guild, t, u.id, interaction.user.id); return reply(embeds.success('Membre ajouté', `<@${u.id}>`)); }
    if (sub === 'remove') { const u = o.getUser('user', true); await A.removeFromTicket(ctx, guild, t, u.id, interaction.user.id); return reply(embeds.success('Membre retiré', `<@${u.id}>`)); }
    if (sub === 'transcript') {
      await interaction.deferReply?.({ flags: EPHEMERAL });
      const file = await A.transcriptNow(ctx, guild, t);
      return send(interaction, { embeds: [embeds.success('Transcription générée')], files: [file] });
    }
    throw new UserError('Sous-commande inconnue.');
  },
};
