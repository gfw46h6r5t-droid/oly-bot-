'use strict';
const { SlashCommandBuilder } = require('discord.js');
const embeds = require('../../utils/embeds');
const { icons } = require('../../config/theme');
const { money, num } = require('../../utils/format');
const { send, tryRoles } = require('../../utils/discord');
const { confirm } = require('../../utils/confirm');
const { itemAutocomplete } = require('./_helpers');

const item = (o) => o.setName('item').setDescription('Nom de l\'objet').setRequired(true).setAutocomplete(true);
const qty = (o) => o.setName('quantity').setDescription('Quantité (1 par défaut)').setRequired(false).setMinValue(1).setMaxValue(100);

module.exports = {
  module: 'economy',
  data: new SlashCommandBuilder().setName('shop').setDescription('Boutique du serveur')
    .addSubcommand((s) => s.setName('list').setDescription('Affiche les objets en vente'))
    .addSubcommand((s) => s.setName('buy').setDescription('Achète un objet').addStringOption(item).addIntegerOption(qty))
    .addSubcommand((s) => s.setName('sell').setDescription('Revends un objet').addStringOption(item).addIntegerOption(qty)),
  autocomplete: itemAutocomplete,
  async execute(interaction, ctx) {
    const g = interaction.guildId;
    const u = interaction.user.id;
    const eco = await ctx.settings.eco(g);
    const sub = interaction.options.getSubcommand();

    if (sub === 'list') {
      const { items, index } = await ctx.shop.list(g);
      const lines = items.map((i) => `${i.emoji} **${i.name}** — ${money(eco, i.price)}${i.stock !== null ? ` · stock : ${i.stock}` : ''}${i.role_id ? ` · donne <@&${i.role_id}>` : ''}\n> ${i.description || '—'}`);
      const e = embeds.info(`${icons.shop} Boutique`, lines.join('\n') || 'La boutique est vide.');
      if (index !== 1) e.setFooter({ text: `Indice d'inflation : ×${index}` });
      return send(interaction, { embeds: [e] });
    }

    const name = interaction.options.getString('item', true);
    const quantity = interaction.options.getInteger('quantity') ?? 1;

    if (sub === 'buy') {
      const found = await ctx.shop.find(g, name);
      if (found) {
        const total = ctx.inflation.scale(found.price, await ctx.inflation.getIndex(g)) * quantity;
        if (eco.confirmAbove > 0 && total >= eco.confirmAbove) {
          const ok = await confirm(interaction, embeds.warn('Confirmer l\'achat', `${quantity}× ${found.emoji} **${found.name}** pour ${money(eco, total)} ?`));
          if (!ok) return undefined;
        }
      }
      const r = await ctx.shop.buy(g, u, name, quantity);
      const e = embeds.success('Achat effectué', `${quantity}× ${r.item.emoji} **${r.item.name}** pour ${money(eco, r.cost)}.`);
      if (r.item.role_id) {
        const res = await tryRoles(interaction.guild, u, [r.item.role_id], 'add');
        e.addFields({ name: 'Rôle', value: res.done ? `<@&${r.item.role_id}> attribué` : '⚠️ Rôle non attribué (permissions du bot ?). Préviens un administrateur.' });
      }
      return send(interaction, { embeds: [e] });
    }

    const r = await ctx.shop.sell(g, u, name, quantity);
    if (r.remaining === 0 && r.item.role_id) await tryRoles(interaction.guild, u, [r.item.role_id], 'remove');
    return send(interaction, { embeds: [embeds.success('Vente effectuée', `${quantity}× ${r.item.emoji} **${r.item.name}** revendus pour ${money(eco, r.gain)} (${num(r.unit)} l'unité).`)] });
  },
};
