'use strict';
const { UserError } = require('../utils/errors');
const { assertAmount } = require('../utils/amounts');

module.exports = function createEconomyAdmin(ctx) {
  const { db, accounts, audit } = ctx;

  async function give(guildId, actorId, userId, amount) {
    assertAmount(amount);
    const r = await db.transaction(async () => {
      const res = await accounts.adjust(guildId, userId, { wallet: amount }, { type: 'admin_give', counterpartyId: actorId, note: 'Ajout par un administrateur' });
      await audit.log(guildId, actorId, 'economy.give', { userId, amount });
      return res;
    });
    return r;
  }

  async function take(guildId, actorId, userId, amount) {
    assertAmount(amount);
    return db.transaction(async () => {
      const res = await accounts.adjust(guildId, userId, { wallet: -amount }, { type: 'admin_take', counterpartyId: actorId, note: 'Retrait par un administrateur' });
      await audit.log(guildId, actorId, 'economy.take', { userId, amount });
      return res;
    });
  }

  /** Remet un membre à zéro : compte, inventaire, prêts, emploi et entreprises possédées. L'historique des transactions est conservé. */
  async function resetUser(guildId, actorId, userId) {
    return db.transaction(async () => {
      const acc = await db.get('SELECT 1 FROM users WHERE guild_id = ? AND user_id = ?', [guildId, userId]);
      if (!acc) throw new UserError('Ce membre n\'a pas de compte.');
      if (ctx.market) await ctx.market.wipeUser(guildId, userId);
      if (ctx.property) await ctx.property.wipeUser(guildId, userId);
      await db.run('DELETE FROM companies WHERE guild_id = ? AND owner_id = ?', [guildId, userId]);
      await db.run('DELETE FROM company_employees WHERE guild_id = ? AND user_id = ?', [guildId, userId]);
      await db.run('DELETE FROM loans WHERE guild_id = ? AND user_id = ?', [guildId, userId]);
      await db.run('DELETE FROM inventory WHERE guild_id = ? AND user_id = ?', [guildId, userId]);
      await db.run('DELETE FROM users WHERE guild_id = ? AND user_id = ?', [guildId, userId]);
      await audit.log(guildId, actorId, 'economy.reset_user', { userId });
    });
  }

  return { give, take, resetUser };
};
