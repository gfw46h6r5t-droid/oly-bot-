'use strict';
const { SlashCommandBuilder } = require('discord.js');
const embeds = require('../../utils/embeds');
const { icons } = require('../../config/theme');
const { money, ts } = require('../../utils/format');
const { parseAmount } = require('../../utils/amounts');
const { send } = require('../../utils/discord');
const { confirm } = require('../../utils/confirm');
const { paginate } = require('../../utils/paginate');
const { UserError } = require('../../utils/errors');
const { companyAutocomplete } = require('./_helpers');

const co = (o) => o.setName('company').setDescription('Ton entreprise (si tu en as plusieurs)').setRequired(false).setAutocomplete(true);
const amountOpt = (o) => o.setName('amount').setDescription('Montant : 500, 1,5k ou tout').setRequired(true);

module.exports = {
  module: 'economy',
  data: new SlashCommandBuilder().setName('company').setDescription('Entreprises appartenant aux joueurs')
    .addSubcommand((s) => s.setName('create').setDescription('Fonde une entreprise')
      .addStringOption((o) => o.setName('name').setDescription('Nom de l\'entreprise').setRequired(true).setMaxLength(32))
      .addStringOption((o) => o.setName('description').setDescription('Description').setRequired(false).setMaxLength(300))
      .addStringOption((o) => o.setName('logo').setDescription('URL du logo (https://…)').setRequired(false).setMaxLength(500)))
    .addSubcommand((s) => s.setName('info').setDescription('Fiche d\'une entreprise')
      .addStringOption((o) => o.setName('name').setDescription('Nom (par défaut : la tienne)').setRequired(false).setAutocomplete(true)))
    .addSubcommand((s) => s.setName('list').setDescription('Classement des entreprises'))
    .addSubcommand((s) => s.setName('deposit').setDescription('Verse de l\'argent dans la trésorerie')
      .addStringOption(amountOpt).addStringOption(co))
    .addSubcommand((s) => s.setName('withdraw').setDescription('Retire de l\'argent de la trésorerie')
      .addStringOption(amountOpt).addStringOption(co))
    .addSubcommand((s) => s.setName('hire').setDescription('Embauche un membre')
      .addUserOption((o) => o.setName('user').setDescription('Le futur employé').setRequired(true))
      .addIntegerOption((o) => o.setName('salary').setDescription('Salaire par versement').setRequired(true).setMinValue(0))
      .addStringOption(co))
    .addSubcommand((s) => s.setName('fire').setDescription('Licencie un employé')
      .addUserOption((o) => o.setName('user').setDescription('L\'employé').setRequired(true)).addStringOption(co))
    .addSubcommand((s) => s.setName('salary').setDescription('Modifie le salaire d\'un employé')
      .addUserOption((o) => o.setName('user').setDescription('L\'employé').setRequired(true))
      .addIntegerOption((o) => o.setName('salary').setDescription('Nouveau salaire').setRequired(true).setMinValue(0)).addStringOption(co))
    .addSubcommand((s) => s.setName('leave').setDescription('Quitte l\'entreprise qui t\'emploie'))
    .addSubcommand((s) => s.setName('dissolve').setDescription('Dissous ton entreprise (trésorerie reversée)').addStringOption(co)),
  autocomplete: companyAutocomplete,
  async execute(interaction, ctx) {
    const g = interaction.guildId;
    const u = interaction.user.id;
    const eco = await ctx.settings.eco(g);
    const sub = interaction.options.getSubcommand();
    const name = interaction.options.getString('company');

    if (sub === 'create') {
      const cost = ctx.inflation.scale(eco.companyCreationCost, await ctx.inflation.getIndex(g));
      const ok = await confirm(interaction, embeds.warn('Fonder cette entreprise ?', `Coût de création : ${money(eco, cost)} (non remboursable).`));
      if (!ok) return undefined;
      const r = await ctx.companies.create(g, u, { name: interaction.options.getString('name', true), description: interaction.options.getString('description') ?? '', logoUrl: interaction.options.getString('logo') });
      return send(interaction, { embeds: [embeds.success('Entreprise fondée', `${icons.company} **${r.name}** est créée. Alimente sa trésorerie avec \`/company deposit\`, puis embauche avec \`/company hire\`.`)] });
    }

    if (sub === 'info') {
      let target = interaction.options.getString('name');
      if (!target) {
        const mine = await ctx.db.get(`SELECT id FROM companies WHERE guild_id = ? AND owner_id = ? AND status = 'active' ORDER BY id LIMIT 1`, [g, u])
          ?? await ctx.db.get('SELECT company_id AS id FROM company_employees WHERE guild_id = ? AND user_id = ?', [g, u]);
        if (!mine) throw new UserError('Précise le nom d\'une entreprise (`/company list`).');
        target = mine.id;
      }
      const { company: c, employees, payroll } = await ctx.companies.info(g, target);
      const e = embeds.gold(`${icons.company} ${c.name}`, c.description || '_Aucune description._')
        .addFields(
          { name: 'Propriétaire', value: `<@${c.owner_id}>`, inline: true },
          { name: 'Trésorerie', value: money(eco, c.treasury), inline: true },
          { name: 'Statut', value: c.status === 'active' ? '✅ Active' : '💥 En faillite', inline: true },
          { name: `Employés (${employees.length}) — masse salariale ${money(eco, payroll)}`, value: employees.map((m) => `<@${m.user_id}> — ${money(eco, m.salary)}`).join('\n').slice(0, 1000) || 'Aucun', inline: false },
          { name: 'Fondée', value: ts(c.created_at, 'D'), inline: true },
        );
      if (c.logo_url) e.setThumbnail(c.logo_url);
      return send(interaction, { embeds: [e] });
    }

    if (sub === 'list') {
      return paginate(interaction, async (page) => {
        const l = await ctx.companies.list(g, { page, size: 10 });
        const lines = l.rows.map((c, i) => `**${page * 10 + i + 1}.** ${icons.company} **${c.name}** — ${money(eco, c.treasury)} · ${c.staff} employé(s) · <@${c.owner_id}>`);
        return { pages: l.pages, embed: embeds.info('Entreprises du serveur', lines.join('\n') || 'Aucune entreprise pour le moment.').setFooter({ text: `Page ${page + 1}/${l.pages}` }) };
      });
    }

    if (sub === 'deposit' || sub === 'withdraw') {
      const own = await ctx.companies.owned(g, u, name);
      const acc = await ctx.accounts.getAccount(g, u);
      const amount = parseAmount(interaction.options.getString('amount', true), { all: sub === 'deposit' ? acc.wallet : own.treasury });
      const r = await ctx.companies[sub](g, u, own.id, amount);
      return send(interaction, { embeds: [embeds.success(sub === 'deposit' ? 'Trésorerie alimentée' : 'Retrait effectué', `${icons.company} **${r.company.name}** : ${money(eco, r.amount)}. Trésorerie : ${money(eco, r.treasury)}.`)] });
    }

    if (sub === 'hire') {
      const target = interaction.options.getUser('user', true);
      if (target.bot) throw new UserError('Tu ne peux pas embaucher un bot.');
      const r = await ctx.companies.hire(g, u, name, target.id, interaction.options.getInteger('salary', true));
      return send(interaction, { embeds: [embeds.success('Embauche', `<@${target.id}> rejoint **${r.company.name}** pour ${money(eco, r.salary)} par versement (toutes les ${eco.companyPayrollIntervalH} h).`)] });
    }
    if (sub === 'fire') {
      const c = await ctx.companies.fire(g, u, name, interaction.options.getUser('user', true).id);
      return send(interaction, { embeds: [embeds.success('Licenciement', `Employé retiré de **${c.name}**.`)] });
    }
    if (sub === 'salary') {
      const c = await ctx.companies.setSalary(g, u, name, interaction.options.getUser('user', true).id, interaction.options.getInteger('salary', true));
      return send(interaction, { embeds: [embeds.success('Salaire modifié', `Nouveau salaire enregistré dans **${c.name}**.`)] });
    }
    if (sub === 'leave') {
      const c = await ctx.companies.leave(g, u);
      return send(interaction, { embeds: [embeds.success('Départ', `Tu as quitté **${c.name}**.`)] });
    }
    // dissolve
    const own = await ctx.companies.owned(g, u, name);
    const ok = await confirm(interaction, embeds.warn('Dissoudre l\'entreprise ?', `**${own.name}** disparaîtra et ses employés seront libérés. Trésorerie reversée en banque : ${money(eco, own.treasury)}.`), { label: 'Dissoudre', danger: true });
    if (!ok) return undefined;
    const r = await ctx.companies.dissolve(g, u, own.id);
    return send(interaction, { embeds: [embeds.success('Entreprise dissoute', `${money(eco, r.refunded)} reversés sur ton compte bancaire.`)] });
  },
};
