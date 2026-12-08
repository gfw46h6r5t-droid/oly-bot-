'use strict';
const { SlashCommandBuilder } = require('discord.js');
const embeds = require('../../utils/embeds');
const { money } = require('../../utils/format');
const { send } = require('../../utils/discord');
const { jobAutocomplete } = require('./_helpers');

module.exports = {
  module: 'economy',
  data: new SlashCommandBuilder().setName('job').setDescription('Métiers et salaires')
    .addSubcommand((s) => s.setName('list').setDescription('Liste les métiers disponibles'))
    .addSubcommand((s) => s.setName('apply').setDescription('Prends un métier')
      .addStringOption((o) => o.setName('name').setDescription('Nom du métier').setRequired(true).setAutocomplete(true)))
    .addSubcommand((s) => s.setName('quit').setDescription('Quitte ton métier actuel'))
    .addSubcommand((s) => s.setName('info').setDescription('Affiche ton métier actuel')),
  autocomplete: jobAutocomplete,
  async execute(interaction, ctx) {
    const g = interaction.guildId;
    const u = interaction.user.id;
    const eco = await ctx.settings.eco(g);
    const sub = interaction.options.getSubcommand();
    if (sub === 'list') {
      const [jobs, acc] = await Promise.all([ctx.jobs.list(g), ctx.accounts.getAccount(g, u)]);
      const lines = jobs.map((j) => {
        const lock = acc.works_count < j.min_works ? `🔒 ${j.min_works} missions` : '✅ accessible';
        return `${j.emoji} **${j.name}** — ${money(eco, j.pay_min)} à ${money(eco, j.pay_max)} · ${lock}\n> ${j.description}`;
      });
      return send(interaction, { embeds: [embeds.info('Métiers disponibles', `${lines.join('\n') || 'Aucun métier.'}\n\nMissions effectuées : **${acc.works_count}**`)] });
    }
    if (sub === 'apply') {
      const job = await ctx.jobs.apply(g, u, interaction.options.getString('name', true));
      return send(interaction, { embeds: [embeds.success('Nouveau métier', `Tu es désormais **${job.emoji} ${job.name}** (${money(eco, job.pay_min)} à ${money(eco, job.pay_max)} par mission). Utilise \`/work\`.`)] });
    }
    if (sub === 'quit') {
      await ctx.jobs.quit(g, u);
      return send(interaction, { embeds: [embeds.success('Démission', 'Tu n\'as plus de métier.')] });
    }
    const [job, acc] = await Promise.all([ctx.jobs.current(g, u), ctx.accounts.getAccount(g, u)]);
    return send(interaction, { embeds: [embeds.info('Ton métier', job
      ? `${job.emoji} **${job.name}** — ${money(eco, job.pay_min)} à ${money(eco, job.pay_max)}\nMissions effectuées : **${acc.works_count}**`
      : 'Tu n\'as pas de métier. Utilise `/job list`.')] });
  },
};
