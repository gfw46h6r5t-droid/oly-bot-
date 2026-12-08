'use strict';
module.exports = function createAudit(ctx) {
  async function log(guildId, actorId, action, details = {}) {
    await ctx.db.run('INSERT INTO audit_log(guild_id, actor_id, action, details, created_at) VALUES(?,?,?,?,?)',
      [guildId, actorId ?? null, action, JSON.stringify(details), ctx.now()]);
  }
  return { log };
};
