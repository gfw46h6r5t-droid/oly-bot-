'use strict';
const { SlashCommandBuilder } = require('discord.js');
const embeds = require('../../utils/embeds');
const { num } = require('../../utils/format');
const { send } = require('../../utils/discord');
const { paginate } = require('../../utils/paginate');

const MEDALS = ['🥇', '🥈', '🥉'];
const fmtMult = (m) => `×${String(Math.round(m * 100) / 100).replace('.', ',')}`;

module.exports = {
  module: 'levels',
  data: new SlashCommandBuilder().setName('levels').setDescription('Classement et récompenses des niveaux')
    .addSubcommand((s) => s.setName('top').setDescription('Classement des membres par XP'))
    .addSubcommand((s) => s.setName('rewards').setDescription('Rôles gagnés en montant de niveau et bonus d\'XP')),
  async execute(interaction, ctx) {
    const g = interaction.guildId;
    if (interaction.options.getSubcommand() === 'rewards') {
      const [rewards, boosts, cfg] = await Promise.all([ctx.levels.listRewards(g), ctx.levels.listBoosts(g), ctx.settings.get(g)]);
      const e = embeds.gold('🎁 Récompenses de niveau', rewards.length ? rewards.map((r) => `**Niveau ${r.level}** → <@&${r.role_id}>`).join('\n') : 'Aucune récompense pour le moment.');
      const lv = cfg.levels;
      const lines = [];
      if (lv.xpMultiplier !== 1) lines.push(`🌍 Tout le serveur : ${fmtMult(lv.xpMultiplier)}`);
      for (const b of boosts) lines.push(`${b.target_type === 'role' ? `<@&${b.target_id}>` : `<#${b.target_id}>`} : ${fmtMult(b.multiplier)}`);
      if (lines.length) e.addFields({ name: '⚡ Bonus d\'XP', value: lines.join('\n').slice(0, 1024) });
      if (lv.coinsPerLevel > 0) e.addFields({ name: '💰 Argent', value: `${num(lv.coinsPerLevel)} ${cfg.economy.currencySymbol} × le niveau atteint à chaque passage de niveau` });
      e.setFooter({ text: `${lv.xpMin}–${lv.xpMax} XP par message, toutes les ${lv.cooldownSec} s maximum` });
      return send(interaction, { embeds: [e] });
    }
    return paginate(interaction, async (page) => {
      const t = await ctx.levels.top(g, { page, size: 10 });
      const lines = t.rows.map((r, i) => {
        const n = page * 10 + i;
        return `${MEDALS[n] ?? `**${n + 1}.**`} <@${r.user_id}> — niveau **${r.level}** · ${num(r.xp)} XP`;
      });
      return { embed: embeds.gold('⭐ Classement des niveaux', lines.join('\n') || 'Personne n\'a encore gagné d\'XP.').setFooter({ text: `Page ${page + 1}/${t.pages} · ${t.total} membres classés` }), pages: t.pages };
    });
  },
};
