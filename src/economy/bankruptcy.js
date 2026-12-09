'use strict';
const { UserError } = require('../utils/errors');

module.exports = function createBankruptcy(ctx) {
  const { db, settings, accounts, loans, companies } = ctx;

  async function status(guildId, userId) {
    const acc = await accounts.ensureAccount(guildId, userId);
    const debt = await accounts.debtOf(guildId, userId);
    const inv = await db.get('SELECT COUNT(*) AS c FROM inventory WHERE guild_id = ? AND user_id = ?', [guildId, userId]);
    const pf = ctx.market ? await ctx.market.portfolio(guildId, userId) : { value: 0, reserved: 0 };
    return { debt, assets: acc.wallet + acc.bank + pf.value + pf.reserved, canDeclare: debt > 0 && debt > acc.wallet + acc.bank + pf.value + pf.reserved, items: inv.c, bankruptUntil: acc.bankrupt_until };
  }

  /**
   * Faillite personnelle : possible uniquement si la dette dépasse l'argent détenu.
   * Tout est saisi (argent, inventaire, métier, entreprises) et la dette est effacée.
   */
  async function declare(guildId, userId) {
    const eco = await settings.eco(guildId);
    return db.transaction(async () => {
      const s = await status(guildId, userId);
      if (!s.canDeclare) {
        throw new UserError(s.debt === 0
          ? 'Tu n\'as aucune dette : la faillite n\'est possible que si tes dettes dépassent ton argent.'
          : 'Tu peux encore payer tes dettes : la faillite n\'est pas autorisée.');
      }
      if (ctx.market) await ctx.market.wipeUser(guildId, userId);
      if (ctx.property) await ctx.property.wipeUser(guildId, userId);
      const acc = await accounts.getAccount(guildId, userId);
      if (acc.wallet + acc.bank > 0) {
        await accounts.adjust(guildId, userId, { wallet: -acc.wallet, bank: -acc.bank }, { type: 'bankruptcy', note: 'Liquidation des actifs' });
      }
      const roleIds = (await db.all(`SELECT DISTINCT s.role_id FROM inventory i JOIN shop_items s ON s.id = i.item_id
                                     WHERE i.guild_id = ? AND i.user_id = ? AND s.role_id IS NOT NULL`, [guildId, userId])).map((r) => r.role_id);
      await db.run('DELETE FROM inventory WHERE guild_id = ? AND user_id = ?', [guildId, userId]);
      await db.run(`UPDATE loans SET status = 'bankrupt', balance = 0, closed_at = ? WHERE guild_id = ? AND user_id = ? AND status IN ('active','defaulted')`,
        [ctx.now(), guildId, userId]);
      await db.run('DELETE FROM company_employees WHERE guild_id = ? AND user_id = ?', [guildId, userId]);
      const mine = await db.all(`SELECT id FROM companies WHERE guild_id = ? AND owner_id = ? AND status = 'active'`, [guildId, userId]);
      for (const c of mine) await companies.bankrupt(c.id);
      const until = ctx.now() + eco.bankruptcyCooldownDays * 86_400_000;
      await db.run('UPDATE users SET job_id = NULL, works_count = 0, bankrupt_until = ? WHERE guild_id = ? AND user_id = ?', [until, guildId, userId]);
      return { clearedDebt: s.debt, seizedCash: acc.wallet + acc.bank, companies: mine.length, until, roleIds };
    });
  }

  return { status, declare };
};
