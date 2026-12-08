'use strict';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { EPHEMERAL } = require('./discord');

/**
 * Affichage paginé par boutons. `render(page)` retourne { embed, pages }.
 * Seul l'auteur de la commande peut naviguer.
 */
async function paginate(interaction, render, { ephemeral = false, time = 120_000 } = {}) {
  let page = 0;
  const key = `pg:${interaction.id}`;
  const build = async () => {
    const { embed, pages } = await render(page);
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`${key}:prev`).setLabel('◀').setStyle(ButtonStyle.Secondary).setDisabled(page <= 0),
      new ButtonBuilder().setCustomId(`${key}:next`).setLabel('▶').setStyle(ButtonStyle.Secondary).setDisabled(page >= pages - 1),
    );
    return { embeds: [embed], components: pages > 1 ? [row] : [] };
  };
  await interaction.reply({ ...(await build()), ...(ephemeral ? { flags: EPHEMERAL } : {}) });
  const message = await interaction.fetchReply();
  const collector = message.createMessageComponentCollector({ filter: (i) => i.user.id === interaction.user.id && i.customId.startsWith(key), time });
  collector.on('collect', async (i) => {
    page += i.customId.endsWith(':next') ? 1 : -1;
    page = Math.max(0, page);
    try { await i.update(await build()); } catch { /* message supprimé */ }
  });
  collector.on('end', () => { interaction.editReply({ components: [] }).catch(() => {}); });
}

module.exports = { paginate };
