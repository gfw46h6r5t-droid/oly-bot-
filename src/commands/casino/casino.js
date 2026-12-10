'use strict';
const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const embeds = require('../../utils/embeds');
const { icons } = require('../../config/theme');
const { money, moneyPlain, ts, pct } = require('../../utils/format');
const { parseAmount } = require('../../utils/amounts');
const { send, ephemeral } = require('../../utils/discord');
const { paginate } = require('../../utils/paginate');
const cards = require('../../casino/cards');
const games = require('../../casino/games');
const bj = require('../../casino/blackjack');
const log = require('../../utils/logger');
const render = require('../../render');

const MEDALS = ['🥇', '🥈', '🥉'];
const SIDES = { pile: '🪙 Pile', face: '🪙 Face' };
const DIE = ['', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
const BET_TYPES = [['Numéro plein (×36)', 'number'], ['Rouge (×2)', 'red'], ['Noir (×2)', 'black'], ['Pair (×2)', 'even'], ['Impair (×2)', 'odd'],
  ['Manque 1-18 (×2)', 'low'], ['Passe 19-36 (×2)', 'high'], ['Douzaine 1-12 (×3)', 'dozen1'], ['Douzaine 13-24 (×3)', 'dozen2'], ['Douzaine 25-36 (×3)', 'dozen3']];
const POKER_NAMES = { royal: 'Quinte flush royale', straightFlush: 'Quinte flush', four: 'Carré', fullHouse: 'Full', flush: 'Couleur', straight: 'Quinte', three: 'Brelan', twoPair: 'Double paire', jacks: 'Paire de valets ou mieux' };
const OUTCOMES = { blackjack: '🃏 Blackjack !', win: '✅ Gagné', push: '🤝 Égalité', lose: '❌ Perdu', bust: '💥 Tu dépasses 21' };
const bet = (o) => o.setName('bet').setDescription('Mise (ex. 500, 1k, 50 %, tout)').setRequired(true);

const builder = new SlashCommandBuilder().setName('casino').setDescription('Casino : jeux d\'argent virtuel')
  .addSubcommand((s) => s.setName('coinflip').setDescription('Pile ou face').addStringOption(bet)
    .addStringOption((o) => o.setName('side').setDescription('Ton choix').setRequired(true).addChoices({ name: 'Pile', value: 'pile' }, { name: 'Face', value: 'face' })))
  .addSubcommand((s) => s.setName('dice').setDescription('Deux dés : bas (2-6), sept ou haut (8-12)').addStringOption(bet)
    .addStringOption((o) => o.setName('choice').setDescription('Ton pari').setRequired(true).addChoices({ name: 'Bas (2-6)', value: 'low' }, { name: 'Sept', value: 'seven' }, { name: 'Haut (8-12)', value: 'high' })))
  .addSubcommand((s) => s.setName('roulette').setDescription('Roulette européenne').addStringOption(bet)
    .addStringOption((o) => o.setName('type').setDescription('Type de pari').setRequired(true).addChoices(...BET_TYPES.map(([name, value]) => ({ name, value }))))
    .addIntegerOption((o) => o.setName('number').setDescription('Numéro (0-36) pour un pari plein').setRequired(false).setMinValue(0).setMaxValue(36)))
  .addSubcommand((s) => s.setName('slots').setDescription('Machine à sous').addStringOption(bet))
  .addSubcommand((s) => s.setName('horses').setDescription('Course de chevaux').addStringOption(bet)
    .addIntegerOption((o) => o.setName('horse').setDescription('Numéro du cheval (1-6)').setRequired(true).setMinValue(1).setMaxValue(games.HORSES.length)))
  .addSubcommand((s) => s.setName('chest').setDescription('Coffre mystère (prix fixe)')
    .addStringOption((o) => o.setName('tier').setDescription('Type de coffre').setRequired(true).addChoices({ name: 'Bronze', value: 'bronze' }, { name: 'Argent', value: 'silver' }, { name: 'Or', value: 'gold' })))
  .addSubcommand((s) => s.setName('blackjack').setDescription('Blackjack contre le croupier').addStringOption(bet))
  .addSubcommand((s) => s.setName('poker').setDescription('Vidéo poker (valets ou mieux)').addStringOption(bet))
  .addSubcommand((s) => s.setName('crash').setDescription('Crash : encaisse avant que le multiplicateur ne s\'effondre').addStringOption(bet))
  .addSubcommand((s) => s.setName('lottery-info').setDescription('Informations sur la loterie en cours'))
  .addSubcommand((s) => s.setName('lottery-buy').setDescription('Achète des tickets de loterie')
    .addIntegerOption((o) => o.setName('tickets').setDescription('Nombre de tickets').setRequired(true).setMinValue(1).setMaxValue(1000)))
  .addSubcommand((s) => s.setName('jackpot').setDescription('Jackpot communautaire'))
  .addSubcommand((s) => s.setName('stats').setDescription('Statistiques du casino'))
  .addSubcommand((s) => s.setName('history').setDescription('Historique de tes parties'))
  .addSubcommand((s) => s.setName('top').setDescription('Classement des joueurs (gains nets)'));

const row = (...buttons) => new ActionRowBuilder().addComponents(...buttons);
const btn = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);

function resultEmbed(eco, r, title, body) {
  const e = r.payout > r.bet ? embeds.success(title, body) : r.payout === r.bet ? embeds.info(title, body) : embeds.error(title, body);
  e.addFields({ name: 'Mise', value: money(eco, r.bet), inline: true }, { name: 'Gain', value: money(eco, r.payout), inline: true },
    { name: 'Bilan', value: `${r.net >= 0 ? '+' : ''}${moneyPlain(eco, r.net)}`, inline: true });
  if (r.jackpot) e.addFields({ name: '💎 JACKPOT !', value: `Tu remportes la cagnotte : ${money(eco, r.jackpot)}` });
  return e;
}

/** Collecteur de boutons réservé au joueur ; `onClick` retourne le payload à afficher, ou null si terminé. */
function collect(message, userId, { idle = 60_000, onClick, onEnd }) {
  const c = message.createMessageComponentCollector({ filter: (i) => i.user.id === userId, idle });
  c.on('collect', async (i) => {
    try { await i.deferUpdate(); const payload = await onClick(i); if (payload) await i.editReply(payload); if (payload?.final) c.stop('done'); } catch (err) {
      await i.followUp(ephemeral({ embeds: [embeds.error('Action impossible', err.userMessage ?? err.message)] })).catch(() => {});
      if (!err.userMessage) log.error('casino button', err);
    }
  });
  c.on('end', async (_c, reason) => { if (reason !== 'done') await onEnd?.().catch((err) => log.error('casino timeout', err)); });
  return c;
}

module.exports = {
  module: 'casino',
  data: builder,

  async execute(interaction, ctx) {
    const g = interaction.guildId;
    const u = interaction.user.id;
    const eco = await ctx.settings.eco(g);
    const cfg = (await ctx.settings.get(g)).casino;
    const sub = interaction.options.getSubcommand();
    const amount = async () => {
      const raw = interaction.options.getString('bet', true);
      const acc = await ctx.accounts.ensureAccount(g, u);
      return parseAmount(raw, { all: acc.wallet });
    };

    // Images : la partie est jouée d'abord (erreurs affichées en privé), puis l'image est générée.
    const imagesOn = cfg.images !== false && render.available();
    const brand = render.brandOf(interaction.guild);
    const image = async (scene, params, fallback, extra = {}) => {
      if (!imagesOn) return fallback;
      if (!interaction.deferred && !interaction.replied) await interaction.deferReply();
      const balance = (await ctx.accounts.getAccount(g, u)).wallet;
      const att = await render.attachment(scene, { eco, brand, balance, ...params }, { user: interaction.user });
      if (!att) return fallback;
      return { content: '', embeds: [], files: [att], attachments: [], ...extra };
    };

    // ── Jeux instantanés ──
    if (sub === 'coinflip') {
      const choice = interaction.options.getString('side', true);
      const r = await ctx.casino.coinflip(g, u, await amount(), choice);
      const fb = { embeds: [resultEmbed(eco, r, r.win ? '🪙 Gagné !' : '🪙 Perdu', `Tu avais choisi **${SIDES[choice]}** — la pièce tombe sur **${SIDES[r.side]}**.`)] };
      return send(interaction, await image('coinflip', { bet: r.bet, choice, side: r.side, net: r.net, payout: r.payout }, fb));
    }
    if (sub === 'dice') {
      const choice = interaction.options.getString('choice', true);
      const r = await ctx.casino.dice(g, u, await amount(), choice);
      const fb = { embeds: [resultEmbed(eco, r, r.win ? '🎲 Gagné !' : '🎲 Perdu', `${DIE[r.d1]} ${DIE[r.d2]} → **${r.sum}**`)] };
      return send(interaction, await image('dice', { bet: r.bet, choice, d1: r.d1, d2: r.d2, sum: r.sum, net: r.net, payout: r.payout, multiplier: r.multiplier }, fb));
    }
    if (sub === 'roulette') {
      const type = interaction.options.getString('type', true);
      const number = interaction.options.getInteger('number');
      const r = await ctx.casino.roulette(g, u, await amount(), type, number);
      const color = { red: '🔴', black: '⚫', green: '🟢' }[r.color];
      const fb = { embeds: [resultEmbed(eco, r, r.win ? '🎡 Gagné !' : '🎡 Perdu', `La bille s'arrête sur ${color} **${r.label}**.`)] };
      return send(interaction, await image('roulette', { bet: r.bet, type, number, n: r.n, label: r.label, color: r.color, net: r.net, payout: r.payout, doubleZero: cfg.rouletteDoubleZero }, fb));
    }
    if (sub === 'slots') {
      const r = await ctx.casino.slots(g, u, await amount());
      const title = r.jackpot ? '🎰 JACKPOT !!!' : r.multiplier > 0 ? '🎰 Gagné !' : '🎰 Perdu';
      const fb = { embeds: [resultEmbed(eco, r, title, `┃ ${r.reels.join(' ┃ ')} ┃`)] };
      return send(interaction, await image('slots', { bet: r.bet, reels: r.reels, multiplier: r.multiplier, net: r.net, payout: r.payout, jackpot: r.jackpot > 0, jackpotWon: r.jackpot }, fb));
    }
    if (sub === 'horses') {
      const horse = interaction.options.getInteger('horse', true);
      const r = await ctx.casino.horses(g, u, await amount(), horse);
      const podium = r.order.slice(0, 3).map((h, i) => `${MEDALS[i]} ${games.HORSES[h].name}`).join('\n');
      const fb = { embeds: [resultEmbed(eco, r, r.win ? '🏇 Ton cheval gagne !' : '🏇 Perdu', `Tu as parié sur ${games.HORSES[r.horse].name} (cote ×${r.odds[r.horse]}).\n\n${podium}`)] };
      return send(interaction, await image('horses', { bet: r.bet, names: games.HORSES.map((h) => h.name), order: r.order, horse: r.horse, odds: r.odds, net: r.net }, fb));
    }
    if (sub === 'chest') {
      const tier = interaction.options.getString('tier', true);
      const r = await ctx.casino.chest(g, u, tier);
      const fb = { embeds: [resultEmbed(eco, r, games.CHESTS[tier].label, r.multiplier > 0 ? `Tu trouves **×${r.multiplier}** la valeur du coffre !` : 'Le coffre est vide…')] };
      return send(interaction, await image('chest', { bet: r.bet, tier, multiplier: r.multiplier, net: r.net }, fb));
    }

    // ── Blackjack ──
    if (sub === 'blackjack') {
      let v = await ctx.live.blackjackStart(g, u, await amount());
      const view = (x) => {
        const hide = !x.done;
        const e = (x.done ? (x.payout > x.bet ? embeds.success : x.payout === x.bet ? embeds.info : embeds.error) : embeds.gold)(x.done ? (OUTCOMES[x.outcome] ?? 'Terminé') : '🃏 Blackjack',
          `**Toi** (${x.playerValue.total}) : ${cards.show(x.player)}\n**Croupier** (${hide ? '?' : x.dealerValue.total}) : ${hide ? `${cards.label(x.dealer[0])} 🂠` : cards.show(x.dealer)}`);
        e.addFields({ name: 'Mise', value: money(eco, x.bet), inline: true });
        if (x.done) e.addFields({ name: 'Gain', value: money(eco, x.payout), inline: true }, { name: 'Bilan', value: `${x.net >= 0 ? '+' : ''}${moneyPlain(eco, x.net)}`, inline: true });
        const can = !x.done;
        return { embeds: [e], components: can ? [row(btn(`bj:${x.id}:hit`, 'Tirer', ButtonStyle.Primary), btn(`bj:${x.id}:stand`, 'Rester', ButtonStyle.Success),
          btn(`bj:${x.id}:double`, 'Doubler', ButtonStyle.Danger, x.player.length !== 2))] : [], final: x.done };
      };
      const show = async (x) => {
        const fb = view(x);
        const { final, ...rest } = fb;
        const out = await image('blackjack', { bet: x.bet, done: x.done, dealer: x.dealer, player: x.player, dealerTotal: x.dealerValue.total, playerTotal: x.playerValue.total, outcome: x.outcome, net: x.net }, rest, { components: rest.components });
        return { ...out, final };
      };
      await send(interaction, await show(v));
      if (!v.done) {
        const msg = await interaction.fetchReply();
        collect(msg, u, {
          idle: 60_000,
          onClick: async (i) => { v = await ctx.live.blackjackAction(v.id, u, i.customId.split(':')[2]); return show(v); },
          onEnd: async () => { if (ctx.live.isOpen(v.id)) { v = await ctx.live.timeout(v.id); const { final, ...p } = await show(v); void final; await interaction.editReply(p); } },
        });
      }
      return undefined;
    }

    // ── Vidéo poker ──
    if (sub === 'poker') {
      let v = await ctx.live.pokerStart(g, u, await amount());
      const view = (x) => {
        const hand = x.hand.map((c, i) => `${x.held[i] && !x.done ? '🔒' : ''}${cards.label(c)}`).join('  ');
        if (x.done) {
          const e = (x.payout > x.bet ? embeds.success : embeds.error)(x.result ? `🂡 ${POKER_NAMES[x.result] ?? x.result}` : '🂡 Pas de gain', hand);
          e.addFields({ name: 'Mise', value: money(eco, x.bet), inline: true }, { name: 'Gain', value: money(eco, x.payout), inline: true }, { name: 'Bilan', value: `${x.net >= 0 ? '+' : ''}${moneyPlain(eco, x.net)}`, inline: true });
          return { embeds: [e], components: [], final: true };
        }
        const e = embeds.gold('🂡 Vidéo poker', `${hand}\n\nChoisis les cartes à **garder** puis tire. Paire de valets ou mieux pour gagner.`);
        return { embeds: [e], components: [
          row(...x.hand.map((c, i) => btn(`pk:${x.id}:${i}`, `${x.held[i] ? '🔒 ' : ''}${cards.label(c)}`, x.held[i] ? ButtonStyle.Primary : ButtonStyle.Secondary))),
          row(btn(`pk:${x.id}:draw`, 'Tirer', ButtonStyle.Success))] };
      };
      const show = async (x) => {
        const { final, ...rest } = view(x);
        const out = await image('poker', { bet: x.bet, done: x.done, hand: x.hand, held: x.held, result: x.result, net: x.net }, rest, { components: rest.components });
        return final ? { ...out, final } : out;
      };
      await send(interaction, await show(v));
      const msg = await interaction.fetchReply();
      collect(msg, u, {
        idle: 90_000,
        onClick: async (i) => {
          const k = i.customId.split(':')[2];
          v = k === 'draw' ? await ctx.live.pokerDraw(v.id, u) : await ctx.live.pokerToggle(v.id, u, Number(k));
          return show(v);
        },
        onEnd: async () => { if (ctx.live.isOpen(v.id)) { v = await ctx.live.timeout(v.id); const { final, ...p } = await show(v); void final; await interaction.editReply(p); } },
      });
      return undefined;
    }

    // ── Crash ──
    if (sub === 'crash') {
      const start = await ctx.live.crashStart(g, u, await amount());
      const id = start.id;
      const liveFb = (x) => ({ embeds: [embeds.gold('🚀 Crash', `Multiplicateur : **×${x.multiplier.toFixed(2)}**\nGain actuel : ${money(eco, Math.floor(x.bet * x.multiplier))}\n\nEncaisse avant que ça ne s'effondre !`)],
        components: [row(btn(`cr:${id}:out`, '💰 Encaisser', ButtonStyle.Success))] });
      const endFb = (x) => {
        const e = x.crashed ? embeds.error('💥 Crash !', `Le multiplicateur s'est effondré à **×${x.crashPoint.toFixed(2)}**. Mise perdue.`)
          : embeds.success('💰 Encaissé !', `Tu sors à **×${x.multiplier.toFixed(2)}** (le crash était prévu à ×${x.crashPoint.toFixed(2)}).`);
        e.addFields({ name: 'Mise', value: money(eco, x.bet), inline: true }, { name: 'Gain', value: money(eco, x.payout), inline: true }, { name: 'Bilan', value: `${x.net >= 0 ? '+' : ''}${moneyPlain(eco, x.net)}`, inline: true });
        return { embeds: [e], components: [], final: true };
      };
      const live = async (x) => image('crash', { bet: x.bet, done: false, crashed: false, multiplier: x.multiplier }, liveFb(x), { components: liveFb(x).components });
      const end = async (x) => ({ ...(await image('crash', { bet: x.bet, done: true, crashed: x.crashed, multiplier: x.multiplier ?? x.crashPoint, crashPoint: x.crashPoint, net: x.net }, (({ final, ...r }) => r)(endFb(x)), { components: [] })), final: true });
      await send(interaction, await live({ ...start, bet: start.bet }));
      const msg = await interaction.fetchReply();
      let over = false;
      let busy = false; // une image à la fois : on saute un tick si l'envoi précédent n'est pas fini
      const timer = setInterval(async () => {
        if (over || busy) return;
        busy = true;
        try {
          const t = await ctx.live.crashTick(id, u);
          if (t.done) { over = true; clearInterval(timer); collector.stop('done'); const { final, ...p } = await end(t); void final; await interaction.editReply(p); } else if (!over) {
            const p = await live(t);
            if (!over) await interaction.editReply(p);
          }
        } catch (err) { over = true; clearInterval(timer); collector.stop('done'); } finally { busy = false; }
      }, 2000);
      timer.unref?.();
      const collector = collect(msg, u, {
        idle: 600_000,
        onClick: async () => { const r = await ctx.live.crashCashout(id, u); over = true; clearInterval(timer); return end(r); },
        onEnd: async () => { clearInterval(timer); if (ctx.live.isOpen(id)) { const r = await ctx.live.timeout(id); const { final, ...p } = await end(r); void final; await interaction.editReply(p); } },
      });
      return undefined;
    }

    // ── Loterie ──
    if (sub === 'lottery-info') {
      const i = await ctx.casino.lotteryInfo(g, u);
      const e = embeds.gold('🎟️ Loterie', `Cagnotte : ${money(eco, i.round.pool)}\nTicket : ${money(eco, i.round.ticket_price)}\nTirage ${ts(i.round.ends_at, 'R')}`)
        .addFields({ name: 'Tickets vendus', value: String(i.tickets), inline: true }, { name: 'Joueurs', value: String(i.players), inline: true }, { name: 'Tes tickets', value: `${i.mine} / ${cfg.lotteryMaxTickets}`, inline: true });
      if (i.last) e.setFooter({ text: `Dernier tirage : <@${i.last.winner_id}> a gagné ${i.last.prize}`.replace(/<@\d+>/, 'un joueur') });
      return send(interaction, { embeds: [e] });
    }
    if (sub === 'lottery-buy') {
      const n = interaction.options.getInteger('tickets', true);
      const r = await ctx.casino.lotteryBuy(g, u, n);
      return send(interaction, { embeds: [embeds.success('🎟️ Tickets achetés', `${n} ticket(s) pour ${money(eco, r.cost)}. Tu en as **${r.mine}** pour ce tirage (${ts(r.round.ends_at, 'R')}).`)] });
    }

    // ── Infos ──
    if (sub === 'jackpot') {
      const j = await ctx.casino.jackpot(g);
      const e = embeds.gold('💎 Jackpot communautaire', `Cagnotte : **${money(eco, j.pool)}**\nAlimentée par ${cfg.jackpotContributionPct} % des pertes du casino. Aligne 💎💎💎 aux machines à sous pour la remporter.`);
      if (j.last_winner_id) e.addFields({ name: 'Dernier gagnant', value: `<@${j.last_winner_id}> — ${money(eco, j.last_win_amount)} ${ts(j.last_win_at)}` });
      return send(interaction, { embeds: [e], allowedMentions: { parse: [] } });
    }
    if (sub === 'stats') {
      const s = await ctx.casino.stats(g);
      const me = await ctx.casino.userStats(g, u);
      const e = embeds.info('📊 Statistiques du casino', `${s.games} parties · ${s.players} joueurs\nMisé : ${money(eco, s.wagered)} · Redistribué : ${money(eco, s.paid)} (${s.wagered ? pct((s.paid / s.wagered) * 100) : '—'})`)
        .addFields({ name: 'Profit de la maison', value: money(eco, s.profit), inline: true }, { name: '24 h', value: `${s.day.profit >= 0 ? '+' : ''}${moneyPlain(eco, s.day.profit)}`, inline: true },
          { name: '💎 Jackpot', value: money(eco, s.jackpot.pool), inline: true },
          { name: 'Par jeu', value: s.byGame.map((x) => `**${x.game}** : ${x.n} parties · misé ${moneyPlain(eco, x.wagered)}`).join('\n') || '—' },
          { name: 'Toi', value: `${me.games} parties · net ${me.paid - me.wagered >= 0 ? '+' : ''}${moneyPlain(eco, me.paid - me.wagered)}` });
      return send(interaction, { embeds: [e] });
    }
    if (sub === 'history') {
      return paginate(interaction, async (page) => {
        const { rows, pages } = await ctx.casino.history(g, u, { page });
        return { pages, embed: embeds.info('📜 Historique du casino', rows.map((r) => `${ts(r.created_at, 'd')} **${r.game}** · mise ${moneyPlain(eco, r.bet)} → ${moneyPlain(eco, r.payout)} (${r.payout - r.bet >= 0 ? '+' : ''}${moneyPlain(eco, r.payout - r.bet)})`).join('\n') || 'Aucune partie.')
          .setFooter({ text: `Page ${page + 1}/${pages}` }) };
      });
    }
    if (sub === 'top') {
      return paginate(interaction, async (page) => {
        const { rows, pages } = await ctx.casino.leaderboard(g, { page });
        return { pages, embed: embeds.gold('🏆 Meilleurs joueurs du casino', rows.map((r, i) => `${MEDALS[page * 10 + i] ?? `**${page * 10 + i + 1}.**`} <@${r.user_id}> · ${r.net >= 0 ? '+' : ''}${moneyPlain(eco, r.net)} (${r.games} parties)`).join('\n') || 'Personne n\'a encore joué.')
          .setFooter({ text: `Page ${page + 1}/${pages}` }) };
      });
    }
    return undefined;
  },
};
