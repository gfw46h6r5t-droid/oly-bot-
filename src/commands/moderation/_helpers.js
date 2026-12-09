'use strict';
const embeds = require('../../utils/embeds');
const { UserError } = require('../../utils/errors');
const { modLog, mapDiscordError } = require('../../moderation/actions');

const userOption = (o, desc = 'Le membre') => o.setName('user').setDescription(desc).setRequired(true);
const reasonOption = (o) => o.setName('reason').setDescription('Raison (visible dans le dossier et par le membre)').setRequired(false).setMaxLength(300);
const channelOption = (o, desc = 'Salon (celui-ci par défaut)') => o.setName('channel').setDescription(desc).setRequired(false);

/** Membre ciblé : { user, member (ou null s'il a quitté le serveur) }. */
async function resolveTarget(interaction, name = 'user') {
  const user = interaction.options.getUser(name, true);
  let member = interaction.options.getMember?.(name) ?? null;
  if (!member) member = await interaction.guild.members.fetch(user.id).catch(() => null);
  return { user, member };
}

async function resolveChannel(interaction) {
  const ch = interaction.options.getChannel('channel') ?? interaction.channel;
  if (!ch || !ch.isTextBased?.()) throw new UserError('Choisis un salon textuel.');
  return ch;
}

/** Exécute un appel Discord en traduisant les erreurs d'API. */
async function discord(fn) {
  try { return await fn(); } catch (err) { throw mapDiscordError(err); }
}

/** Trace une action de modération (sans dossier) dans le salon de logs. */
const logAction = (interaction, ctx, title, text) => modLog(ctx, interaction.guild, embeds.info(title, `${text}\nPar <@${interaction.user.id}>`));

module.exports = { userOption, reasonOption, channelOption, resolveTarget, resolveChannel, discord, logAction };
