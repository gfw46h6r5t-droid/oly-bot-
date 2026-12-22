'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const embeds = require('../../utils/embeds');
const { send, requireAdmin, ephemeral } = require('../../utils/discord');
const { UserError } = require('../../utils/errors');

module.exports = {
  module: 'chat',
  data: new SlashCommandBuilder().setName('oly').setDescription('Réglages du chat : Oly répond quand on prononce son nom')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((s) => s.setName('status').setDescription('État et réglages du chat'))
    .addSubcommand((s) => s.setName('toggle').setDescription('Active ou désactive les réponses')
      .addBooleanOption((o) => o.setName('enabled').setDescription('Activé').setRequired(true)))
    .addSubcommand((s) => s.setName('commands').setDescription('Autorise ou non les commandes demandées à Oly par message')
      .addBooleanOption((o) => o.setName('enabled').setDescription('Activé').setRequired(true)))
    .addSubcommand((s) => s.setName('channel').setDescription('Limite Oly à certains salons (vide = partout)')
      .addChannelOption((o) => o.setName('channel').setDescription('Salon').setRequired(true))
      .addBooleanOption((o) => o.setName('remove').setDescription('Retirer ce salon de la liste').setRequired(false)))
    .addSubcommand((s) => s.setName('all-channels').setDescription('Autorise Oly dans tous les salons'))
    .addSubcommand((s) => s.setName('persona').setDescription('Décris la personnalité d\'Oly (« aucun » = par défaut)')
      .addStringOption((o) => o.setName('text').setDescription('Ex : Oly est sarcastique, fan de foot, tutoie tout le monde').setRequired(true).setMaxLength(800)))
    .addSubcommand((s) => s.setName('word').setDescription('Change le mot déclencheur (« oly » par défaut)')
      .addStringOption((o) => o.setName('word').setDescription('Mot ou prénom').setRequired(true).setMinLength(2).setMaxLength(30)))
    .addSubcommand((s) => s.setName('cooldown').setDescription('Délai entre deux réponses au même membre')
      .addIntegerOption((o) => o.setName('seconds').setDescription('Secondes').setRequired(true).setMinValue(0).setMaxValue(600))),

  async execute(interaction, ctx) {
    await requireAdmin(interaction, ctx);
    const g = interaction.guildId;
    const actor = interaction.user.id;
    const o = interaction.options;
    const sub = o.getSubcommand();
    const reply = (e) => send(interaction, ephemeral({ embeds: [e] }));
    const set = (k, v) => ctx.settings.set(g, k, v, actor);

    if (sub === 'status') {
      const c = (await ctx.settings.get(g)).chat;
      const key = ctx.chat.available();
      return reply(embeds.info('💬 Chat « Oly »', `État : ${c.enabled ? '✅ activé' : '❌ désactivé'}\nClé API : ${key ? '✅ configurée' : '⚠️ **absente** — ajoute la variable `ANTHROPIC_API_KEY` sur Railway, sinon Oly reste muet'}\nMot déclencheur : **${c.triggerWord}**${c.replyToMentions ? ' (et mentions)' : ''}\nCommandes par message : ${c.commands ? '✅ oui' : '❌ non'}\nSalons : ${c.channelIds.length ? c.channelIds.map((id) => `<#${id}>`).join(' ') : 'tous'}\nDélai par membre : ${c.cooldownSec} s · Maximum : ${c.maxPerHour}/h\nPersonnalité : ${c.persona ? `> ${c.persona.slice(0, 300)}` : 'par défaut'}`));
    }
    if (sub === 'toggle') {
      const on = o.getBoolean('enabled', true);
      await set('chat.enabled', on ? 'oui' : 'non');
      return reply(embeds.success('Chat', on ? 'Oly répondra quand on prononce son nom.' : 'Oly ne répondra plus dans le chat.'));
    }
    if (sub === 'commands') {
      const on = o.getBoolean('enabled', true);
      await set('chat.commands', on ? 'oui' : 'non');
      return reply(embeds.success('Commandes par message', on ? `Écris par exemple « ${(await ctx.settings.get(g)).chat.triggerWord} mute @membre 5 min ». Chacun garde exactement ses droits habituels.` : 'Oly discute, mais n\'exécute plus de commandes.'));
    }
    if (sub === 'channel') {
      const ch = o.getChannel('channel', true);
      if (!ch.isTextBased?.()) throw new UserError('Choisis un salon textuel.');
      const cur = (await ctx.settings.get(g)).chat.channelIds;
      const next = o.getBoolean('remove') === true ? cur.filter((id) => id !== ch.id) : [...new Set([...cur, ch.id])];
      await set('chat.channelIds', next.length ? next.join(',') : 'aucun');
      return reply(embeds.success('Salons du chat', next.length ? next.map((id) => `<#${id}>`).join(' ') : 'Oly répond dans tous les salons.'));
    }
    if (sub === 'all-channels') {
      await set('chat.channelIds', 'aucun');
      return reply(embeds.success('Salons du chat', 'Oly répond dans tous les salons.'));
    }
    if (sub === 'persona') {
      const t = o.getString('text', true);
      await set('chat.persona', ['aucun', 'aucune', 'none'].includes(t.toLowerCase()) ? '' : t);
      return reply(embeds.success('Personnalité mise à jour', 'Les prochaines réponses suivront ce style (les règles de sécurité restent actives).'));
    }
    if (sub === 'word') {
      const w = o.getString('word', true).trim();
      await set('chat.triggerWord', w);
      return reply(embeds.success('Mot déclencheur', `Oly répond maintenant quand on écrit **${w}**.`));
    }
    await set('chat.cooldownSec', String(o.getInteger('seconds', true)));
    return reply(embeds.success('Délai mis à jour', `${o.getInteger('seconds')} s entre deux réponses au même membre.`));
  },
};
