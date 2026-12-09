'use strict';
const { SlashCommandBuilder } = require('discord.js');
const embeds = require('../../utils/embeds');
const { icons } = require('../../config/theme');
const { money, price, ts } = require('../../utils/format');
const { send } = require('../../utils/discord');

module.exports = {
  module: 'economy',
  data: new SlashCommandBuilder().setName('portfolio').setDescription('Ton portefeuille boursier et crypto'),
  async execute(interaction, ctx) {
    const g = interaction.guildId;
    const eco = await ctx.settings.eco(g);
    const cfg = await ctx.settings.get(g);
    const pf = await ctx.market.portfolio(g, interaction.user.id);
    const allowed = (a) => (a.type === 'stock' ? cfg.modules.stocks : cfg.modules.crypto) !== false;
    const line = (p) => `**${p.asset.symbol}** ×${p.label} · ${money(eco, p.value)} · ${p.pnl >= 0 ? '🟢 +' : '🔴 −'}${Math.abs(p.pnl)} (${p.pnlPct >= 0 ? '+' : ''}${p.pnlPct.toFixed(1).replace('.', ',')} %)`;
    const section = (type) => pf.positions.filter((p) => p.asset.type === type && allowed(p.asset)).map(line).join('\n');
    const stocks = section('stock'); const crypto = section('crypto');
    const shown = pf.positions.filter((p) => allowed(p.asset));
    const value = shown.reduce((s, p) => s + p.value, 0);
    const cost = shown.reduce((s, p) => s + p.cost, 0);
    const e = embeds.info(`${icons.up} Portefeuille`, shown.length ? '' : 'Tu ne possèdes encore aucun actif. Essaie `/stocks list` ou `/crypto list`.');
    if (stocks) e.addFields({ name: '📈 Actions', value: stocks.slice(0, 1024) });
    if (crypto) e.addFields({ name: '🪙 Cryptos', value: crypto.slice(0, 1024) });
    if (shown.length) {
      e.addFields({ name: 'Valeur', value: money(eco, value), inline: true }, { name: 'Investi', value: money(eco, cost), inline: true },
        { name: 'Plus-value latente', value: `${value - cost >= 0 ? '+' : '−'}${money(eco, Math.abs(value - cost))}`, inline: true });
    }
    const orders = pf.orders.filter((o) => allowed(o));
    if (orders.length) e.addFields({ name: 'Ordres ouverts', value: orders.slice(0, 8).map((o) => `#${o.id} ${o.side === 'buy' ? '🟢' : '🔴'} ${o.symbol} @ ${price(o.limit_price)} · ${ts(o.expires_at)}`).join('\n') });
    await send(interaction, { embeds: [e] });
  },
};
