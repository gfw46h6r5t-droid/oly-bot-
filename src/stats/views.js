'use strict';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } = require('discord.js');
const embeds = require('../utils/embeds');
const render = require('../render');
const { compact, hours } = require('../render/statsScenes');
const { PERIODS } = require('./stats');
const { emojisIn, emojiUrl } = require('../utils/emojis');

const VIEWS = {
  overview: { label: 'Vue d\'ensemble', emoji: '📊', desc: 'Messages, vocal, membres et graphique' },
  top: { label: 'Classements', emoji: '🏆', desc: 'Top 3 membres et salons' },
  msgUsers: { label: 'Top membres · messages', emoji: '💬', desc: 'Les 10 membres qui écrivent le plus' },
  voiceUsers: { label: 'Top membres · vocal', emoji: '🔊', desc: 'Les 10 membres les plus présents en vocal' },
  msgChannels: { label: 'Top salons · messages', emoji: '#️⃣', desc: 'Les salons textuels les plus actifs' },
  voiceChannels: { label: 'Top salons vocaux', emoji: '🎙️', desc: 'Les salons vocaux les plus fréquentés' },
  emoji: { label: 'Top émojis', emoji: '😀', desc: 'Les émojis les plus utilisés' },
  invites: { label: 'Top invitations', emoji: '📣', desc: 'Les membres qui ont invité le plus de monde' },
  economy: { label: 'Économie et jeux', emoji: '💰', desc: 'Argent, bourse, crypto, casino' },
  community: { label: 'Communauté et modération', emoji: '🛡️', desc: 'Membres, tickets, sanctions' },
};
const DATE = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Paris' });
const date = (ms) => (ms ? DATE.format(new Date(ms)) : '—');
const nextPeriod = (d) => PERIODS[(PERIODS.indexOf(d) + 1) % PERIODS.length] ?? 14;

// ── Noms, émojis ──
async function userNames(guild, ids) {
  const out = new Map();
  const missing = [];
  for (const id of ids) {
    const m = guild.members?.cache?.get?.(id);
    if (m) out.set(id, { name: m.displayName ?? m.user?.username, avatar: m.displayAvatarURL?.({ extension: 'png', size: 64 }) ?? null });
    else missing.push(id);
  }
  if (missing.length) {
    try {
      const fetched = await guild.members.fetch({ user: missing });
      for (const [id, m] of fetched) out.set(id, { name: m.displayName ?? m.user?.username, avatar: m.displayAvatarURL?.({ extension: 'png', size: 64 }) ?? null });
    } catch { /* membres partis */ }
    for (const id of missing) {
      if (out.has(id)) continue;
      const u = await guild.client?.users?.fetch?.(id).catch(() => null);
      out.set(id, { name: u ? (u.globalName ?? u.username) : 'Ancien membre', avatar: u?.displayAvatarURL?.({ extension: 'png', size: 64 }) ?? null });
    }
  }
  return out;
}
const channelName = (guild, id) => guild.channels?.cache?.get?.(id)?.name ?? 'salon supprimé';

function emojiInfo(key) {
  if (key.startsWith('c:')) {
    const [, , name, id] = key.split(':');
    return { label: `:${name}:`, url: `https://cdn.discordapp.com/emojis/${id}.png?size=64`, text: `<${key.split(':')[1] ? 'a' : ''}:${name}:${id}>` };
  }
  return { label: key, url: emojiUrl(key), text: key, emojiChar: key };
}

// ── Composants ──
function components(state) {
  const { view, target, days } = state;
  const rows = [];
  if (view !== 'me') {
    const menu = new StringSelectMenuBuilder().setCustomId(`stats:${view}:0:${days}:s`).setPlaceholder('Choisis une vue…')
      .addOptions(Object.entries(VIEWS).map(([k, v]) => ({ label: v.label, value: k, emoji: v.emoji, description: v.desc, default: k === view })));
    rows.push(new ActionRowBuilder().addComponents(menu));
  }
  const btns = [
    new ButtonBuilder().setCustomId(`stats:${view}:${target}:${nextPeriod(days)}:p`).setLabel(`Période : ${days} j`).setEmoji('🕒').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`stats:${view}:${target}:${days}:r`).setLabel('Actualiser').setEmoji('🔄').setStyle(ButtonStyle.Secondary),
  ];
  if (view === 'me') btns.push(new ButtonBuilder().setCustomId(`stats:overview:0:${days}:o`).setLabel('Vue du serveur').setEmoji('📊').setStyle(ButtonStyle.Secondary));
  rows.push(new ActionRowBuilder().addComponents(...btns));
  return rows;
}

// ── Données de chaque vue ──
async function dataUser(ctx, guild, userId, days) {
  const g = guild.id;
  const [win, rank, series, texts, voices, emo] = await Promise.all([
    ctx.stats.windows(g, { user: userId, days }), ctx.stats.ranks(g, userId, days), ctx.stats.series(g, { user: userId, days }),
    ctx.stats.top(g, { by: 'channel', kind: 'messages', user: userId, days, limit: 1 }), ctx.stats.top(g, { by: 'channel', kind: 'voice', user: userId, days, limit: 1 }),
    ctx.stats.topEmoji(g, { user: userId, days, limit: 4 }),
  ]);
  const member = guild.members?.cache?.get?.(userId) ?? await guild.members?.fetch?.(userId).catch(() => null);
  const user = member?.user ?? await guild.client?.users?.fetch?.(userId).catch(() => null);
  return {
    member, user, win, rank, series, days,
    topText: texts[0] && { name: channelName(guild, texts[0].id), n: texts[0].n },
    topVoice: voices[0] && { name: channelName(guild, voices[0].id), n: voices[0].n },
    emojis: emo.map((e, i) => ({ ...emojiInfo(e.id), n: e.n, imgKey: `e${i}` })),
    activeDays: series.filter((d) => d.messages > 0 || d.voiceHours > 0).length,
  };
}

async function dataServer(ctx, guild, days) {
  const g = guild.id;
  const [win, series, community, um, uv, cm, cv] = await Promise.all([
    ctx.stats.windows(g, { days }), ctx.stats.series(g, { days }), ctx.stats.community(g, days),
    ctx.stats.top(g, { by: 'user', kind: 'messages', days, limit: 1 }), ctx.stats.top(g, { by: 'user', kind: 'voice', days, limit: 1 }),
    ctx.stats.top(g, { by: 'channel', kind: 'messages', days, limit: 1 }), ctx.stats.top(g, { by: 'channel', kind: 'voice', days, limit: 1 }),
  ]);
  const names = await userNames(guild, [um[0]?.id, uv[0]?.id].filter(Boolean));
  return {
    win, series, community, days,
    topUserMsg: um[0] && { name: names.get(um[0].id)?.name, n: um[0].n }, topUserVoice: uv[0] && { name: names.get(uv[0].id)?.name, n: uv[0].n },
    topText: cm[0] && { name: channelName(guild, cm[0].id), n: cm[0].n }, topVoice: cv[0] && { name: channelName(guild, cv[0].id), n: cv[0].n },
  };
}

/** Lignes de classement prêtes à dessiner (+ images à charger). */
async function rankRows(ctx, guild, { by, kind, days, limit }, images, prefix) {
  const rows = by === 'emoji' ? await ctx.stats.topEmoji(guild.id, { days, limit })
    : by === 'inviter' ? await ctx.growth.top(guild.id, limit) : await ctx.stats.top(guild.id, { by, kind, days, limit });
  const names = by === 'user' || by === 'inviter' ? await userNames(guild, rows.map((r) => r.id)) : null;
  return rows.map((r, i) => {
    const value = kind === 'voice' ? `${hours(r.n)} h` : compact(r.n);
    if (by === 'user' || by === 'inviter') {
      const info = names.get(r.id);
      if (info?.avatar) images[`${prefix}${i}`] = info.avatar;
      return { rank: i + 1, label: info?.name ?? 'Ancien membre', value, imgKey: `${prefix}${i}`, mention: `<@${r.id}>` };
    }
    if (by === 'emoji') {
      const e = emojiInfo(r.id);
      images[`${prefix}${i}`] = e.url;
      return { rank: i + 1, label: e.label.startsWith(':') ? e.label : '', value, imgKey: `${prefix}${i}`, mention: e.text, emojiChar: e.emojiChar };
    }
    return { rank: i + 1, label: channelName(guild, r.id), prefix: kind === 'voice' ? '' : '#', value, mention: `<#${r.id}>` };
  });
}
const split = (rows) => [rows.slice(0, 5), rows.slice(5, 10)];

async function sectionsFor(ctx, guild, view, days, images) {
  if (view === 'top') {
    const [um, cm, uv, cv] = await Promise.all([
      rankRows(ctx, guild, { by: 'user', kind: 'messages', days, limit: 3 }, images, 'um'), rankRows(ctx, guild, { by: 'channel', kind: 'messages', days, limit: 3 }, images, 'cm'),
      rankRows(ctx, guild, { by: 'user', kind: 'voice', days, limit: 3 }, images, 'uv'), rankRows(ctx, guild, { by: 'channel', kind: 'voice', days, limit: 3 }, images, 'cv'),
    ]);
    return { subtitle: 'Classements', sections: [{ title: 'Messages', icon: 'msg', cols: [um, cm] }, { title: 'Activité vocale', icon: 'voice', cols: [uv, cv] }] };
  }
  const spec = {
    msgUsers: [{ by: 'user', kind: 'messages' }, 'Membres · messages', 'msg'],
    voiceUsers: [{ by: 'user', kind: 'voice' }, 'Membres · activité vocale', 'voice'],
    msgChannels: [{ by: 'channel', kind: 'messages' }, 'Salons textuels', 'msg'],
    voiceChannels: [{ by: 'channel', kind: 'voice' }, 'Salons vocaux', 'voice'],
    emoji: [{ by: 'emoji', kind: 'uses' }, 'Émojis', 'emoji'],
    invites: [{ by: 'inviter', kind: 'invites' }, 'Invitations (depuis le début)', 'people'],
  }[view];
  const rows = await rankRows(ctx, guild, { ...spec[0], days, limit: 10 }, images, 'r');
  return { subtitle: `Top 10 · ${spec[1]}`, sections: [{ title: spec[1], icon: spec[2], cols: split(rows) }], rows };
}

async function tilesFor(ctx, guild, view, days) {
  const g = guild.id;
  const cfg = await ctx.settings.get(g);
  const sym = cfg.economy.currencyName;
  if (view === 'economy') {
    const [e, m, c] = await Promise.all([ctx.stats.economy(g, days), ctx.stats.market(g, days), ctx.stats.casino(g, days)]);
    return {
      subtitle: `Économie et jeux · ${days} derniers jours`,
      groups: [
        { title: 'Économie', icon: 'coin', tiles: [
          { label: 'Argent en circulation', value: compact(e.circulation), sub: sym, color: '#f0b232' },
          { label: 'Liquide / banque', value: `${compact(e.wallet)} / ${compact(e.bank)}`, color: '#f0b232' },
          { label: 'Transactions', value: compact(e.transactions), sub: `${compact(e.txVolume)} échangés`, color: '#5865f2' },
          { label: 'Trésor public', value: compact(e.treasury), sub: sym, color: '#5865f2' },
          { label: 'Comptes', value: compact(e.accounts), color: '#3ba55d' },
          { label: 'Entreprises', value: compact(e.companies), sub: `${compact(e.companyTreasury)} en caisse`, color: '#3ba55d' },
          { label: 'Prêts en cours', value: compact(e.loans), sub: `${compact(e.debt)} dus`, color: '#ed4245' },
        ] },
        { title: 'Bourse et crypto', icon: 'chart', tiles: [
          { label: 'Capitalisation actions', value: compact(m.stock.cap), sub: `${m.stock.assets} actions`, color: '#3ba55d' },
          { label: 'Volume actions', value: compact(m.stock.volume), sub: `${compact(m.stock.trades)} ordres`, color: '#3ba55d' },
          { label: 'Capitalisation crypto', value: compact(m.crypto.cap), sub: `${m.crypto.assets} cryptos`, color: '#eb459e' },
          { label: 'Volume crypto', value: compact(m.crypto.volume), sub: `${compact(m.crypto.trades)} ordres`, color: '#eb459e' },
        ] },
        { title: 'Casino', icon: 'trophy', tiles: [
          { label: 'Parties jouées', value: compact(c.games), sub: `${compact(c.players)} joueurs`, color: '#5865f2' },
          { label: 'Total misé', value: compact(c.wagered), color: '#5865f2' },
          { label: 'Gains / pertes des joueurs', value: `${c.playersNet >= 0 ? '+' : '−'}${compact(Math.abs(c.playersNet))}`, valueColor: c.playersNet >= 0 ? '#3ba55d' : '#ed4245', color: '#f0b232' },
          { label: 'Cagnotte du jackpot', value: compact(c.jackpot), sub: `plus gros gain ${compact(c.bestWin)}`, color: '#f0b232' },
        ] },
      ],
    };
  }
  const [w, cm, s, mod] = await Promise.all([ctx.stats.windows(g, { days }), ctx.stats.community(g, days), ctx.stats.support(g, days), ctx.stats.moderation(g, days)]);
  return {
    subtitle: `Communauté et modération · ${days} derniers jours`,
    groups: [
      { title: 'Membres', icon: 'people', tiles: [
        { label: 'Membres', value: compact(guild.memberCount ?? 0), color: '#5865f2' },
        { label: 'Membres actifs', value: compact(cm.active), sub: `${compact(cm.voiceActive)} en vocal`, color: '#3ba55d' },
        { label: 'Arrivées / départs', value: `+${compact(cm.joins)} / −${compact(cm.leaves)}`, color: '#3ba55d' },
        { label: 'Messages', value: compact(w.messages.period), sub: `${hours(w.voice.period)} h de vocal`, color: '#eb459e' },
      ] },
      { title: 'Support', icon: 'msg', tiles: [
        { label: 'Tickets ouverts', value: compact(s.ticketsOpen), sub: `${compact(s.ticketsTotal)} au total`, color: '#5865f2' },
        { label: 'Tickets créés', value: compact(s.ticketsPeriod), color: '#5865f2' },
        { label: 'Signalements', value: compact(s.reports), sub: `${compact(s.reportsOpen)} en attente`, color: '#f0b232' },
      ] },
      { title: 'Sanctions', icon: 'trophy', tiles: [
        { label: 'Avertissements', value: compact(mod.warn), color: '#f0b232' },
        { label: 'Exclusions temporaires', value: compact(mod.timeout), color: '#f0b232' },
        { label: 'Expulsions', value: compact(mod.kick), color: '#ed4245' },
        { label: 'Bannissements', value: compact(mod.ban), sub: `${compact(mod.auto)} automatiques`, color: '#ed4245' },
      ] },
    ],
  };
}

// ── Repli texte quand les images sont coupées ──
function fallbackEmbed(view, guild, data) {
  const e = embeds.info(`📊 ${VIEWS[view]?.label ?? 'Statistiques'} · ${guild.name}`);
  if (data.sections) {
    for (const s of data.sections) {
      for (const [i, col] of s.cols.entries()) {
        if (!col.length && i) continue;
        e.addFields({ name: i ? '\u200b' : s.title, value: col.map((r) => `**${r.rank}.** ${r.mention ?? r.label} — ${r.value}`).join('\n') || 'Aucune activité', inline: true });
      }
    }
  } else if (data.groups) {
    for (const g of data.groups) e.addFields({ name: g.title, value: g.tiles.map((t) => `${t.label} : **${t.value}**${t.sub ? ` (${t.sub})` : ''}`).join('\n') });
  } else {
    const w = data.win;
    e.addFields(
      { name: 'Messages', value: `1j : **${compact(w.messages[1])}**\n7j : **${compact(w.messages[7])}**\n14j : **${compact(w.messages[14])}**`, inline: true },
      { name: 'Vocal', value: `1j : **${hours(w.voice[1])} h**\n7j : **${hours(w.voice[7])} h**\n14j : **${hours(w.voice[14])} h**`, inline: true },
    );
    if (data.rank) e.addFields({ name: 'Classements', value: `Messages : **${data.rank.messages ? `#${data.rank.messages}` : '—'}**\nVocal : **${data.rank.voice ? `#${data.rank.voice}` : '—'}**`, inline: true });
    if (data.topText) e.addFields({ name: 'Salon favori', value: `#${data.topText.name} — ${compact(data.topText.n)} messages`, inline: true });
  }
  return e.setFooter({ text: `Période : ${data.days ?? 14} derniers jours · fuseau Europe/Paris` });
}

/** Émojis des noms affichés sur la carte : { « x:🎮 » : image }. */
function nameEmojis(p) {
  const names = [p.guildName, p.displayName, p.topText?.name, p.topVoice?.name, p.topUserMsg?.name, p.topUserVoice?.name,
    ...(p.sections ?? []).flatMap((s) => s.cols.flat().map((r) => r.label))];
  return Object.fromEntries(emojisIn(...names).slice(0, 40).map((e) => [`x:${e}`, emojiUrl(e)]));
}

/** Message complet (image ou texte + menu + boutons) pour un état { view, target, days }. */
async function build(ctx, guild, state) {
  const { view, target, days } = state;
  const cfg = await ctx.settings.get(guild.id);
  const useImg = cfg.stats.images !== false && render.available();
  const brand = render.brandOf(guild, '');
  const icon = guild.iconURL?.({ extension: 'png', size: 128 }) ?? null;
  let scene;
  let params;
  let opts = { imageUrl: icon };
  let data;
  if (view === 'me') {
    data = await dataUser(ctx, guild, target, days);
    const images = Object.fromEntries(data.emojis.map((e) => [e.imgKey, e.url]));
    scene = 'statsUser';
    params = {
      ...data, brand, guildName: guild.name,
      displayName: data.member?.displayName ?? data.user?.globalName ?? data.user?.username ?? 'Ancien membre',
      handle: data.user?.username && data.user.username !== (data.member?.displayName ?? data.user.globalName) ? data.user.username : null,
      createdOn: date(data.user?.createdTimestamp), joinedOn: date(data.member?.joinedTimestamp),
    };
    opts = { imageUrl: icon, images, user: data.member ?? data.user ?? null };
  } else if (view === 'overview') {
    data = await dataServer(ctx, guild, days);
    scene = 'statsServer';
    params = { ...data, brand, guildName: guild.name, memberCount: guild.memberCount ?? 0, createdOn: date(guild.createdTimestamp) };
  } else if (view === 'economy' || view === 'community') {
    data = await tilesFor(ctx, guild, view, days);
    scene = 'statsTiles';
    params = { ...data, days, brand, guildName: guild.name, footerLeft: `Période : ${days} derniers jours — Fuseau : Europe/Paris` };
  } else {
    const images = {};
    data = await sectionsFor(ctx, guild, view, days, images);
    scene = 'statsTop';
    params = { ...data, days, brand, guildName: guild.name };
    opts = { imageUrl: icon, images };
  }
  const comps = components(state);
  if (useImg) {
    const buf = await render.render(scene, params, { ...opts, images: { ...opts.images, ...nameEmojis(params) } });
    if (buf) {
      const { AttachmentBuilder } = require('discord.js');
      return { content: '', embeds: [], files: [new AttachmentBuilder(buf, { name: 'stats.png' })], attachments: [], components: comps };
    }
  }
  return { content: '', embeds: [fallbackEmbed(view, guild, { ...data, days })], files: [], attachments: [], components: comps };
}

module.exports = { VIEWS, build, components, emojiInfo, nextPeriod, userNames };
