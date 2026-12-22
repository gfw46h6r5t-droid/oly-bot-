'use strict';
const { UserError } = require('../utils/errors');

/** Un message public ne peut pas être « éphémère » et ne doit notifier personne sans que la commande le demande. */
function toMessage(payload) {
  const p = typeof payload === 'string' ? { content: payload } : { ...payload };
  delete p.flags;
  delete p.ephemeral;
  delete p.withResponse;
  p.allowedMentions = { parse: [], ...(p.allowedMentions ?? {}), repliedUser: false };
  return p;
}

/**
 * Interaction « virtuelle » : permet d'exécuter une commande slash existante à partir d'un message.
 * L'auteur, ses permissions et le salon sont ceux du message : la commande applique donc ses propres vérifications.
 */
function virtualInteraction(message, { commandName, subcommand = null, values = {}, id = message.id }) {
  let answer = null; // message de réponse du bot
  const need = (name, required, v) => {
    if (v === undefined || v === null) {
      if (required) throw new UserError(`Il manque une information : ${name}.`);
      return null;
    }
    return v;
  };
  const get = (name, required = false) => need(name, required, values[name]);
  const i = {
    id, commandName, virtual: true,
    client: message.client, guild: message.guild, guildId: message.guild.id,
    channel: message.channel, channelId: message.channelId ?? message.channel?.id,
    user: message.author, member: message.member,
    memberPermissions: message.member?.permissionsIn?.(message.channel) ?? message.member?.permissions ?? null,
    createdTimestamp: message.createdTimestamp,
    deferred: false, replied: false,
    inGuild: () => true, isChatInputCommand: () => true, isAutocomplete: () => false,
    options: {
      getSubcommand: () => subcommand, getSubcommandGroup: () => null,
      getString: get, getInteger: get, getNumber: get, getBoolean: get, getRole: get, getChannel: get,
      getUser: (n, r) => need(n, r, values[n]?.user),
      getMember: (n) => values[n]?.member ?? null,
    },
    async deferReply() { i.deferred = true; message.channel.sendTyping?.()?.catch?.(() => {}); },
    // Une nouvelle réponse remplace entièrement la précédente (ex. la demande de confirmation et ses boutons).
    async reply(payload) { return answer ? i.editReply({ content: '', embeds: [], components: [], ...payload }) : i.editReply(payload); },
    async editReply(payload) {
      const p = toMessage(payload);
      answer = answer ? await answer.edit(p) : await message.reply(p);
      i.replied = true;
      return answer;
    },
    async followUp(payload) { return message.channel.send(toMessage(payload)); },
    async deleteReply() { await answer?.delete?.(); answer = null; },
    async fetchReply() { return answer; },
    async showModal() { throw new UserError('Cette action demande un formulaire : utilise la commande slash.'); },
  };
  return i;
}

module.exports = { virtualInteraction, toMessage };
