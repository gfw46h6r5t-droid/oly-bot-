'use strict';
const { SlashCommandBuilder, AttachmentBuilder } = require('discord.js');
const embeds = require('../utils/embeds');
const { icons } = require('../config/theme');
const { money, moneyPlain, ts, price, change, pct } = require('../utils/format');
const { parseAmount } = require('../utils/amounts');
const { send } = require('../utils/discord');
const { confirm } = require('../utils/confirm');
const { paginate } = require('../utils/paginate');
const { lineChartPng, downsample } = require('../utils/chart');

const PERIODS = { '1h': 3_600_000, '6h': 21_600_000, '24h': 86_400_000, '7d': 604_800_000, '30d': 2_592_000_000 };
const STATUS = { private: '🔒 Non coté', listed: '✅ Coté', halted: '⏸️ Suspendu', bankrupt: '💥 Faillite' };
const MEDALS = ['🥇', '🥈', '🥉'];

/** Fabrique /stocks et /crypto (même moteur, libellés différents). */
module.exports = function marketCommand(type) {
  const isStock = type === 'stock';
  const name = isStock ? 'stocks' : 'crypto';
  const noun = isStock ? 'action' : 'cryptomonnaie';
  const qtyDesc = isStock ? 'Nombre d\'actions' : 'Quantité (ex. 0,05 ou 50%)';

  const symbol = (o) => o.setName('symbol').setDescription(`Symbole de l'${noun}`).setRequired(true).setAutocomplete(true);
  const quantity = (o) => o.setName('quantity').setDescription(`${qtyDesc}, ou « tout »`).setRequired(true);
  const limit = (o) => o.setName('limit').setDescription('Prix limite').setRequired(true).setMinValue(0.000001);

  const builder = new SlashCommandBuilder().setName(name).setDescription(isStock ? 'Bourse : actions de sociétés fictives' : 'Marché des cryptomonnaies virtuelles')
    .addSubcommand((s) => s.setName('list').setDescription('Cours de tous les actifs'))
    .addSubcommand((s) => s.setName('info').setDescription('Fiche détaillée').addStringOption(symbol))
    .addSubcommand((s) => s.setName('chart').setDescription('Graphique du cours').addStringOption(symbol)
      .addStringOption((o) => o.setName('period').setDescription('Période (24h par défaut)').setRequired(false).addChoices(...Object.keys(PERIODS).map((k) => ({ name: k, value: k })))))
    .addSubcommand((s) => s.setName('buy').setDescription('Achète au prix du marché').addStringOption(symbol).addStringOption(quantity));
  if (!isStock) {
    builder.addSubcommand((s) => s.setName('spend').setDescription('Achète pour un montant en pièces')
      .addStringOption(symbol).addStringOption((o) => o.setName('amount').setDescription('Montant à dépenser : 500, 1k, 50 %').setRequired(true)));
  }
  builder
    .addSubcommand((s) => s.setName('sell').setDescription('Vends au prix du marché').addStringOption(symbol).addStringOption(quantity))
    .addSubcommand((s) => s.setName('order-buy').setDescription('Ordre d\'achat limite').addStringOption(symbol).addStringOption(quantity).addNumberOption(limit))
    .addSubcommand((s) => s.setName('order-sell').setDescription('Ordre de vente limite').addStringOption(symbol).addStringOption(quantity).addNumberOption(limit))
    .addSubcommand((s) => s.setName('orders').setDescription('Tes ordres ouverts'))
    .addSubcommand((s) => s.setName('order-cancel').setDescription('Annule un ordre').addIntegerOption((o) => o.setName('id').setDescription('Numéro de l\'ordre').setRequired(true).setMinValue(1)))
    .addSubcommand((s) => s.setName('history').setDescription('Historique de tes transactions'))
    .addSubcommand((s) => s.setName('top').setDescription(isStock ? 'Classement des meilleurs investisseurs' : 'Classement des meilleurs traders'));
  if (!isStock) builder.addSubcommand((s) => s.setName('events').setDescription('Événements de marché en cours (krachs, bull runs…)'));

  return {
    module: name,
    data: builder,
    async autocomplete(interaction, ctx) {
      const q = interaction.options.getFocused().toLowerCase();
      return (await ctx.market.list(interaction.guildId, type)).filter((a) => `${a.symbol} ${a.name}`.toLowerCase().includes(q))
        .map((a) => ({ name: `${a.symbol} — ${a.name}`.slice(0, 100), value: a.symbol }));
    },

    async execute(interaction, ctx) {
      const g = interaction.guildId;
      const u = interaction.user.id;
      const eco = await ctx.settings.eco(g);
      const sub = interaction.options.getSubcommand();
      const sym = () => interaction.options.getString('symbol', true);
      const getHeld = async (a) => (await ctx.db.get('SELECT units FROM holdings WHERE guild_id = ? AND user_id = ? AND asset_id = ?', [g, u, a.id]))?.units ?? 0;
      const big = async (value) => {
        if (!(eco.confirmAbove > 0 && value >= eco.confirmAbove)) return true;
        return confirm(interaction, embeds.warn('Confirmer l\'opération', `Montant estimé : ${money(eco, Math.round(value))}.`));
      };

      if (sub === 'list') {
        const assets = await ctx.market.list(g, type);
        const lines = assets.map((a) => `**${a.symbol}** · ${a.name}\n> ${icons.money} ${price(a.price)} ${eco.currencySymbol} · ${change(a.day_open, a.price)}${a.status === 'halted' ? ' · ⏸️' : ''}`);
        return send(interaction, { embeds: [embeds.info(isStock ? `${icons.up} Bourse` : '🪙 Marché crypto', lines.join('\n') || 'Aucun actif.')
          .setFooter({ text: `Variation depuis l'ouverture (24 h) · /${name} info <symbole>` })] });
      }

      if (sub === 'info' || sub === 'chart') {
        const a = await ctx.market.get(g, sym(), { type });
        if (sub === 'info') {
          const st = await ctx.market.stats(g, a.id, type);
          const e = embeds.gold(`${a.symbol} · ${a.name}`, a.description || '_Pas de description._')
            .addFields(
              { name: 'Cours', value: `${price(a.price)} ${eco.currencySymbol}`, inline: true },
              { name: 'Variation 24 h', value: change(a.day_open, a.price), inline: true },
              { name: 'Statut', value: STATUS[a.status], inline: true },
              { name: '24 h : bas / haut', value: `${price(st.low24)} / ${price(st.high24)}`, inline: true },
              { name: 'Record', value: price(a.ath), inline: true },
              { name: 'Volume 24 h', value: `${money(eco, st.volume24)} (${st.trades24} ordres)`, inline: true },
              { name: 'Capitalisation', value: money(eco, Math.round(st.marketCap)), inline: true },
              { name: isStock ? 'Actions émises' : 'Offre totale', value: ctx.market.unitsLabel(a, a.total_units), inline: true },
              { name: 'Disponibles / détenues', value: `${ctx.market.unitsLabel(a, a.float_units)} / ${ctx.market.unitsLabel(a, st.circulating)}`, inline: true },
              { name: 'Volatilité', value: `${pct(a.volatility_pct)} / jour`, inline: true },
              { name: 'Actionnaires', value: String(st.holders), inline: true },
            );
          if (isStock) e.addFields({ name: 'Dividende', value: a.dividend_yield_pct ? `${pct(a.dividend_yield_pct)} tous les ${a.dividend_interval_h} h (trésorerie ${money(eco, a.treasury)})` : 'Aucun', inline: false }, { name: 'Secteur', value: a.sector || '—', inline: true });
          if (a.logo_url) e.setThumbnail(a.logo_url);
          const held = await getHeld(a);
          if (held) e.addFields({ name: 'Ta position', value: `${ctx.market.unitsLabel(a, held)} ≈ ${money(eco, Math.floor(ctx.market.valueOf(held, a.price, a)))}`, inline: false });
          return send(interaction, { embeds: [e] });
        }
        const key = interaction.options.getString('period') ?? '24h';
        const { points } = await ctx.market.chartPoints(g, a.id, PERIODS[key], type);
        const lo = Math.min(...points); const hi = Math.max(...points);
        const file = new AttachmentBuilder(lineChartPng(downsample(points, 140)), { name: 'chart.png' });
        const e = embeds.info(`${a.symbol} · ${a.name} — ${key}`)
          .addFields({ name: 'Cours', value: `${price(a.price)} ${eco.currencySymbol}`, inline: true }, { name: `Variation ${key}`, value: change(points[0], a.price), inline: true },
            { name: 'Bas / haut', value: `${price(lo)} / ${price(hi)}`, inline: true })
          .setImage('attachment://chart.png');
        return send(interaction, { embeds: [e], files: [file] });
      }

      if (sub === 'buy' || sub === 'spend') {
        const a = await ctx.market.tradable(g, sym(), type);
        let r;
        if (sub === 'spend') {
          const acc = await ctx.accounts.getAccount(g, u);
          const budget = parseAmount(interaction.options.getString('amount', true), { all: acc.wallet });
          if (!(await big(budget))) return undefined;
          r = await ctx.market.buyWithBudget(g, u, a.id, budget, { type });
        } else {
          const units = ctx.market.parseUnits(interaction.options.getString('quantity', true), a);
          if (!(await big(ctx.market.valueOf(units, a.price, a)))) return undefined;
          r = await ctx.market.buy(g, u, a.id, units, { type });
        }
        return send(interaction, { embeds: [embeds.success('Achat exécuté', `${ctx.market.unitsLabel(a, r.units)} **${a.symbol}** à ${price(r.price)} ${eco.currencySymbol}.`)
          .addFields({ name: 'Montant', value: money(eco, r.value), inline: true }, { name: 'Frais', value: money(eco, r.fee), inline: true }, { name: 'Total débité', value: money(eco, r.total), inline: true })] });
      }

      if (sub === 'sell') {
        const a = await ctx.market.tradable(g, sym(), type);
        const units = ctx.market.parseUnits(interaction.options.getString('quantity', true), a, { all: await getHeld(a) });
        if (!(await big(ctx.market.valueOf(units, a.price, a)))) return undefined;
        const r = await ctx.market.sell(g, u, a.id, units, { type });
        return send(interaction, { embeds: [embeds.success('Vente exécutée', `${ctx.market.unitsLabel(a, r.units)} **${a.symbol}** à ${price(r.price)} ${eco.currencySymbol}.`)
          .addFields({ name: 'Frais', value: money(eco, r.fee), inline: true }, { name: 'Reçu', value: money(eco, r.net), inline: true },
            { name: r.pnl >= 0 ? 'Plus-value' : 'Moins-value', value: `${r.pnl >= 0 ? '+' : '−'}${money(eco, Math.abs(r.pnl))}`, inline: true })] });
      }

      if (sub === 'order-buy' || sub === 'order-sell') {
        const side = sub === 'order-buy' ? 'buy' : 'sell';
        const a = await ctx.market.tradable(g, sym(), type);
        const units = ctx.market.parseUnits(interaction.options.getString('quantity', true), a, { all: side === 'sell' ? await getHeld(a) : null });
        const o = await ctx.market.placeOrder(g, u, a.id, side, units, interaction.options.getNumber('limit', true), { type });
        return send(interaction, { embeds: [embeds.success('Ordre enregistré', `#${o.id} · ${side === 'buy' ? 'Achat' : 'Vente'} de ${ctx.market.unitsLabel(a, units)} **${a.symbol}** à ${price(o.limit)} ${eco.currencySymbol} ou mieux.`)
          .addFields({ name: side === 'buy' ? 'Fonds réservés' : 'Titres réservés', value: side === 'buy' ? money(eco, o.reserved) : ctx.market.unitsLabel(a, units), inline: true }, { name: 'Expire', value: ts(o.expiresAt), inline: true })] });
      }

      if (sub === 'orders') {
        const orders = await ctx.market.openOrders(g, u, type);
        const lines = orders.map((o) => `**#${o.id}** ${o.side === 'buy' ? '🟢 Achat' : '🔴 Vente'} ${ctx.market.unitsLabel(o, o.units)} **${o.symbol}** @ ${price(o.limit_price)} (cours ${price(o.price)}) · expire ${ts(o.expires_at)}`);
        return send(interaction, { embeds: [embeds.info('Ordres ouverts', lines.join('\n') || 'Aucun ordre ouvert.')] });
      }

      if (sub === 'order-cancel') {
        const o = await ctx.market.cancelOrder(g, u, interaction.options.getInteger('id', true));
        return send(interaction, { embeds: [embeds.success('Ordre annulé', `Ordre #${o.id} annulé : ${o.side === 'buy' ? `${moneyPlain(eco, o.reserved)} restitués` : 'titres restitués'}.`)] });
      }

      if (sub === 'history') {
        return paginate(interaction, async (page) => {
          const h = await ctx.market.trades(g, u, { page, size: 10, type });
          const lines = h.rows.map((t) => `${ts(t.created_at, 'd')} ${t.side === 'buy' ? '🟢' : '🔴'} ${ctx.market.unitsLabel(t, t.units)} **${t.symbol}** @ ${price(t.price)} → ${money(eco, t.value)}${t.side === 'sell' ? ` (${t.pnl >= 0 ? '+' : '−'}${Math.abs(t.pnl)})` : ''}${t.via !== 'market' ? ` _${t.via}_` : ''}`);
          return { pages: h.pages, embed: embeds.info('Historique de trading', lines.join('\n') || 'Aucune transaction.').setFooter({ text: `Page ${page + 1}/${h.pages}` }) };
        }, { ephemeral: true });
      }

      if (sub === 'top') {
        return paginate(interaction, async (page) => {
          const t = await ctx.market.traders(g, type, { page, size: 10 });
          const lines = t.rows.map((r, i) => `${MEDALS[page * 10 + i] ?? `**${page * 10 + i + 1}.**`} <@${r.user_id}> — ${r.total >= 0 ? '+' : '−'}${money(eco, Math.abs(r.total))} _(réalisé ${r.pnl}, latent ${r.unrealized}${isStock ? `, dividendes ${r.dividends}` : ''})_`);
          return { pages: t.pages, embed: embeds.gold(`${icons.trophy} ${isStock ? 'Meilleurs investisseurs' : 'Meilleurs traders'}`, lines.join('\n') || 'Personne n\'a encore tradé.').setFooter({ text: `Page ${page + 1}/${t.pages} · gains nets (réalisés + latents)` }) };
        });
      }

      // events
      const ev = await ctx.market.activeEvents(g);
      const lines = ev.map((e) => `${e.total_pct < 0 ? '📉' : '📈'} **${e.name}** — ${e.total_pct > 0 ? '+' : ''}${e.total_pct} % sur ${e.scope === 'all' ? 'tout le marché' : e.scope === 'asset' ? e.symbol : e.scope === 'stock' ? 'les actions' : 'les cryptos'}, fin ${ts(e.ends_at)}`);
      return send(interaction, { embeds: [embeds.info('Événements de marché', lines.join('\n') || 'Aucun événement en cours.')] });
    },
  };
};
