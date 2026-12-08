'use strict';
const { SlashCommandBuilder } = require('discord.js');
const embeds = require('../../utils/embeds');
const { icons } = require('../../config/theme');
const { money, ts } = require('../../utils/format');
const { send } = require('../../utils/discord');
const { targetUser } = require('./_helpers');

module.exports = {
  module: 'economy',
  data: new SlashCommandBuilder().setName('profile').setDescription('Fiche personnelle d\'un membre')
    .addUserOption((o) => o.setName('user').setDescription('Le membre').setRequired(false)),
  async execute(interaction, ctx) {
    const g = interaction.guildId;
    const user = targetUser(interaction);
    const eco = await ctx.settings.eco(g);
    const acc = await ctx.accounts.getAccount(g, user.id);
    const [job, inv, debt, rank, owned, employer] = await Promise.all([
      ctx.jobs.current(g, user.id),
      ctx.shop.inventory(g, user.id),
      ctx.accounts.debtOf(g, user.id),
      ctx.leaderboard.rankOf(g, user.id),
      ctx.db.all(`SELECT name FROM companies WHERE guild_id = ? AND owner_id = ? AND status = 'active'`, [g, user.id]),
      ctx.db.get(`SELECT c.name, e.salary FROM company_employees e JOIN companies c ON c.id = e.company_id WHERE e.guild_id = ? AND e.user_id = ?`, [g, user.id]),
    ]);
    const net = acc.wallet + acc.bank + inv.value - debt;
    const e = embeds.info(`${icons.user} ${user.displayName ?? user.username}`)
      .setThumbnail(user.displayAvatarURL())
      .addFields(
        { name: `${icons.wallet} Liquide`, value: money(eco, acc.wallet), inline: true },
        { name: `${icons.bank} Banque`, value: money(eco, acc.bank), inline: true },
        { name: `${icons.bag} Objets`, value: money(eco, inv.value), inline: true },
        { name: `${icons.money} Fortune nette`, value: `${money(eco, net)} (#${rank})`, inline: true },
        { name: `${icons.work} Métier`, value: job ? `${job.emoji} ${job.name} · ${acc.works_count} missions` : 'Sans emploi', inline: true },
        { name: `${icons.company} Entreprises`, value: owned.length ? owned.map((c) => `**${c.name}** (propriétaire)`).join('\n') : employer ? `Employé chez **${employer.name}**` : 'Aucune', inline: true },
      );
    if (debt) e.addFields({ name: `${icons.loan} Dette`, value: money(eco, debt), inline: true });
    if (acc.bankrupt_until > ctx.now()) e.addFields({ name: '💥 Faillite', value: `Jusqu'à ${ts(acc.bankrupt_until, 'R')}`, inline: true });
    e.addFields({ name: 'Membre depuis', value: ts(acc.created_at, 'D'), inline: true });
    await send(interaction, { embeds: [e] });
  },
};
