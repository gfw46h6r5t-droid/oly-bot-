'use strict';
const { SlashCommandBuilder } = require('discord.js');
const embeds = require('../../utils/embeds');
const { icons } = require('../../config/theme');
const { money, ts } = require('../../utils/format');
const { pick } = require('../../utils/random');
const { send } = require('../../utils/discord');

const STORIES = [
  'Tu as terminé ta mission sans accroc.', 'Une longue journée, mais bien payée.', 'Ton travail a impressionné ton chef.',
  'Un client satisfait t\'a laissé un petit bonus.', 'Tu as bouclé un gros dossier avant la date limite.',
  'Une journée tranquille au bureau.', 'Tu as dépanné un collègue et on t\'en remercie.',
];

module.exports = {
  module: 'economy',
  data: new SlashCommandBuilder().setName('work').setDescription('Travaille pour gagner de l\'argent'),
  async execute(interaction, ctx) {
    const eco = await ctx.settings.eco(interaction.guildId);
    const r = await ctx.jobs.work(interaction.guildId, interaction.user.id);
    const e = embeds.success(`${r.job.emoji} ${r.job.name}`, `${pick(STORIES)}\nTu gagnes ${money(eco, r.net)}.`)
      .addFields({ name: 'Missions effectuées', value: String(r.works), inline: true }, { name: 'Prochain travail', value: ts(r.nextAt), inline: true });
    if (r.tax) e.addFields({ name: 'Taxe', value: `−${money(eco, r.tax)}`, inline: true });
    if (r.company) e.addFields({ name: `${icons.company} ${r.company.name}`, value: `+${money(eco, r.companyRevenue)} pour ton employeur`, inline: false });
    if (r.nextJob) e.addFields({ name: 'Prochaine promotion', value: `**${r.nextJob.name}** à ${r.nextJob.min_works} missions`, inline: false });
    await send(interaction, { embeds: [e] });
  },
};
