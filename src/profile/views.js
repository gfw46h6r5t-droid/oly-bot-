'use strict';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, AttachmentBuilder } = require('discord.js');
const embeds = require('../utils/embeds');
const render = require('../render');
const { compact } = require('../render/statsScenes');
const { SHARE_COLORS, RED } = require('../render/profileScenes');
const { txLabel } = require('../economy/txLabels');

const VIEWS = {
  main: { label: 'Vue générale', emoji: '👤', desc: 'Fortune, niveau, évolution de l\'argent' },
  portfolio: { label: 'Actions et crypto', emoji: '📈', desc: 'Positions, valeur, plus ou moins-values' },
  assets: { label: 'Patrimoine', emoji: '🏠', desc: 'Immobilier, véhicules, entreprises, objets' },
  history: { label: 'Historique financier', emoji: '🧾', desc: 'Dernières transactions' },
};
const GREEN = '#3ba55d';
const DATE = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
const signed = (n) => `${n >= 0 ? '+' : '−'}${compact(Math.abs(n))}`;
const pct = (n) => `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(1).replace('.', ',')} %`;
const TITLES = [[100, 'Légende'], [50, 'Maître'], [25, 'Expert'], [10, 'Habitué'], [0, 'Débutant']];

function components(view, userId) {
  const menu = new StringSelectMenuBuilder().setCustomId(`prof:${view}:${userId}:s`).setPlaceholder('Choisis une partie du profil…')
    .addOptions(Object.entries(VIEWS).map(([k, v]) => ({ label: v.label, value: k, emoji: v.emoji, description: v.desc, default: k === view })));
  const refresh = new ButtonBuilder().setCustomId(`prof:${view}:${userId}:r`).setLabel('Actualiser').setEmoji('🔄').setStyle(ButtonStyle.Secondary);
  return [new ActionRowBuilder().addComponents(menu), new ActionRowBuilder().addComponents(refresh)];
}

async function who(guild, userId) {
  const member = guild.members?.cache?.get?.(userId) ?? await guild.members?.fetch?.(userId).catch(() => null);
  const user = member?.user ?? await guild.client?.users?.fetch?.(userId).catch(() => null);
  const displayName = member?.displayName ?? user?.globalName ?? user?.username ?? 'Ancien membre';
  return { member, user, displayName, handle: user?.username && user.username !== displayName ? user.username : null };
}

async function mainData(ctx, guild, userId) {
  const o = await ctx.profile.overview(guild.id, userId);
  const { nw, eco, level } = o;
  const sym = eco.currencyName;
  const title = TITLES.find(([l]) => level.level >= l)[1];
  const job = o.job ? `${o.job.name}` : o.employer ? `Employé chez ${o.employer.name}` : 'Sans emploi';
  return {
    raw: o,
    subtitle: `${title} · ${job}${o.bankrupt ? ' · en faillite' : ''}`,
    totalLabel: `${compact(nw.total)} ${sym}`.slice(0, 26),
    rankLabel: o.nwRank ? `#${o.nwRank.rank} sur ${o.nwRank.of}` : `#${o.rank}`,
    tiles: [
      { label: 'Argent liquide', value: compact(nw.wallet), sub: sym, color: '#f0b232' },
      { label: 'Banque', value: compact(nw.bank), sub: sym, color: '#5865f2' },
      { label: 'Actions', value: compact(nw.stocks + nw.orders), sub: nw.orders ? `dont ${compact(nw.orders)} en ordres` : null, color: GREEN },
      { label: 'Cryptomonnaies', value: compact(nw.crypto), color: '#eb459e' },
      { label: 'Immobilier', value: compact(nw.realEstate), sub: `${nw.propertyCount} bien(s) et véhicule(s)`, color: '#00a8fc' },
      { label: 'Véhicules', value: compact(nw.cars), color: '#00a8fc' },
      { label: 'Entreprises', value: compact(nw.companies), sub: o.companies.length ? o.companies.map((c) => c.name).join(', ').slice(0, 40) : 'aucune', color: '#a855f7' },
      { label: 'Dette', value: nw.debt ? `−${compact(nw.debt)}` : 'Aucune', valueColor: nw.debt ? RED : GREEN, color: RED },
    ],
    shares: [
      ['Liquide', nw.wallet], ['Banque', nw.bank], ['Actions', nw.stocks + nw.orders], ['Crypto', nw.crypto],
      ['Immobilier', nw.realEstate + nw.cars], ['Entreprises', nw.companies], ['Objets', nw.items],
    ].map(([label, value], i) => ({ label, value, color: SHARE_COLORS[i] })),
    level,
    series: o.series,
    flowsLabel: `30 j : ${signed(o.flows.income)} · ${signed(-o.flows.spent)}`,
    footerLeft: `Casino : ${compact(o.casino.games)} parties (${signed(o.casino.net)}) · ${o.acc.works_count} missions de travail`,
  };
}

async function portfolioData(ctx, guild, userId) {
  const pf = await ctx.profile.portfolio(guild.id, userId);
  const rows = (type) => pf.positions.filter((x) => x.asset.type === type).sort((a, b) => b.value - a.value).slice(0, 8).map((x) => ({
    tag: x.asset.symbol, tagColor: type === 'stock' ? '#2d7d46' : '#9c2f6a', left: x.asset.name, sub: x.label,
    extra: x.cost ? pct(x.pnlPct) : '', extraColor: x.pnl >= 0 ? GREEN : RED, right: compact(x.value),
  }));
  const stock = pf.positions.filter((x) => x.asset.type === 'stock');
  const crypto = pf.positions.filter((x) => x.asset.type === 'crypto');
  const sum = (a, k) => a.reduce((s, x) => s + x[k], 0);
  const pnl = sum(pf.positions, 'pnl');
  return {
    subtitle: 'Actions et crypto',
    badges: [['Valeur totale', compact(pf.value)], ['Plus-value latente', signed(pnl)]],
    sections: [
      { title: 'Actions', icon: 'chart', right: stock.length ? `${compact(sum(stock, 'value'))} · ${signed(sum(stock, 'pnl'))}` : '', rows: rows('stock'), empty: 'Aucune action. Voir /stocks' },
      { title: 'Cryptomonnaies', icon: 'coin', right: crypto.length ? `${compact(sum(crypto, 'value'))} · ${signed(sum(crypto, 'pnl'))}` : '', rows: rows('crypto'), empty: 'Aucune crypto. Voir /crypto' },
    ],
    footerLeft: pf.orders.length ? `${pf.orders.length} ordre(s) en attente · ${compact(pf.reserved)} réservés` : 'Aucun ordre en attente',
  };
}

const KIND = { house: 'Maison', apartment: 'Appart.', shop: 'Commerce', car: 'Véhicule' };
async function assetsData(ctx, guild, userId) {
  const a = await ctx.profile.assets(guild.id, userId);
  return {
    subtitle: 'Patrimoine',
    badges: [['Biens', compact(a.props.value)], ['Loyers par jour', `+${compact(a.props.perDay)}`]],
    sections: [
      { title: 'Immobilier et véhicules', icon: 'people', right: a.props.items.length ? `${a.props.items.length} bien(s)` : '', empty: 'Aucun bien. Voir /property catalog',
        rows: a.props.items.slice(0, 8).map((i) => ({ tag: KIND[i.property.kind] ?? i.property.kind, left: i.property.name, sub: i.perDay ? `+${compact(i.perDay)} / jour` : '', extra: signed(i.pnl), extraColor: i.pnl >= 0 ? GREEN : RED, right: compact(i.value) })) },
      { title: 'Entreprises', icon: 'trophy', empty: 'Aucune entreprise. Voir /company create',
        rows: a.companies.map((c) => ({ tag: 'Entreprise', tagColor: '#5b3a8c', left: c.name, sub: `${c.staff} employé(s)`, right: compact(c.treasury) })) },
      { title: 'Objets', icon: 'emoji', right: a.inv.items.length ? compact(a.inv.value) : '', empty: 'Aucun objet. Voir /shop',
        rows: a.inv.items.slice(0, 5).map((i) => ({ left: i.name, sub: `× ${i.quantity}`, right: compact(i.unit * i.quantity) })) },
    ],
  };
}

async function historyData(ctx, guild, userId) {
  const h = await ctx.profile.history(guild.id, userId, 12);
  return {
    subtitle: 'Historique financier',
    badges: [['Transactions', compact(h.total)]],
    sections: [{
      title: 'Dernières transactions', icon: 'msg', empty: 'Aucune transaction',
      rows: h.rows.map((t) => {
        const d = t.wallet_delta + t.bank_delta;
        return { left: txLabel(t.type), sub: DATE.format(new Date(t.created_at)).replace(',', ''), extra: `solde ${compact(t.wallet_after + t.bank_after)}`, right: d === 0 ? '±0' : signed(d), rightColor: d > 0 ? GREEN : d < 0 ? RED : '#b5bac1' };
      }),
    }],
  };
}

function fallback(view, w, d) {
  const e = embeds.info(`${VIEWS[view].emoji} ${w.displayName} · ${VIEWS[view].label}`);
  if (view === 'main') {
    e.setDescription(`${d.subtitle}\nFortune totale : **${d.totalLabel}** (${d.rankLabel})`)
      .addFields(...d.tiles.map((t) => ({ name: t.label, value: `**${t.value}**${t.sub ? `\n${t.sub}` : ''}`, inline: true })),
        { name: `Niveau ${d.level.level}`, value: `${d.level.into} / ${d.level.need} XP`, inline: true });
  } else {
    if (d.badges?.length) e.setDescription(d.badges.map(([k, v]) => `${k} : **${v}**`).join(' · '));
    for (const s of d.sections) {
      e.addFields({ name: s.title, value: (s.rows.length ? s.rows.map((r) => `${r.tag ? `\`${r.tag}\` ` : ''}${r.left}${r.sub ? ` · ${r.sub}` : ''} — **${r.right}**${r.extra ? ` (${r.extra})` : ''}`).join('\n') : s.empty).slice(0, 1024) });
    }
  }
  if (w.user?.displayAvatarURL) e.setThumbnail(w.user.displayAvatarURL());
  return e;
}

/** Message du profil (image ou texte, menu, bouton). */
async function build(ctx, guild, { view, userId }) {
  const w = await who(guild, userId);
  const d = await ({ main: mainData, portfolio: portfolioData, assets: assetsData, history: historyData }[view])(ctx, guild, userId);
  const comps = components(view, userId);
  const cfg = await ctx.settings.get(guild.id);
  if (cfg.economy.profileImages !== false && render.available()) {
    const buf = await render.render(view === 'main' ? 'profileCard' : 'profileList', {
      ...d, displayName: w.displayName, handle: w.handle, brand: render.brandOf(guild, ''),
    }, { user: w.member ?? w.user ?? null });
    if (buf) return { content: '', embeds: [], files: [new AttachmentBuilder(buf, { name: 'profil.png' })], attachments: [], components: comps };
  }
  return { content: '', embeds: [fallback(view, w, d)], files: [], attachments: [], components: comps };
}

module.exports = { VIEWS, build, components };
