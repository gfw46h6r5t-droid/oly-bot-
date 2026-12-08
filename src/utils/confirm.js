'use strict';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const embeds = require('./embeds');
const { EPHEMERAL } = require('./discord');

/**
 * Demande une confirmation par boutons (réservée à l'auteur, expire après `time` ms).
 * Retourne true si confirmé. En cas d'annulation/expiration, le message est mis à jour ;
 * si confirmé, l'appelant doit ensuite faire `interaction.editReply(...)`.
 */
async function confirm(interaction, embed, { label = 'Confirmer', time = 30_000, danger = false } = {}) {
  const key = `cf:${interaction.id}`;
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`${key}:yes`).setLabel(label).setStyle(danger ? ButtonStyle.Danger : ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`${key}:no`).setLabel('Annuler').setStyle(ButtonStyle.Secondary),
  );
  await interaction.reply({ embeds: [embed], components: [row], flags: EPHEMERAL });
  const message = await interaction.fetchReply();
  try {
    const click = await message.awaitMessageComponent({
      filter: (i) => i.user.id === interaction.user.id && i.customId.startsWith(key),
      time,
    });
    await click.deferUpdate();
    if (click.customId.endsWith(':yes')) return true;
    await interaction.editReply({ embeds: [embeds.info('Opération annulée')], components: [] });
    return false;
  } catch {
    await interaction.editReply({ embeds: [embeds.info('Confirmation expirée', 'Aucune opération n\'a été effectuée.')], components: [] }).catch(() => {});
    return false;
  }
}

module.exports = { confirm };
