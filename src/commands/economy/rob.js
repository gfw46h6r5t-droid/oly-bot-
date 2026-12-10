'use strict';
const { SlashCommandBuilder } = require('discord.js');
const embeds = require('../../utils/embeds');
const { money, ts } = require('../../utils/format');
const { pick } = require('../../utils/random');
const { send } = require('../../utils/discord');
const { UserError } = require('../../utils/errors');

const WIN = [
  'Tu t\'approches discrètement et tu fais les poches de {target} sans un bruit.',
  'Pendant que {target} regardait ailleurs, tu as filé avec son portefeuille.',
  'Un coup parfait : {target} ne s\'est rendu compte de rien.',
  'Tu bouscules {target} « par accident »… et repars les poches pleines.',
];
const LOSE = [
  '{target} t\'a attrapé la main dans son sac !',
  'Une caméra de surveillance t\'a filmé en train de voler {target}.',
  'Tu as trébuché en fuyant : la police t\'attendait au coin de la rue.',
  '{target} a crié au voleur et un agent t\'a arrêté sur-le-champ.',
];

module.exports = {
  module: 'economy',
  data: new SlashCommandBuilder().setName('rob').setDescription('Tente de voler l\'argent liquide d\'un membre (risque d\'amende)')
    .addUserOption((o) => o.setName('user').setDescription('Ta cible').setRequired(true)),
  async execute(interaction, ctx) {
    const g = interaction.guildId;
    const target = interaction.options.getUser('user', true);
    if (target.bot) throw new UserError('Les bots n\'ont pas de poches à vider.');
    const eco = await ctx.settings.eco(g);
    const r = await ctx.rob.rob(g, interaction.user.id, target.id);
    const who = `<@${target.id}>`;
    if (r.success) {
      const e = embeds.success('🦹 Vol réussi !', `${pick(WIN).replace('{target}', who)}\nTu repars avec ${money(eco, r.amount)}.`)
        .addFields({ name: 'Chance de réussite', value: `${r.chance} %`, inline: true }, { name: 'Prochain vol', value: ts(r.nextAt), inline: true })
        .setFooter({ text: 'Astuce : l\'argent déposé en banque ne peut pas être volé.' });
      return send(interaction, { content: who, embeds: [e], allowedMentions: { users: [target.id] } });
    }
    const e = embeds.error('🚓 Pris sur le fait !', `${pick(LOSE).replace('{target}', who)}\nTu paies une amende de ${money(eco, r.fine)}${r.fine && r.toVictim ? `, reversée à ${who} en dédommagement` : ''}.`)
      .addFields({ name: 'Chance de réussite', value: `${r.chance} %`, inline: true }, { name: 'Prochain vol', value: ts(r.nextAt), inline: true });
    return send(interaction, { content: who, embeds: [e], allowedMentions: { users: [target.id] } });
  },
};
