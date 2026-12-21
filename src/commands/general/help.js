'use strict';
const { SlashCommandBuilder } = require('discord.js');
const embeds = require('../../utils/embeds');
const { icons } = require('../../config/theme');
const { send, ephemeral } = require('../../utils/discord');

const MODULE_LABELS = { economy: '💰 Économie', stocks: '📈 Bourse', crypto: '🪙 Crypto', casino: '🎰 Casino', property: '🏠 Immobilier', moderation: '🛡️ Modération', welcome: '👋 Bienvenue', tickets: '🎫 Tickets', levels: '⭐ Niveaux', chat: '💬 Chat Oly', stats: '📊 Statistiques', invites: '📣 Invitations', admin: '⚙️ Administration', general: '📖 Général' };

module.exports = {
  module: 'general',
  data: new SlashCommandBuilder().setName('help').setDescription('Liste des commandes disponibles'),
  async execute(interaction, ctx) {
    const groups = new Map();
    for (const cmd of interaction.client.commands.values()) {
      if (!(await ctx.settings.isModuleEnabled(interaction.guildId, cmd.module))) continue;
      const json = cmd.data.toJSON();
      const subs = (json.options || []).filter((o) => o.type === 1).map((o) => o.name);
      const label = `\`/${json.name}\`${subs.length ? ` _(${subs.join(', ')})_` : ''} — ${json.description}`;
      if (!groups.has(cmd.module)) groups.set(cmd.module, []);
      groups.get(cmd.module).push(label);
    }
    const e = embeds.info(`${icons.help} Aide`, 'Voici les commandes disponibles sur ce serveur.');
    for (const [mod, lines] of groups) {
      let chunk = '';
      let first = true;
      const flush = () => { e.addFields({ name: first ? (MODULE_LABELS[mod] ?? mod) : '\u200b', value: chunk }); first = false; chunk = ''; };
      for (const line of lines.sort()) {
        if ((chunk + line).length > 950) flush();
        chunk += `${line}\n`;
      }
      if (chunk) flush();
    }
    await send(interaction, ephemeral({ embeds: [e] }));
  },
};
