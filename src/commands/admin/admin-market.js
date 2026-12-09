'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const embeds = require('../../utils/embeds');
const { money, price, ts } = require('../../utils/format');
const { send, requireAdmin, ephemeral } = require('../../utils/discord');
const { confirm } = require('../../utils/confirm');
const { UserError } = require('../../utils/errors');

const sym = (o) => o.setName('symbol').setDescription('Symbole').setRequired(true).setAutocomplete(true);
const str = (n, d, max = 300) => (o) => o.setName(n).setDescription(d).setRequired(false).setMaxLength(max);
const nbr = (n, d, min = 0, max = 1e12) => (o) => o.setName(n).setDescription(d).setRequired(false).setMinValue(min).setMaxValue(max);

module.exports = {
  module: 'admin',
  data: new SlashCommandBuilder().setName('admin-market').setDescription('Administration de la bourse et des cryptos')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((s) => s.setName('stock-create').setDescription('Crée une entreprise fictive (non cotée)')
      .addStringOption((o) => o.setName('symbol').setDescription('Symbole (2-8 lettres)').setRequired(true).setMaxLength(8))
      .addStringOption((o) => o.setName('name').setDescription('Nom de l\'entreprise').setRequired(true).setMaxLength(40))
      .addIntegerOption((o) => o.setName('capital').setDescription('Capital (valorisation de départ)').setRequired(true).setMinValue(1000))
      .addIntegerOption((o) => o.setName('shares').setDescription('Nombre d\'actions').setRequired(true).setMinValue(100).setMaxValue(1e9))
      .addStringOption(str('description', 'Description')).addStringOption(str('logo', 'URL du logo (https://…)', 500)).addStringOption(str('sector', 'Secteur', 40))
      .addNumberOption(nbr('volatility', 'Volatilité journalière (%)', 0, 50)).addNumberOption(nbr('dividend_yield', 'Rendement du dividende (% par versement)', 0, 20))
      .addNumberOption(nbr('profit_margin', 'Marge bénéficiaire simulée (%)', 0, 20)))
    .addSubcommand((s) => s.setName('stock-ipo').setDescription('Introduit une entreprise en bourse')
      .addStringOption(sym).addNumberOption(nbr('float_pct', 'Part des actions mises en vente (%, 30 par défaut)', 1, 100)).addNumberOption(nbr('price', 'Prix d\'introduction (par défaut capital / actions)', 0.01, 1e9)))
    .addSubcommand((s) => s.setName('crypto-create').setDescription('Crée une cryptomonnaie personnalisée')
      .addStringOption((o) => o.setName('symbol').setDescription('Symbole (2-8 lettres)').setRequired(true).setMaxLength(8))
      .addStringOption((o) => o.setName('name').setDescription('Nom').setRequired(true).setMaxLength(40))
      .addNumberOption((o) => o.setName('price').setDescription('Prix de départ').setRequired(true).setMinValue(0.000001))
      .addNumberOption((o) => o.setName('supply').setDescription('Offre totale (en unités entières)').setRequired(true).setMinValue(1).setMaxValue(9e9))
      .addNumberOption(nbr('volatility', 'Volatilité journalière (%)', 0, 80)).addNumberOption(nbr('drift', 'Tendance journalière (%)', -50, 50))
      .addNumberOption(nbr('liquidity', 'Liquidité (profondeur du marché)', 1000, 1e13)).addStringOption(str('description', 'Description')).addStringOption(str('logo', 'URL du logo', 500)))
    .addSubcommand((s) => s.setName('asset-edit').setDescription('Modifie les caractéristiques d\'un actif').addStringOption(sym)
      .addStringOption(str('name', 'Nom', 40)).addStringOption(str('description', 'Description')).addStringOption(str('logo', 'URL du logo', 500)).addStringOption(str('sector', 'Secteur', 40))
      .addNumberOption(nbr('volatility', 'Volatilité journalière (%)', 0, 80)).addNumberOption(nbr('drift', 'Tendance journalière (%)', -50, 50))
      .addNumberOption(nbr('liquidity', 'Liquidité', 1000, 1e13)).addNumberOption(nbr('dividend_yield', 'Rendement du dividende (%)', 0, 20))
      .addIntegerOption((o) => o.setName('dividend_hours').setDescription('Intervalle des dividendes (heures)').setRequired(false).setMinValue(1).setMaxValue(720))
      .addNumberOption(nbr('profit_margin', 'Marge bénéficiaire simulée (%)', 0, 20)).addNumberOption(nbr('anchor', 'Prix d\'équilibre à long terme', 0.000001, 1e12)))
    .addSubcommand((s) => s.setName('price-set').setDescription('Fixe manuellement le cours (manipulation admin)').addStringOption(sym)
      .addNumberOption((o) => o.setName('price').setDescription('Nouveau cours').setRequired(true).setMinValue(0.000001)))
    .addSubcommand((s) => s.setName('asset-halt').setDescription('Suspend la cotation').addStringOption(sym))
    .addSubcommand((s) => s.setName('asset-resume').setDescription('Reprend la cotation').addStringOption(sym))
    .addSubcommand((s) => s.setName('asset-bankrupt').setDescription('Déclare la faillite (positions perdues)').addStringOption(sym))
    .addSubcommand((s) => s.setName('asset-delist').setDescription('Retire un actif (porteurs remboursés au dernier cours)').addStringOption(sym))
    .addSubcommand((s) => s.setName('event-start').setDescription('Déclenche un krach, un bull run…')
      .addStringOption((o) => o.setName('kind').setDescription('Type d\'événement').setRequired(true).addChoices({ name: '📉 Krach', value: 'crash' }, { name: '📈 Bull run', value: 'bull' }, { name: '✏️ Personnalisé (signe libre)', value: 'custom' }))
      .addNumberOption((o) => o.setName('magnitude').setDescription('Amplitude en % (krach/bull : valeur positive)').setRequired(true).setMinValue(-90).setMaxValue(500))
      .addNumberOption((o) => o.setName('hours').setDescription('Durée en heures').setRequired(true).setMinValue(0.25).setMaxValue(720))
      .addStringOption((o) => o.setName('scope').setDescription('Cible (tout le marché par défaut)').setRequired(false).addChoices({ name: 'Tout le marché', value: 'all' }, { name: 'Actions', value: 'stock' }, { name: 'Cryptos', value: 'crypto' }, { name: 'Un actif', value: 'asset' }))
      .addStringOption((o) => o.setName('symbol').setDescription('Symbole (si cible = un actif)').setRequired(false).setAutocomplete(true))
      .addStringOption(str('name', 'Nom de l\'événement', 60)))
    .addSubcommand((s) => s.setName('event-list').setDescription('Événements en cours'))
    .addSubcommand((s) => s.setName('event-end').setDescription('Termine un événement')
      .addIntegerOption((o) => o.setName('id').setDescription('Numéro').setRequired(true).setMinValue(1))),

  async autocomplete(interaction, ctx) {
    await requireAdmin(interaction, ctx);
    const q = interaction.options.getFocused().toLowerCase();
    const all = [...(await ctx.market.list(interaction.guildId, 'stock', { includePrivate: true })), ...(await ctx.market.list(interaction.guildId, 'crypto', { includePrivate: true }))];
    return all.filter((a) => `${a.symbol} ${a.name}`.toLowerCase().includes(q)).map((a) => ({ name: `${a.symbol} — ${a.name}`.slice(0, 100), value: a.symbol }));
  },

  async execute(interaction, ctx) {
    await requireAdmin(interaction, ctx);
    const g = interaction.guildId;
    const actor = interaction.user.id;
    const eco = await ctx.settings.eco(g);
    const o = interaction.options;
    const sub = o.getSubcommand();
    const ok = (title, text) => send(interaction, ephemeral({ embeds: [embeds.success(title, text)] }));
    const opt = (k, kind = 'getNumber') => { const v = o[kind](k); return v === null ? undefined : v; };

    switch (sub) {
      case 'stock-create': {
        const a = await ctx.market.createStock(g, actor, { symbol: o.getString('symbol', true), name: o.getString('name', true), capital: o.getInteger('capital', true), shares: o.getInteger('shares', true),
          description: opt('description', 'getString'), logoUrl: opt('logo', 'getString'), sector: opt('sector', 'getString'), volatility: opt('volatility'), dividendYield: opt('dividend_yield'), profitMargin: opt('profit_margin') });
        return ok('Entreprise créée', `**${a.symbol}** · ${a.name} — prix d'introduction ${price(a.price)} ${eco.currencySymbol}.\nElle n'est pas encore cotée : utilise \`/admin-market stock-ipo\`.`);
      }
      case 'stock-ipo': {
        const r = await ctx.market.ipo(g, actor, o.getString('symbol', true), { floatPct: o.getNumber('float_pct') ?? 30, price: o.getNumber('price') });
        return ok('Introduction en bourse', `**${r.asset.symbol}** est cotée à ${price(r.price)} ${eco.currencySymbol} (${r.floatUnits} actions en vente).`);
      }
      case 'crypto-create': {
        const a = await ctx.market.createCrypto(g, actor, { symbol: o.getString('symbol', true), name: o.getString('name', true), price: o.getNumber('price', true), supply: o.getNumber('supply', true),
          volatility: opt('volatility'), drift: opt('drift'), liquidity: opt('liquidity'), description: opt('description', 'getString'), logoUrl: opt('logo', 'getString') });
        return ok('Cryptomonnaie créée', `**${a.symbol}** · ${a.name} à ${price(a.price)} ${eco.currencySymbol}.`);
      }
      case 'asset-edit': {
        const changes = { name: opt('name', 'getString'), description: opt('description', 'getString'), logoUrl: opt('logo', 'getString'), sector: opt('sector', 'getString'), volatility: opt('volatility'), drift: opt('drift'),
          liquidity: opt('liquidity'), dividendYield: opt('dividend_yield'), dividendInterval: opt('dividend_hours', 'getInteger'), profitMargin: opt('profit_margin'), anchor: opt('anchor') };
        for (const k of Object.keys(changes)) if (changes[k] === undefined) delete changes[k];
        if (!Object.keys(changes).length) throw new UserError('Indique au moins une modification.');
        const a = await ctx.market.edit(g, actor, o.getString('symbol', true), changes);
        return ok('Actif modifié', `**${a.symbol}** mis à jour (${Object.keys(changes).join(', ')}).`);
      }
      case 'price-set': {
        const r = await ctx.market.adminSetPrice(g, actor, o.getString('symbol', true), o.getNumber('price', true));
        return ok('Cours modifié', `**${r.asset.symbol}** : ${price(r.from)} → ${price(r.to)} ${eco.currencySymbol}.`);
      }
      case 'asset-halt': { const a = await ctx.market.setStatus(g, actor, o.getString('symbol', true), 'halted'); return ok('Cotation suspendue', `**${a.symbol}** n'est plus échangeable.`); }
      case 'asset-resume': { const a = await ctx.market.setStatus(g, actor, o.getString('symbol', true), 'listed'); return ok('Cotation reprise', `**${a.symbol}** est de nouveau échangeable.`); }
      case 'asset-bankrupt': {
        const a = await ctx.market.get(g, o.getString('symbol', true));
        if (!(await confirm(interaction, embeds.warn('Déclarer la faillite ?', `Tous les porteurs de **${a.symbol}** perdent leurs positions. Irréversible.`), { label: 'Faillite', danger: true }))) return undefined;
        const r = await ctx.market.bankrupt(g, actor, a.id);
        return ok('Faillite déclarée', `**${a.symbol}** : ${r.holders} porteur(s) ruiné(s).`);
      }
      case 'asset-delist': {
        const a = await ctx.market.get(g, o.getString('symbol', true));
        if (!(await confirm(interaction, embeds.warn('Retirer cet actif ?', `**${a.symbol}** disparaît ; les porteurs sont remboursés au dernier cours.`), { label: 'Retirer', danger: true }))) return undefined;
        const r = await ctx.market.delist(g, actor, a.id);
        return ok('Actif retiré', `**${a.symbol}** supprimé, ${money(eco, r.paid)} reversés aux porteurs.`);
      }
      case 'event-start': {
        const kind = o.getString('kind', true);
        const mag = o.getNumber('magnitude', true);
        const total = kind === 'crash' ? -Math.abs(mag) : kind === 'bull' ? Math.abs(mag) : mag;
        const scope = o.getString('scope') ?? 'all';
        if (scope === 'asset' && !o.getString('symbol')) throw new UserError('Précise le symbole de l\'actif visé.');
        const e = await ctx.market.startEvent(g, actor, { name: o.getString('name') ?? (kind === 'crash' ? 'Krach boursier' : kind === 'bull' ? 'Bull run' : 'Événement de marché'), kind, scope, symbol: o.getString('symbol'), totalPct: total, durationH: o.getNumber('hours', true) });
        return ok('Événement lancé', `**${e.name}** : ${total > 0 ? '+' : ''}${total} % d'ici ${ts(e.ends_at)} (n°${e.id}).`);
      }
      case 'event-list': {
        const ev = await ctx.market.activeEvents(g);
        return send(interaction, ephemeral({ embeds: [embeds.info('Événements en cours', ev.map((e) => `**#${e.id}** ${e.name} — ${e.total_pct > 0 ? '+' : ''}${e.total_pct} % · ${e.scope}${e.symbol ? ` ${e.symbol}` : ''} · fin ${ts(e.ends_at)}`).join('\n') || 'Aucun.')] }));
      }
      case 'event-end': { await ctx.market.endEvent(g, actor, o.getInteger('id', true)); return ok('Événement terminé', 'Il n\'influence plus les cours.'); }
      default: throw new UserError('Sous-commande inconnue.');
    }
  },
};
