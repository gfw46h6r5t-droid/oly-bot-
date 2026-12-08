'use strict';
const { SlashCommandBuilder } = require('discord.js');
const embeds = require('../../utils/embeds');
const { icons } = require('../../config/theme');
const { money, moneyPlain, ts, pct } = require('../../utils/format');
const { parseAmount } = require('../../utils/amounts');
const { send, tryRoles } = require('../../utils/discord');
const { confirm } = require('../../utils/confirm');
const { paginate } = require('../../utils/paginate');

const TYPE_LABELS = {
  start: '🎉 Ouverture', deposit: '🏦 Dépôt', withdraw: '👛 Retrait', transfer_out: '📤 Virement envoyé', transfer_in: '📥 Virement reçu',
  daily: '🎁 Quotidien', weekly: '🎁 Hebdo', monthly: '🎁 Mensuel', work: '💼 Travail', salary: '🏢 Salaire', interest: '📈 Intérêts',
  loan: '📜 Prêt', loan_repay: '📜 Remboursement', seizure: '⚖️ Saisie', refund: '↩️ Remboursement', purchase: '🛍️ Achat', sale: '🛍️ Vente',
  company_create: '🏢 Création entreprise', company_deposit: '🏢 Dépôt entreprise', company_withdraw: '🏢 Retrait entreprise',
  bankruptcy: '💥 Faillite', admin_give: '🛠️ Ajout admin', admin_take: '🛠️ Retrait admin',
};

module.exports = {
  module: 'economy',
  data: new SlashCommandBuilder().setName('bank').setDescription('Banque : historique, prêts, faillite')
    .addSubcommand((s) => s.setName('history').setDescription('Historique de tes transactions'))
    .addSubcommand((s) => s.setName('info').setDescription('Taux, plafonds et conditions de la banque'))
    .addSubcommand((s) => s.setName('loan-take').setDescription('Contracte un prêt')
      .addStringOption((o) => o.setName('amount').setDescription('Montant du prêt').setRequired(true)))
    .addSubcommand((s) => s.setName('loan-repay').setDescription('Rembourse ton prêt')
      .addStringOption((o) => o.setName('amount').setDescription('Montant ou « tout » (par défaut : tout)').setRequired(false)))
    .addSubcommand((s) => s.setName('loan-status').setDescription('État de ton prêt'))
    .addSubcommand((s) => s.setName('bankruptcy').setDescription('Déclare faillite si tes dettes dépassent ton argent')),
  async execute(interaction, ctx) {
    const g = interaction.guildId;
    const u = interaction.user.id;
    const eco = await ctx.settings.eco(g);
    const sub = interaction.options.getSubcommand();

    if (sub === 'history') {
      return paginate(interaction, async (page) => {
        const h = await ctx.accounts.history(g, u, { page, size: 10 });
        const lines = h.rows.map((r) => {
          const d = r.wallet_delta + r.bank_delta;
          const sign = d > 0 ? '+' : d < 0 ? '−' : '';
          const who = r.counterparty_id ? ` · <@${r.counterparty_id}>` : '';
          return `${ts(r.created_at, 'd')} ${TYPE_LABELS[r.type] ?? r.type} **${sign}${Math.abs(d)}**${who}${r.note ? ` _(${r.note})_` : ''}`;
        });
        return { pages: h.pages, embed: embeds.info(`${icons.bank} Historique`, lines.join('\n') || 'Aucune transaction.').setFooter({ text: `Page ${page + 1}/${h.pages} · ${h.total} transactions` }) };
      }, { ephemeral: true });
    }

    if (sub === 'info') {
      const limit = await ctx.loans.limitFor(g, u);
      const e = embeds.info(`${icons.bank} Conditions de la banque`).addFields(
        { name: 'Intérêts sur dépôts', value: `${pct(eco.bankInterestDailyPct)} / jour (max ${moneyPlain(eco, eco.bankInterestDailyCap)})`, inline: false },
        { name: 'Prêts', value: eco.loanEnabled ? `${pct(eco.loanInterestDailyPct)} / jour · durée ${eco.loanTermDays} j\nTon plafond : ${money(eco, limit)}` : 'Désactivés', inline: false },
        { name: 'Taxes', value: `Revenus : ${pct(eco.incomeTaxPct)} · Virements : ${pct(eco.transferTaxPct)}`, inline: false },
        { name: 'En cas de non-remboursement', value: `Saisie du liquide, de la banque puis des objets (à ${eco.loanSeizeItemPct} % de leur valeur).`, inline: false },
      );
      return send(interaction, { embeds: [e] });
    }

    if (sub === 'loan-take') {
      const amount = parseAmount(interaction.options.getString('amount', true));
      const limit = await ctx.loans.limitFor(g, u);
      const ok = await confirm(interaction, embeds.warn('Confirmer le prêt',
        `Emprunter ${money(eco, amount)} à ${pct(eco.loanInterestDailyPct)} par jour, à rembourser sous ${eco.loanTermDays} jours.\nSans remboursement, tes biens seront saisis. Plafond actuel : ${money(eco, limit)}.`));
      if (!ok) return undefined;
      const l = await ctx.loans.take(g, u, amount);
      return send(interaction, { embeds: [embeds.success('Prêt accordé', `${icons.loan} ${money(eco, l.amount)} versés en liquide.\nÉchéance : ${ts(l.dueAt, 'F')}`)] });
    }

    if (sub === 'loan-repay') {
      const acc = await ctx.accounts.getAccount(g, u);
      const loan = await ctx.loans.current(g, u);
      const raw = interaction.options.getString('amount');
      const amount = raw ? parseAmount(raw, { all: Math.min(acc.wallet, loan?.balance ?? 0) }) : null;
      const r = await ctx.loans.repay(g, u, amount);
      return send(interaction, { embeds: [embeds.success(r.closed ? 'Prêt soldé' : 'Remboursement partiel', `${money(eco, r.paid)} remboursés.${r.closed ? '' : ` Reste dû : ${money(eco, r.left)}.`}`)] });
    }

    if (sub === 'loan-status') {
      const loan = await ctx.loans.current(g, u);
      if (!loan) return send(interaction, { embeds: [embeds.info(`${icons.loan} Prêt`, 'Tu n\'as aucun prêt en cours.')] });
      const e = embeds.info(`${icons.loan} Prêt #${loan.id}`).addFields(
        { name: 'Emprunté', value: money(eco, loan.principal), inline: true },
        { name: 'Reste dû', value: money(eco, loan.balance), inline: true },
        { name: loan.status === 'defaulted' ? 'Statut' : 'Échéance', value: loan.status === 'defaulted' ? '⛔ En défaut (saisi)' : ts(loan.due_at, 'R'), inline: true });
      return send(interaction, { embeds: [e] });
    }

    // bankruptcy
    const st = await ctx.bankruptcy.status(g, u);
    const ok = await confirm(interaction, embeds.warn('Déclarer faillite ?',
      `Dette : ${money(eco, st.debt)} · Actifs : ${money(eco, st.assets)}.\n**Tout** sera saisi (argent, objets, métier, entreprises) et ta dette effacée. Tu ne pourras ni emprunter ni fonder d'entreprise pendant ${eco.bankruptcyCooldownDays} jours.`),
    { label: 'Déclarer faillite', danger: true });
    if (!ok) return undefined;
    const r = await ctx.bankruptcy.declare(g, u);
    await tryRoles(interaction.guild, u, r.roleIds, 'remove');
    return send(interaction, { embeds: [embeds.success('Faillite déclarée', `Dette effacée : ${money(eco, r.clearedDebt)}. Interdiction jusqu'à ${ts(r.until, 'F')}.`)] });
  },
};
