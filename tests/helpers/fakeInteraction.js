'use strict';
const { EPHEMERAL } = { EPHEMERAL: 64 };

/** Fausse interaction slash : enregistre les réponses, simule les clics de confirmation. */
function makeInteraction(ctx, { guildId = 'guild1', user, sub = null, options = {}, admin = false, click = 'yes', clients } = {}) {
  const u = { id: user, username: `name_${user}`, displayName: `Name ${user}`, bot: false, displayAvatarURL: () => 'https://cdn/x.png' };
  const resolveUser = (id) => (typeof id === 'object' ? id : { id, username: `name_${id}`, displayName: `Name ${id}`, bot: false, displayAvatarURL: () => '' });
  const out = { replies: [], edits: [] };
  const roleLog = [];
  const i = {
    id: `int-${Math.random().toString(36).slice(2)}`,
    guildId, user: u, inGuild: () => true, deferred: false, replied: false,
    client: { ctx, commands: new Map() },
    memberPermissions: { has: (p) => admin && p === 'Administrator' },
    member: { roles: { cache: new Map() } },
    guild: { members: { fetch: async (id) => ({ roles: { add: async (r) => roleLog.push(['add', id, r]), remove: async (r) => roleLog.push(['remove', id, r]) } }) } },
    options: {
      getSubcommand: () => sub,
      getString: (k) => options[k] ?? null, getInteger: (k) => options[k] ?? null, getNumber: (k) => options[k] ?? null,
      getBoolean: (k) => options[k] ?? null,
      getUser: (k) => (options[k] ? resolveUser(options[k]) : null),
      getRole: (k) => (options[k] ? { id: options[k] } : null),
      getChannel: (k) => (options[k] ? { id: options[k], isTextBased: () => true } : null),
      getFocused: () => options.focused ?? '',
    },
    async reply(p) { i.replied = true; out.replies.push(p); },
    async editReply(p) { out.edits.push(p); },
    async fetchReply() {
      return {
        awaitMessageComponent: async () => ({ customId: `cf:${i.id}:${click}`, user: u, deferUpdate: async () => {} }),
        createMessageComponentCollector: () => ({ on() {}, stop() {} }),
      };
    },
  };
  i.out = out; i.roleLog = roleLog;
  i.last = () => (out.edits.at(-1) ?? out.replies.at(-1));
  i.text = () => JSON.stringify(i.last()?.embeds?.map((e) => e.toJSON()) ?? []);
  void EPHEMERAL;
  return i;
}
module.exports = { makeInteraction };
