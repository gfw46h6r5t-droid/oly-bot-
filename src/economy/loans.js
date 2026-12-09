'use strict';
const { UserError, InsufficientFunds } = require('../utils/errors');
const { assertAmount } = require('../utils/amounts');

const DAY = 86_400_000;

module.exports = function createLoans(ctx) {
  const { db, settings, accounts, inflation } = ctx;

  async function current(guildId, userId) {
    return db.get(`SELECT * FROM loans WHERE guild_id = ? AND user_id = ? AND status IN ('active','defaulted')
                   ORDER BY id DESC LIMIT 1`, [guildId, userId]);
  }

  async function limitFor(guildId, userId) {
    const eco = await settings.eco(guildId);
    const acc = await accounts.ensureAccount(guildId, userId);
    return Math.min(eco.loanMaxAmount, Math.max(eco.loanBaseLimit, Math.floor((acc.wallet + acc.bank) * eco.loanMaxNetWorthRatio)));
  }

  async function take(guildId, userId, amount) {
    const eco = await settings.eco(guildId);
    if (!eco.loanEnabled) throw new UserError('Les prêts sont désactivés sur ce serveur.');
    return db.transaction(async () => {
      const acc = await accounts.ensureAccount(guildId, userId);
      const now = ctx.now();
      if (acc.bankrupt_until > now) throw new UserError('Tu es en faillite : aucun prêt ne t\'est accordé pour le moment.');
      if (await current(guildId, userId)) throw new UserError('Tu as déjà un prêt en cours. Rembourse-le d\'abord.');
      const limit = await limitFor(guildId, userId);
      assertAmount(amount, { max: limit, label: 'Le prêt' });
      const due = now + eco.loanTermDays * DAY;
      const id = await db.insert(`INSERT INTO loans(guild_id,user_id,principal,balance,interest_pct,due_at,created_at) VALUES(?,?,?,?,?,?,?)`,
        [guildId, userId, amount, amount, eco.loanInterestDailyPct, due, now]);
      await accounts.adjust(guildId, userId, { wallet: amount }, { type: 'loan', note: `Prêt #${id}` });
      return { id, amount, dueAt: due, interestPct: eco.loanInterestDailyPct };
    });
  }

  async function repay(guildId, userId, amount) {
    return db.transaction(async () => {
      const loan = await current(guildId, userId);
      if (!loan) throw new UserError('Tu n\'as aucun prêt à rembourser.');
      const acc = await accounts.ensureAccount(guildId, userId);
      const n = Math.min(amount == null ? loan.balance : amount, loan.balance);
      assertAmount(n, { label: 'Le remboursement' });
      if (acc.wallet < n) throw new InsufficientFunds(`Il te faut ${n} en liquide pour ce remboursement (tu as ${acc.wallet}).`);
      await accounts.adjust(guildId, userId, { wallet: -n }, { type: 'loan_repay', note: `Prêt #${loan.id}` });
      const left = loan.balance - n;
      await db.run('UPDATE loans SET balance = ?, status = ?, closed_at = ? WHERE id = ?',
        [left, left === 0 ? 'repaid' : loan.status, left === 0 ? ctx.now() : null, loan.id]);
      return { paid: n, left, closed: left === 0 };
    });
  }

  /** Intérêts journaliers sur les prêts actifs (les prêts en défaut n'accumulent plus d'intérêts). */
  async function applyInterest(guildId) {
    await db.run(`UPDATE loans SET balance = balance + CAST(balance * interest_pct / 100.0 AS INTEGER)
                  WHERE guild_id = ? AND status = 'active'`, [guildId]);
  }

  /** Saisie : liquide, puis banque, puis objets (revendus à la valeur de saisie). */
  async function seize(loanId) {
    return db.transaction(async () => {
      const loan = await db.get('SELECT * FROM loans WHERE id = ?', [loanId]);
      if (!loan || loan.status !== 'active') return null;
      const { guild_id: g, user_id: u } = loan;
      const eco = await settings.eco(g);
      const acc = await accounts.ensureAccount(g, u);
      let owed = loan.balance;
      const summary = { loanId, userId: u, wallet: 0, bank: 0, items: [], holdings: [], remaining: 0, itemValue: 0 };

      const fromWallet = Math.min(acc.wallet, owed);
      if (fromWallet > 0) { await accounts.adjust(g, u, { wallet: -fromWallet }, { type: 'seizure', note: `Saisie prêt #${loanId}` }); owed -= fromWallet; summary.wallet = fromWallet; }
      const fromBank = Math.min(acc.bank, owed);
      if (fromBank > 0) { await accounts.adjust(g, u, { bank: -fromBank }, { type: 'seizure', note: `Saisie prêt #${loanId}` }); owed -= fromBank; summary.bank = fromBank; }

      if (owed > 0) {
        const index = await inflation.getIndex(g);
        const stock = await db.all(`SELECT i.quantity, s.id, s.name, s.price, s.role_id FROM inventory i JOIN shop_items s ON s.id = i.item_id
                                    WHERE i.guild_id = ? AND i.user_id = ?`, [g, u]);
        stock.sort((a, b) => b.price - a.price);
        for (const it of stock) {
          const unit = Math.floor((inflation.scale(it.price, index) * eco.loanSeizeItemPct) / 100);
          if (unit <= 0) continue;
          let taken = 0;
          while (taken < it.quantity && owed > 0) { taken += 1; owed -= unit; }
          if (taken === 0) continue;
          if (taken === it.quantity) await db.run('DELETE FROM inventory WHERE guild_id = ? AND user_id = ? AND item_id = ?', [g, u, it.id]);
          else await db.run('UPDATE inventory SET quantity = quantity - ? WHERE guild_id = ? AND user_id = ? AND item_id = ?', [taken, g, u, it.id]);
          summary.items.push({ name: it.name, quantity: taken, value: unit * taken, roleId: taken === it.quantity ? it.role_id : null });
          summary.itemValue += unit * taken;
          if (owed <= 0) break;
        }
        if (owed > 0 && ctx.market) { // puis les positions boursières et cryptos
          const sold = await ctx.market.seizeHoldings(g, u, owed, eco.loanSeizeItemPct);
          owed -= sold.value;
          summary.holdings = sold.items;
          summary.itemValue += sold.value;
        }
        if (owed > 0 && ctx.property) { // puis l'immobilier et les véhicules
          const sold = await ctx.property.seize(g, u, owed, eco.loanSeizeItemPct);
          owed -= sold.value;
          summary.properties = sold.items;
          summary.itemValue += sold.value;
        }
        if (owed < 0) { // trop-perçu : la différence est rendue en liquide
          await accounts.adjust(g, u, { wallet: -owed }, { type: 'refund', note: `Rendu de monnaie saisie #${loanId}` });
          owed = 0;
        }
      }
      summary.remaining = owed;
      await db.run('UPDATE loans SET balance = ?, status = ?, closed_at = ? WHERE id = ?',
        [owed, owed === 0 ? 'repaid' : 'defaulted', ctx.now(), loanId]);
      return summary;
    });
  }

  async function processOverdue(guildId) {
    const due = await db.all(`SELECT id FROM loans WHERE guild_id = ? AND status = 'active' AND due_at <= ?`, [guildId, ctx.now()]);
    const results = [];
    for (const l of due) {
      const r = await seize(l.id);
      if (r) results.push(r);
    }
    return results;
  }

  return { current, limitFor, take, repay, applyInterest, seize, processOverdue };
};
