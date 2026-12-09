'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const embeds = require('../../utils/embeds');
const { money } = require('../../utils/format');
const { send, requireAdmin } = require('../../utils/discord');
const { parseAmount } = require('../../utils/amounts');

module.exports = {
  module: 'admin',
  data: new SlashCommandBuilder().setName('admin-casino').setDescription('Administration du casino')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((s) => s.setName('jackpot-add').setDescription('Ajoute des pièces au jackpot communautaire')
      .addStringOption((o) => o.setName('amount').setDescription('Montant').setRequired(true)))
    .addSubcommand((s) => s.setName('lottery-draw').setDescription('Force le tirage de la loterie maintenant')),

  async execute(interaction, ctx) {
    await requireAdmin(interaction, ctx);
    const g = interaction.guildId;
    const eco = await ctx.settings.eco(g);
    const sub = interaction.options.getSubcommand();
    if (sub === 'jackpot-add') {
      const j = await ctx.casino.addJackpot(g, interaction.user.id, parseAmount(interaction.options.getString('amount', true)));
      return send(interaction, { embeds: [embeds.success('Jackpot alimenté', `Cagnotte : ${money(eco, j.pool)}.`)] });
    }
    const r = await ctx.casino.lotteryDraw(g, { force: true });
    if (!r) return send(interaction, { embeds: [embeds.info('Aucun tirage', 'Personne n\'a acheté de ticket : le tirage est repoussé.')] });
    await ctx.audit.log(g, interaction.user.id, 'casino.lottery_draw', { roundId: r.roundId, winnerId: r.winnerId, prize: r.prize });
    return send(interaction, { embeds: [embeds.success('Tirage effectué', `Gagnant : <@${r.winnerId}> — ${money(eco, r.prize)} (versés en banque).`)], allowedMentions: { parse: [] } });
  },
};
