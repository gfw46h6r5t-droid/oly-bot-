'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const embeds = require('../../utils/embeds');
const { money, pct } = require('../../utils/format');
const { send, requireAdmin } = require('../../utils/discord');

const nbr = (n, d, min, max) => (o) => o.setName(n).setDescription(d).setRequired(false).setMinValue(min).setMaxValue(max);
const prop = (o) => o.setName('property').setDescription('Bien').setRequired(true).setAutocomplete(true);

module.exports = {
  module: 'admin',
  data: new SlashCommandBuilder().setName('admin-property').setDescription('Administration de l\'immobilier')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((s) => s.setName('create').setDescription('Crée un bien au catalogue')
      .addStringOption((o) => o.setName('kind').setDescription('Type').setRequired(true).addChoices({ name: 'Appartement', value: 'apartment' }, { name: 'Maison', value: 'house' }, { name: 'Boutique', value: 'shop' }, { name: 'Voiture', value: 'car' }))
      .addStringOption((o) => o.setName('name').setDescription('Nom').setRequired(true).setMaxLength(40))
      .addIntegerOption((o) => o.setName('price').setDescription('Prix').setRequired(true).setMinValue(1).setMaxValue(1e12))
      .addStringOption((o) => o.setName('emoji').setDescription('Émoji').setRequired(false).setMaxLength(8))
      .addStringOption((o) => o.setName('description').setDescription('Description').setRequired(false).setMaxLength(200))
      .addNumberOption(nbr('rent', 'Loyer (% de la valeur par jour)', 0, 20)).addNumberOption(nbr('upkeep', 'Entretien (% par jour)', 0, 20))
      .addNumberOption(nbr('drift', 'Tendance quotidienne (%)', -5, 5)).addNumberOption(nbr('volatility', 'Volatilité quotidienne (%)', 0, 20))
      .addIntegerOption((o) => o.setName('stock').setDescription('Nombre d\'exemplaires (vide = illimité)').setRequired(false).setMinValue(0).setMaxValue(1e6)))
    .addSubcommand((s) => s.setName('edit').setDescription('Modifie un bien').addIntegerOption(prop)
      .addIntegerOption((o) => o.setName('price').setDescription('Nouvelle valeur').setRequired(false).setMinValue(1).setMaxValue(1e12))
      .addNumberOption(nbr('rent', 'Loyer (% par jour)', 0, 20)).addNumberOption(nbr('upkeep', 'Entretien (% par jour)', 0, 20))
      .addNumberOption(nbr('drift', 'Tendance quotidienne (%)', -5, 5)).addNumberOption(nbr('volatility', 'Volatilité quotidienne (%)', 0, 20))
      .addIntegerOption((o) => o.setName('stock').setDescription('Exemplaires').setRequired(false).setMinValue(0).setMaxValue(1e6))
      .addBooleanOption((o) => o.setName('active').setDescription('Disponible à l\'achat').setRequired(false)))
    .addSubcommand((s) => s.setName('stats').setDescription('Statistiques du marché immobilier')),

  async autocomplete(interaction, ctx) {
    const q = String(interaction.options.getFocused() ?? '').toLowerCase();
    return (await ctx.property.list(interaction.guildId, null, { all: true })).filter((p) => p.name.toLowerCase().includes(q)).slice(0, 25)
      .map((p) => ({ name: `${p.emoji} ${p.name}${p.active ? '' : ' (retiré)'}`.slice(0, 100), value: p.id }));
  },

  async execute(interaction, ctx) {
    await requireAdmin(interaction, ctx);
    const g = interaction.guildId;
    const actor = interaction.user.id;
    const eco = await ctx.settings.eco(g);
    const o = interaction.options;
    const sub = o.getSubcommand();
    if (sub === 'create') {
      const p = await ctx.property.create(g, actor, { kind: o.getString('kind', true), name: o.getString('name', true), price: o.getInteger('price', true), emoji: o.getString('emoji'),
        description: o.getString('description'), rent: o.getNumber('rent'), upkeep: o.getNumber('upkeep'), drift: o.getNumber('drift'), vol: o.getNumber('volatility'), stock: o.getInteger('stock') });
      return send(interaction, { embeds: [embeds.success('Bien créé', `${p.emoji} **${p.name}** (n°${p.id}) · ${money(eco, p.price)} · loyer ${pct(p.rent_pct)}/j.`)] });
    }
    if (sub === 'edit') {
      const p = await ctx.property.edit(g, actor, o.getInteger('property', true), { price: o.getInteger('price'), rent: o.getNumber('rent'), upkeep: o.getNumber('upkeep'),
        drift: o.getNumber('drift'), vol: o.getNumber('volatility'), stock: o.getInteger('stock'), active: o.getBoolean('active') });
      return send(interaction, { embeds: [embeds.success('Bien modifié', `${p.emoji} **${p.name}** · ${money(eco, p.price)} · ${p.active ? 'disponible' : 'retiré de la vente'}.`)] });
    }
    const s = await ctx.property.stats(g);
    return send(interaction, { embeds: [embeds.info('📊 Immobilier', `${s.owned} bien(s) possédés par ${s.owners} membre(s) · valeur totale ${money(eco, s.value)}.`)] });
  },
};
