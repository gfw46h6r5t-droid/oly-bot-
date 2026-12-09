'use strict';
const { SlashCommandBuilder, AttachmentBuilder } = require('discord.js');
const embeds = require('../../utils/embeds');
const { icons } = require('../../config/theme');
const { money, moneyPlain, ts, pct } = require('../../utils/format');
const { send } = require('../../utils/discord');
const { confirm } = require('../../utils/confirm');
const { paginate } = require('../../utils/paginate');
const { lineChartPng, downsample } = require('../../utils/chart');

const MEDALS = ['🥇', '🥈', '🥉'];
const PERIODS = { '7d': 604_800_000, '30d': 2_592_000_000, '90d': 7_776_000_000 };
const signed = (eco, n) => `${n >= 0 ? '+' : '−'}${moneyPlain(eco, Math.abs(n))}`;

const builder = new SlashCommandBuilder().setName('property').setDescription('Immobilier, voitures et patrimoine')
  .addSubcommand((s) => s.setName('catalog').setDescription('Biens disponibles à l\'achat')
    .addStringOption((o) => o.setName('kind').setDescription('Type de bien').setRequired(false)
      .addChoices({ name: 'Appartements', value: 'apartment' }, { name: 'Maisons', value: 'house' }, { name: 'Boutiques', value: 'shop' }, { name: 'Voitures', value: 'car' })))
  .addSubcommand((s) => s.setName('info').setDescription('Fiche d\'un bien')
    .addIntegerOption((o) => o.setName('property').setDescription('Bien').setRequired(true).setAutocomplete(true)))
  .addSubcommand((s) => s.setName('buy').setDescription('Achète un bien')
    .addIntegerOption((o) => o.setName('property').setDescription('Bien').setRequired(true).setAutocomplete(true)))
  .addSubcommand((s) => s.setName('sell').setDescription('Revends un de tes biens')
    .addIntegerOption((o) => o.setName('owned').setDescription('Ton bien').setRequired(true).setAutocomplete(true)))
  .addSubcommand((s) => s.setName('mine').setDescription('Tes biens, leur valeur et tes loyers en attente'))
  .addSubcommand((s) => s.setName('collect').setDescription('Collecte les loyers de tes biens'))
  .addSubcommand((s) => s.setName('chart').setDescription('Évolution de la valeur d\'un bien')
    .addIntegerOption((o) => o.setName('property').setDescription('Bien').setRequired(true).setAutocomplete(true))
    .addStringOption((o) => o.setName('period').setDescription('Période (30 j par défaut)').setRequired(false).addChoices(...Object.keys(PERIODS).map((k) => ({ name: k, value: k })))))
  .addSubcommand((s) => s.setName('networth').setDescription('Patrimoine total d\'un membre')
    .addUserOption((o) => o.setName('user').setDescription('Membre (toi par défaut)').setRequired(false)))
  .addSubcommand((s) => s.setName('top').setDescription('Classement des plus grandes fortunes (patrimoine total)'));

module.exports = {
  module: 'property',
  data: builder,

  async autocomplete(interaction, ctx) {
    const g = interaction.guildId;
    const q = String(interaction.options.getFocused() ?? '').toLowerCase();
    if (interaction.options.getSubcommand() === 'sell') {
      const { items } = await ctx.property.mine(g, interaction.user.id);
      return items.filter((i) => i.property.name.toLowerCase().includes(q)).slice(0, 25)
        .map((i) => ({ name: `${i.property.emoji} ${i.property.name} (n°${i.ownedId}) — ${i.value}`.slice(0, 100), value: i.ownedId }));
    }
    return (await ctx.property.list(g)).filter((p) => p.name.toLowerCase().includes(q)).slice(0, 25)
      .map((p) => ({ name: `${p.emoji} ${p.name} — ${p.price}`.slice(0, 100), value: p.id }));
  },

  async execute(interaction, ctx) {
    const g = interaction.guildId;
    const u = interaction.user.id;
    const eco = await ctx.settings.eco(g);
    const cfg = (await ctx.settings.get(g)).property;
    const sub = interaction.options.getSubcommand();
    const big = async (value, text) => {
      if (!(eco.confirmAbove > 0 && value >= eco.confirmAbove)) return true;
      return confirm(interaction, embeds.warn('Confirmer l\'opération', text));
    };

    if (sub === 'catalog') {
      const kind = interaction.options.getString('kind');
      const rows = await ctx.property.list(g, kind);
      const groups = Object.entries(ctx.property.KINDS).map(([k, label]) => ({ k, label, rows: rows.filter((p) => p.kind === k) })).filter((x) => x.rows.length);
      const e = embeds.info(`${icons.house ?? '🏠'} Catalogue immobilier`, groups.length ? 'Achète avec `/property buy`. Prix = valeur actuelle du marché.' : 'Aucun bien disponible.');
      for (const grp of groups) {
        e.addFields({ name: grp.label, value: grp.rows.map((p) => `${p.emoji} **${p.name}** (n°${p.id}) · ${moneyPlain(eco, p.price)}${p.rent_pct > 0 ? ` · ~${moneyPlain(eco, Math.floor(ctx.property.netRentPerDay(p, cfg)))}/j` : ''}${p.available === Infinity ? '' : p.available > 0 ? ` · ${p.available} dispo` : ' · ❌ épuisé'}`).join('\n').slice(0, 1024) });
      }
      return send(interaction, { embeds: [e] });
    }

    if (sub === 'info' || sub === 'chart') {
      const ref = interaction.options.getInteger('property', true);
      if (sub === 'chart') {
        const period = interaction.options.getString('period') ?? '30d';
        const { property: p, points } = await ctx.property.chartPoints(g, ref, PERIODS[period]);
        const first = points[0];
        const e = embeds.gold(`${p.emoji} ${p.name} · ${period}`, `Valeur actuelle : **${moneyPlain(eco, p.price)}**\nVariation : ${points.length > 1 ? `${((p.price - first) / first * 100 >= 0 ? '+' : '')}${(((p.price - first) / first) * 100).toFixed(2).replace('.', ',')} %` : '—'}`);
        const files = [];
        if (points.length >= 2) { files.push(new AttachmentBuilder(lineChartPng(downsample(points, 120)), { name: 'chart.png' })); e.setImage('attachment://chart.png'); }
        else e.setFooter({ text: 'Pas encore assez d\'historique : la valeur évolue une fois par jour.' });
        return send(interaction, { embeds: [e], files });
      }
      const p = await ctx.property.get(g, ref);
      const e = embeds.gold(`${p.emoji} ${p.name}`, p.description || '_Pas de description._')
        .addFields({ name: 'Type', value: ctx.property.KINDS[p.kind], inline: true }, { name: 'Valeur', value: money(eco, p.price), inline: true },
          { name: 'Prix de base', value: money(eco, p.base_price), inline: true },
          { name: 'Disponibilité', value: p.available === Infinity ? 'Illimitée' : `${Math.max(0, p.available)} / ${p.stock}`, inline: true });
      if (p.kind === 'car') e.addFields({ name: 'Valeur', value: `Perd de la valeur avec le temps (plancher ${pct(p.floor_pct)} du prix de base).`, inline: false });
      else e.addFields({ name: 'Loyer net', value: `≈ ${moneyPlain(eco, Math.floor(ctx.property.netRentPerDay(p, cfg)))} / jour (${pct(p.rent_pct)} − ${pct(p.upkeep_pct)} d'entretien)`, inline: false });
      e.addFields({ name: 'Achat', value: `Taxe ${pct(cfg.buyTaxPct)} · revente −${pct(p.kind === 'car' ? cfg.carSellFeePct : cfg.sellFeePct)}`, inline: false });
      return send(interaction, { embeds: [e] });
    }

    if (sub === 'buy') {
      const p = await ctx.property.get(g, interaction.options.getInteger('property', true), { activeOnly: true });
      const total = p.price + Math.ceil((p.price * cfg.buyTaxPct) / 100);
      if (!(await big(total, `Achat de **${p.name}** : ${moneyPlain(eco, total)} (taxe incluse).`))) return undefined;
      const r = await ctx.property.buy(g, u, p.id);
      return send(interaction, { embeds: [embeds.success('Bien acheté', `${r.property.emoji} **${r.property.name}** pour ${money(eco, r.price)} (+ ${money(eco, r.tax)} de taxe).\nVoir \`/property mine\`.`)] });
    }

    if (sub === 'sell') {
      const id = interaction.options.getInteger('owned', true);
      const q = await ctx.property.quoteSale(g, u, id);
      if (!(await big(q.net, `Revente de **${q.name}** : tu recevras ${moneyPlain(eco, q.net)} (frais ${moneyPlain(eco, q.fee)}).`))) return undefined;
      const r = await ctx.property.sell(g, u, id);
      return send(interaction, { embeds: [embeds.success('Bien revendu', `${r.emoji} **${r.name}** : ${money(eco, r.net)} reçus (frais ${money(eco, r.fee)}).${r.rent ? `\nLoyers en attente versés : ${money(eco, r.rent)}.` : ''}\nBilan par rapport à l'achat : ${signed(eco, r.pnl)}.`)] });
    }

    if (sub === 'mine') {
      const m = await ctx.property.mine(g, u);
      const e = embeds.info('🏠 Tes biens', m.items.length ? '' : 'Tu ne possèdes aucun bien. Consulte `/property catalog`.');
      if (m.items.length) {
        e.addFields({ name: 'Biens', value: m.items.map((i) => `${i.property.emoji} **${i.property.name}** (n°${i.ownedId}) · ${moneyPlain(eco, i.value)} · ${i.pnl >= 0 ? '🟢' : '🔴'} ${signed(eco, i.pnl)}${i.property.kind === 'car' ? '' : ` · loyer ${moneyPlain(eco, i.rent)}`}`).join('\n').slice(0, 1024) },
          { name: 'Valeur totale', value: money(eco, m.value), inline: true }, { name: 'Loyers à collecter', value: money(eco, m.rent), inline: true },
          { name: 'Revenu net / jour', value: money(eco, m.perDay), inline: true });
      }
      return send(interaction, { embeds: [e] });
    }

    if (sub === 'collect') {
      const r = await ctx.property.collect(g, u);
      return send(interaction, { embeds: [embeds.success('Loyers collectés', `${money(eco, r.total)} versés dans ton portefeuille (${r.count} bien(s)). Les loyers s'accumulent jusqu'à ${cfg.rentMaxDays} jours.`)] });
    }

    if (sub === 'networth') {
      const user = interaction.options.getUser('user') ?? interaction.user;
      const n = await ctx.property.netWorth(g, user.id);
      const e = embeds.gold(`💼 Patrimoine de ${user.displayName ?? user.username}`, `**${money(eco, n.total)}**`)
        .addFields({ name: 'Liquide', value: money(eco, n.wallet), inline: true }, { name: 'Banque', value: money(eco, n.bank), inline: true },
          { name: '📈 Actions', value: money(eco, n.stocks), inline: true }, { name: '🪙 Cryptos', value: money(eco, n.crypto + n.orders), inline: true },
          { name: '🏠 Immobilier', value: money(eco, n.realEstate), inline: true }, { name: '🚗 Voitures', value: money(eco, n.cars), inline: true },
          { name: '🛍️ Objets', value: money(eco, n.items), inline: true }, { name: '🏢 Entreprises', value: money(eco, n.companies), inline: true },
          { name: 'Dettes', value: money(eco, n.debt), inline: true });
      return send(interaction, { embeds: [e] });
    }

    // top
    return paginate(interaction, async (page) => {
      const { rows, pages } = await ctx.property.networthTop(g, { page });
      return { pages, embed: embeds.gold('🏆 Plus grandes fortunes', rows.map((r, i) => `${MEDALS[page * 10 + i] ?? `**${page * 10 + i + 1}.**`} <@${r.user_id}> · ${moneyPlain(eco, r.total)}`).join('\n') || 'Aucun membre.').setFooter({ text: `Page ${page + 1}/${pages} · liquide + banque + bourse + biens + objets + entreprises − dettes` }) };
    });
  },
};
