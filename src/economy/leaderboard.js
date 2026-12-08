'use strict';
module.exports = function createLeaderboard(ctx) {
  const { db, accounts } = ctx;

  async function richest(guildId, { page = 0, size = 10 } = {}) {
    await accounts.ensureGuild(guildId);
    const total = (await db.get('SELECT COUNT(*) AS c FROM users WHERE guild_id = ?', [guildId])).c;
    const rows = await db.all(`SELECT user_id, wallet, bank, (wallet + bank) AS total FROM users
                               WHERE guild_id = ? ORDER BY (wallet + bank) DESC, created_at ASC LIMIT ? OFFSET ?`,
    [guildId, size, page * size]);
    return { rows, total, pages: Math.max(1, Math.ceil(total / size)) };
  }

  async function rankOf(guildId, userId) {
    const acc = await accounts.ensureAccount(guildId, userId);
    const r = await db.get('SELECT COUNT(*) + 1 AS rank FROM users WHERE guild_id = ? AND (wallet + bank) > ?', [guildId, acc.wallet + acc.bank]);
    return r.rank;
  }

  async function serverWealth(guildId) {
    await accounts.ensureGuild(guildId);
    const a = await db.get(`SELECT COALESCE(SUM(wallet),0) AS wallet, COALESCE(SUM(bank),0) AS bank, COUNT(*) AS members
                            FROM users WHERE guild_id = ?`, [guildId]);
    const c = await db.get(`SELECT COALESCE(SUM(treasury),0) AS t FROM companies WHERE guild_id = ? AND status = 'active'`, [guildId]);
    const s = await db.get('SELECT treasury FROM guild_state WHERE guild_id = ?', [guildId]);
    return { wallet: a.wallet, bank: a.bank, members: a.members, companies: c.t, treasury: s.treasury,
      total: a.wallet + a.bank + c.t };
  }

  return { richest, rankOf, serverWealth };
};
