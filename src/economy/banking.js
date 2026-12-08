'use strict';

module.exports = function createBanking(ctx) {
  const { db, settings } = ctx;

  /** Intérêts quotidiens sur les comptes bancaires, plafonnés par membre, journalisés. */
  async function applyBankInterest(guildId) {
    const eco = await settings.eco(guildId);
    if (eco.bankInterestDailyPct <= 0 || eco.bankInterestDailyCap <= 0) return 0;
    return db.transaction(async () => {
      const pct = eco.bankInterestDailyPct;
      const cap = eco.bankInterestDailyCap;
      await db.run(
        `INSERT INTO transactions(guild_id,user_id,type,wallet_delta,bank_delta,wallet_after,bank_after,note,created_at)
         SELECT guild_id, user_id, 'interest', 0, i, wallet, bank + i, 'Intérêts bancaires', ?
         FROM (SELECT guild_id, user_id, wallet, bank, MIN(CAST(bank * ? / 100.0 AS INTEGER), ?) AS i
               FROM users WHERE guild_id = ? AND bank > 0) WHERE i > 0`,
        [ctx.now(), pct, cap, guildId]);
      const r = await db.run(
        `UPDATE users SET bank = bank + MIN(CAST(bank * ? / 100.0 AS INTEGER), ?)
         WHERE guild_id = ? AND bank > 0`, [pct, cap, guildId]);
      return r.changes;
    });
  }

  return { applyBankInterest };
};
