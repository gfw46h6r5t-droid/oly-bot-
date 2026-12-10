'use strict';
const { SlashCommandBuilder } = require('discord.js');
const embeds = require('../../utils/embeds');
const { num } = require('../../utils/format');
const { send } = require('../../utils/discord');
const { curve } = require('../../levels/levels');
const render = require('../../render');

const bar = (pct, n = 12) => { const f = Math.round((pct / 100) * n); return `${'▰'.repeat(f)}${'▱'.repeat(n - f)}`; };

module.exports = {
  module: 'levels',
  bar,
  data: new SlashCommandBuilder().setName('rank').setDescription('Niveau, XP et classement d\'un membre')
    .addUserOption((o) => o.setName('user').setDescription('Le membre (toi par défaut)').setRequired(false)),
  async execute(interaction, ctx) {
    const g = interaction.guildId;
    const user = interaction.options.getUser('user') ?? interaction.user;
    if (user.bot) return send(interaction, { embeds: [embeds.info('🤖 Les bots ne gagnent pas d\'XP.')] });
    const [p, rewards, cfg] = await Promise.all([ctx.levels.get(g, user.id), ctx.levels.listRewards(g), ctx.settings.get(g)]);
    const next = rewards.find((r) => r.level > p.level);
    const maxed = p.level >= curve.MAX_LEVEL;
    const e = embeds.info(`⭐ ${user.displayName ?? user.username} · niveau ${p.level}`)
      .setThumbnail(user.displayAvatarURL?.() ?? null)
      .setDescription(maxed ? '🏆 Niveau maximum atteint !' : `${bar(p.pct)} **${p.pct} %**\n${num(p.into)} / ${num(p.need)} XP vers le niveau ${p.level + 1}`)
      .addFields(
        { name: 'Rang', value: p.rank ? `#${p.rank} sur ${p.total}` : 'Non classé', inline: true },
        { name: 'XP total', value: num(p.xp), inline: true },
        { name: 'Messages', value: num(p.messages), inline: true },
      );
    if (next) e.addFields({ name: 'Prochaine récompense', value: `<@&${next.role_id}> au niveau ${next.level} (encore ${num(curve.totalForLevel(next.level) - p.xp)} XP)` });
    if (!cfg.levels.enabled) e.setFooter({ text: 'Le gain d\'XP est actuellement désactivé sur ce serveur.' });
    if (cfg.levels.rankCard !== false && render.available()) {
      await interaction.deferReply?.();
      const [acc, casino, moneyRank] = await Promise.all([
        ctx.accounts.getAccount(g, user.id), ctx.casino.userStats(g, user.id).catch(() => null), ctx.leaderboard.rankOf(g, user.id).catch(() => null),
      ]);
      const titles = [[100, 'LÉGENDE'], [50, 'MAÎTRE'], [25, 'EXPERT'], [10, 'HABITUÉ'], [0, 'DÉBUTANT']];
      const att = await render.attachment('rankCard', {
        eco: cfg.economy, brand: render.brandOf(interaction.guild, ''), title: titles.find(([l]) => p.level >= l)[1], level: p.level, pct: maxed ? 100 : p.pct,
        into: p.into, need: p.need, xp: p.xp, maxed, currencyName: cfg.economy.currencyName, money: acc.wallet + acc.bank,
        moneyRank: typeof moneyRank === 'number' ? moneyRank : moneyRank?.rank ?? null, rank: p.rank, total: p.total,
        casinoGames: casino?.games ?? 0, casinoNet: casino ? casino.paid - casino.wagered : null, messages: p.messages,
        nextReward: next ? `@${interaction.guild?.roles?.cache?.get(next.role_id)?.name ?? 'rôle'} au niveau ${next.level}` : null,
      }, { user });
      if (att) return send(interaction, { embeds: [], files: [att] });
    }
    return send(interaction, { embeds: [e] });
  },
};
