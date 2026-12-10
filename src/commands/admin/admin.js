'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const embeds = require('../../utils/embeds');
const { icons } = require('../../config/theme');
const { money } = require('../../utils/format');
const { parseAmount } = require('../../utils/amounts');
const { send, requireAdmin, ephemeral } = require('../../utils/discord');
const { confirm } = require('../../utils/confirm');
const { UserError } = require('../../utils/errors');
const { jobAutocomplete, itemAutocomplete } = require('../economy/_helpers');

const name = (o, ac = false) => o.setName('name').setDescription('Nom').setRequired(true).setAutocomplete(ac);
const user = (o) => o.setName('user').setDescription('Le membre').setRequired(true);

const SECTIONS = [['Économie', 'economy'], ['Bourse et crypto', 'market'], ['Casino', 'casino'], ['Immobilier', 'property'], ['Modération', 'moderation'],
  ['AutoMod', 'automod'], ['Bienvenue et départ', 'welcome'], ['Tickets', 'tickets'], ['Niveaux', 'levels'], ['Chat Oly', 'chat'], ['Rôles et salons', 'roles'], ['Modules', 'modules']];
const PREFIXES = { roles: ['roles.', 'channels.'], welcome: ['welcome.', 'goodbye.'] };
const prefixesOf = (section) => PREFIXES[section] ?? [`${section}.`];
const show = (v) => (Array.isArray(v) ? (v.length ? v.join(', ') : 'aucun') : typeof v === 'boolean' ? (v ? 'oui' : 'non') : v ?? '—');

module.exports = {
  module: 'admin',
  data: new SlashCommandBuilder().setName('admin').setDescription('Administration du bot (réservé aux administrateurs)')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((s) => s.setName('config-view').setDescription('Affiche la configuration (par section)')
      .addStringOption((o) => o.setName('section').setDescription('Section à afficher').setRequired(false).addChoices(...SECTIONS.map(([name, value]) => ({ name, value })))))
    .addSubcommand((s) => s.setName('config-set').setDescription('Modifie un réglage')
      .addStringOption((o) => o.setName('key').setDescription('Réglage').setRequired(true).setAutocomplete(true))
      .addStringOption((o) => o.setName('value').setDescription('Nouvelle valeur').setRequired(true)))
    .addSubcommand((s) => s.setName('log-channel').setDescription('Définit le salon des logs')
      .addChannelOption((o) => o.setName('channel').setDescription('Salon textuel').setRequired(true)))
    .addSubcommand((s) => s.setName('take').setDescription('Retire de l\'argent liquide à un membre')
      .addUserOption(user).addIntegerOption((o) => o.setName('amount').setDescription('Montant').setRequired(true).setMinValue(1)))
    .addSubcommand((s) => s.setName('reset-user').setDescription('Réinitialise totalement le compte d\'un membre').addUserOption(user))
    .addSubcommand((s) => s.setName('inflation').setDescription('Fixe l\'indice d\'inflation (prix de la boutique)')
      .addNumberOption((o) => o.setName('index').setDescription('Indice (1 = prix normaux, 0.5 à 5)').setRequired(true).setMinValue(0.5).setMaxValue(5)))
    .addSubcommand((s) => s.setName('job-add').setDescription('Crée un métier')
      .addStringOption((o) => name(o))
      .addIntegerOption((o) => o.setName('pay_min').setDescription('Salaire minimum').setRequired(true).setMinValue(0))
      .addIntegerOption((o) => o.setName('pay_max').setDescription('Salaire maximum').setRequired(true).setMinValue(0))
      .addIntegerOption((o) => o.setName('min_works').setDescription('Missions requises').setRequired(false).setMinValue(0))
      .addStringOption((o) => o.setName('emoji').setDescription('Emoji').setRequired(false))
      .addStringOption((o) => o.setName('description').setDescription('Description').setRequired(false)))
    .addSubcommand((s) => s.setName('job-remove').setDescription('Supprime un métier').addStringOption((o) => name(o, true)))
    .addSubcommand((s) => s.setName('item-add').setDescription('Ajoute un objet à la boutique')
      .addStringOption((o) => name(o))
      .addIntegerOption((o) => o.setName('price').setDescription('Prix de base').setRequired(true).setMinValue(0))
      .addStringOption((o) => o.setName('description').setDescription('Description').setRequired(false))
      .addStringOption((o) => o.setName('emoji').setDescription('Emoji').setRequired(false))
      .addIntegerOption((o) => o.setName('stock').setDescription('Stock (vide = illimité)').setRequired(false).setMinValue(0))
      .addRoleOption((o) => o.setName('role').setDescription('Rôle donné à l\'achat').setRequired(false)))
    .addSubcommand((s) => s.setName('item-edit').setDescription('Modifie un objet de la boutique')
      .addStringOption((o) => name(o, true))
      .addIntegerOption((o) => o.setName('price').setDescription('Nouveau prix').setRequired(false).setMinValue(0))
      .addIntegerOption((o) => o.setName('stock').setDescription('Nouveau stock (-1 = illimité)').setRequired(false).setMinValue(-1))
      .addStringOption((o) => o.setName('description').setDescription('Nouvelle description').setRequired(false))
      .addRoleOption((o) => o.setName('role').setDescription('Nouveau rôle associé').setRequired(false)))
    .addSubcommand((s) => s.setName('item-remove').setDescription('Retire un objet de la boutique').addStringOption((o) => name(o, true))),

  async autocomplete(interaction, ctx) {
    await requireAdmin(interaction, ctx);
    const sub = interaction.options.getSubcommand();
    const q = interaction.options.getFocused().toLowerCase();
    if (sub === 'config-set') {
      return Object.entries(ctx.settings.schema).filter(([k, d]) => `${k} ${d.label}`.toLowerCase().includes(q))
        .map(([k, d]) => ({ name: `${d.label} (${k})`.slice(0, 100), value: k }));
    }
    if (sub === 'job-remove') return jobAutocomplete(interaction, ctx);
    return itemAutocomplete(interaction, ctx);
  },

  async execute(interaction, ctx) {
    await requireAdmin(interaction, ctx);
    const g = interaction.guildId;
    const actor = interaction.user.id;
    const eco = await ctx.settings.eco(g);
    const sub = interaction.options.getSubcommand();
    const ok = (title, text) => send(interaction, ephemeral({ embeds: [embeds.success(title, text)] }));
    const target = () => {
      const u = interaction.options.getUser('user', true);
      if (u.bot) throw new UserError('Les bots n\'ont pas de compte.');
      return u;
    };

    switch (sub) {
      case 'config-view': {
        const cfg = await ctx.settings.get(g);
        const section = interaction.options.getString('section');
        const keys = Object.keys(ctx.settings.schema);
        const inSection = (k) => prefixesOf(section).some((p) => k.startsWith(p));
        if (!section) {
          const lines = SECTIONS.map(([name, v]) => `**${name}** — ${keys.filter((k) => prefixesOf(v).some((p) => k.startsWith(p))).length} réglages`);
          return send(interaction, ephemeral({ embeds: [embeds.info(`${icons.gear} Configuration`, `${lines.join('\n')}\n\nAffiche une section avec \`/admin config-view section:…\`, modifie avec \`/admin config-set\`.`)] }));
        }
        const e = embeds.info(`${icons.gear} Configuration · ${SECTIONS.find(([, v]) => v === section)?.[0] ?? section}`);
        let chunk = '';
        let i = 1;
        for (const k of keys.filter(inSection)) {
          const line = `${ctx.settings.schema[k].label} — \`${k}\` : **${String(show(ctx.settings.getPath(cfg, k))).slice(0, 120)}**\n`;
          if ((chunk + line).length > 950) { e.addFields({ name: `Réglages ${i}`, value: chunk }); i += 1; chunk = ''; }
          chunk += line;
        }
        if (chunk) e.addFields({ name: `Réglages ${i}`, value: chunk });
        return send(interaction, ephemeral({ embeds: [e.setFooter({ text: 'Modifier : /admin config-set' })] }));
      }
      case 'config-set': {
        const key = interaction.options.getString('key', true);
        const v = await ctx.settings.set(g, key, interaction.options.getString('value', true), actor);
        return ok('Réglage modifié', `\`${key}\` = **${show(v)}**`);
      }
      case 'log-channel': {
        const ch = interaction.options.getChannel('channel', true);
        if (!ch.isTextBased?.()) throw new UserError('Choisis un salon textuel.');
        await ctx.settings.set(g, 'channels.logChannelId', ch.id, actor);
        return ok('Salon des logs', `Les événements économiques seront publiés dans <#${ch.id}>.`);
      }
      case 'take': {
        const u = target();
        const r = await ctx.ecoAdmin.take(g, actor, u.id, interaction.options.getInteger('amount', true));
        return ok('Argent retiré', `<@${u.id}> a maintenant ${money(eco, r.wallet)} en liquide.`);
      }
      case 'reset-user': {
        const u = target();
        const yes = await confirm(interaction, embeds.warn('Réinitialiser ce compte ?', `Le compte, l'inventaire, les prêts et les entreprises de <@${u.id}> seront **supprimés**.`), { label: 'Réinitialiser', danger: true });
        if (!yes) return undefined;
        await ctx.ecoAdmin.resetUser(g, actor, u.id);
        return ok('Compte réinitialisé', `<@${u.id}> repart de zéro.`);
      }
      case 'inflation': {
        const idx = await ctx.inflation.setIndex(g, interaction.options.getNumber('index', true));
        await ctx.audit.log(g, actor, 'economy.inflation', { index: idx });
        return ok('Inflation', `Indice des prix : **×${idx}**.`);
      }
      case 'job-add': {
        const j = await ctx.jobs.create(g, {
          name: interaction.options.getString('name', true), payMin: interaction.options.getInteger('pay_min', true), payMax: interaction.options.getInteger('pay_max', true),
          minWorks: interaction.options.getInteger('min_works') ?? 0, emoji: interaction.options.getString('emoji') ?? '💼', description: interaction.options.getString('description') ?? '',
        });
        await ctx.audit.log(g, actor, 'job.create', { id: j.id, name: j.name });
        return ok('Métier créé', `${j.emoji} **${j.name}** : ${money(eco, j.pay_min)} à ${money(eco, j.pay_max)}.`);
      }
      case 'job-remove': {
        const j = await ctx.jobs.remove(g, interaction.options.getString('name', true));
        await ctx.audit.log(g, actor, 'job.remove', { name: j.name });
        return ok('Métier supprimé', `**${j.name}** n'existe plus (les membres concernés se retrouvent sans emploi).`);
      }
      case 'item-add': {
        const role = interaction.options.getRole('role');
        const i = await ctx.shop.add(g, {
          name: interaction.options.getString('name', true), price: interaction.options.getInteger('price', true),
          description: interaction.options.getString('description') ?? '', emoji: interaction.options.getString('emoji') ?? '📦',
          stock: interaction.options.getInteger('stock'), roleId: role?.id ?? null,
        });
        await ctx.audit.log(g, actor, 'shop.add', { id: i.id, name: i.name });
        return ok('Objet ajouté', `${i.emoji} **${i.name}** à ${money(eco, i.price)}.`);
      }
      case 'item-edit': {
        const changes = {};
        const price = interaction.options.getInteger('price');
        const stock = interaction.options.getInteger('stock');
        const desc = interaction.options.getString('description');
        const role = interaction.options.getRole('role');
        if (price !== null) changes.price = price;
        if (stock !== null) changes.stock = stock === -1 ? null : stock;
        if (desc !== null) changes.description = desc;
        if (role) changes.roleId = role.id;
        if (!Object.keys(changes).length) throw new UserError('Indique au moins une modification.');
        const i = await ctx.shop.edit(g, interaction.options.getString('name', true), changes);
        await ctx.audit.log(g, actor, 'shop.edit', { id: i.id, changes });
        return ok('Objet modifié', `${i.emoji} **${i.name}** mis à jour.`);
      }
      case 'item-remove': {
        const i = await ctx.shop.remove(g, interaction.options.getString('name', true));
        await ctx.audit.log(g, actor, 'shop.remove', { id: i.id, name: i.name });
        return ok('Objet retiré', `**${i.name}** n'est plus en vente (il reste dans les inventaires).`);
      }
      default:
        throw new UserError('Sous-commande inconnue.');
    }
  },
};
