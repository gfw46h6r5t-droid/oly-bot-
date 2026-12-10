'use strict';

/** Faux serveur Discord : enregistre les appels (bannir, expulser, supprimer…) pour les vérifier en test. */
function makeGuild({ id = 'guild1', ownerId = 'owner', botPos = 50, name = 'Serveur test' } = {}) {
  const calls = [];
  const sent = []; // messages envoyés dans les salons
  const members = new Map();
  const channels = new Map();
  const guild = { id, name, ownerId, calls, sent, client: { user: { id: 'botid' } } };

  const failing = new Set(); // actions à faire échouer (code 50013)
  guild.fail = (a) => failing.add(a);
  const run = (action, args) => {
    calls.push([action, ...args]);
    if (failing.has(action)) { const e = new Error('Missing Permissions'); e.code = 50013; throw e; }
  };

  function makeChannel(cid, extra = {}) {
    const msgs = [];
    const ch = {
      id: cid, guild, name: `chan-${cid}`, isTextBased: () => true, parentId: null, msgs,
      async send(p) { sent.push({ channel: cid, ...p }); return { id: `m${sent.length}`, delete: async () => {} }; },
      async bulkDelete(arg) { const n = typeof arg === 'number' ? Math.min(arg, msgs.length) : arg.length; run('bulkDelete', [cid, n]); return { size: n }; },
      messages: { fetch: async ({ limit, before }) => {
        const start = before ? msgs.findIndex((m) => m.id === before) + 1 : 0;
        return new Map(msgs.slice(start, start + limit).map((m, i) => [m.id ?? String(start + i), m]));
      } },
      permissionOverwrites: {
        edit: async (role, perms, opts) => { run('overwrite', [cid, perms, opts?.reason]); ch.overwrites.set(role, perms); },
        delete: async (role, why) => { run('overwriteDelete', [cid, role, why]); ch.overwrites.delete(role); },
      },
      overwrites: new Map(),
      async delete(why) { run('channelDelete', [cid, why]); channels.delete(cid); ch.deleted = true; },
      async setName(n) { ch.name = n; run('rename', [cid, n]); },
      async setRateLimitPerUser(s) { run('slowmode', [cid, s]); },
      ...extra,
    };
    channels.set(cid, ch);
    return ch;
  }

  function makeMember(uid, { pos = 1, bot = false, perms = [], roleIds = [], createdAt = Date.now() - 400 * 86_400_000, dmFails = false } = {}) {
    const user = { id: uid, username: `u_${uid}`, tag: `u_${uid}#0001`, displayName: `U ${uid}`, bot, createdTimestamp: createdAt,
      send: async (p) => { if (dmFails) throw new Error('DM fermés'); calls.push(['dm', uid, JSON.stringify(p.embeds?.map((e) => e.toJSON?.() ?? e))]); } };
    const roles = { cache: new Map(roleIds.map((r) => [r, { id: r }])), highest: { position: pos },
      add: async (r, why) => { run('roleAdd', [uid, r, why]); roles.cache.set(r, { id: r }); }, remove: async (r, why) => { run('roleRemove', [uid, r, why]); roles.cache.delete(r); }, set: async (r, why) => run('roleSet', [uid, r, why]) };
    const m = {
      id: uid, user, guild, roles, permissions: { has: (p) => perms.includes(p) || perms.includes('Administrator') },
      timedOut: false,
      isCommunicationDisabled() { return m.timedOut; },
      async kick(why) { run('kick', [uid, why]); }, async timeout(ms, why) { run('timeout', [uid, ms, why]); m.timedOut = ms != null; },
      async setNickname(n, why) { run('nickname', [uid, n, why]); },
    };
    members.set(uid, m);
    return m;
  }

  guild.makeMember = makeMember;
  guild.makeChannel = makeChannel;
  guild.members = {
    cache: members,
    me: makeMember('botid', { pos: botPos, bot: true }),
    fetch: async (uid) => { const m = members.get(uid); if (!m) { const e = new Error('Unknown Member'); e.code = 10007; throw e; } return m; },
    ban: async (uid, o) => run('ban', [uid, o.reason, o.deleteMessageSeconds]),
    unban: async (uid, why) => run('unban', [uid, why]),
  };
  let nextChan = 1;
  guild.channels = {
    fetch: async (cid) => channels.get(cid) ?? null, cache: channels,
    async create(opts) {
      run('channelCreate', [opts]);
      const cid = `9000000000000${String(nextChan++).padStart(4, '0')}`;
      const ch = makeChannel(cid, { name: opts.name, parentId: opts.parent ?? null, topic: opts.topic, createdWith: opts });
      const base = ch.send;
      ch.send = async (p) => { const r = await base(p); ch.msgs.unshift({ id: r.id, author: { id: 'botid', username: 'bot', bot: true }, content: p.content ?? '', embeds: p.embeds ?? [], createdTimestamp: Date.now() }); return r; };
      for (const ow of opts.permissionOverwrites ?? []) ch.overwrites.set(ow.id, { allow: ow.allow, deny: ow.deny });
      return ch;
    },
  };
  guild.roles = { everyone: { id } };
  guild.auditEntries = [];
  guild.fetchAuditLogs = async () => ({ entries: new Map(guild.auditEntries.map((e, i) => [String(i), e])) });
  guild.owner = makeMember(ownerId, { pos: 100, perms: ['Administrator'] });
  return guild;
}
module.exports = { makeGuild };
