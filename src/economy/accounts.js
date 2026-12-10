'use strict';
const seed = require('../config/seed');
const { UserError, InsufficientFunds } = require('../utils/errors');
const { assertAmount, MAX_BALANCE } = require('../utils/amounts');

const DAY = 86_400_000;

module.exports = function createAccounts(ctx) {
  const { db, settings } = ctx;

  /** Crée l'état du serveur et ses données par défaut (métiers, boutique) une seule fois. */
  async function ensureGuild(guildId) {
    await db.transaction(async () => {
      const now = ctx.now();
      await db.run(
        `INSERT INTO guild_state(guild_id, created_at, last_inflation_at, last_interest_at) VALUES(?,?,?,?)
         ON CONFLICT(guild_id) DO NOTHING`, [guildId, now, now, now]);
      const claimed = await db.run('UPDATE guild_state SET seeded = 1 WHERE guild_id = ? AND seeded = 0', [guildId]);
      if (claimed.changes === 1) {
        for (const j of seed.jobs) {
          await db.run(`INSERT INTO jobs(guild_id,name,emoji,description,pay_min,pay_max,min_works) VALUES(?,?,?,?,?,?,?)
                        ON CONFLICT DO NOTHING`, [guildId, j.name, j.emoji, j.description, j.payMin, j.payMax, j.minWorks]);
        }
        for (const i of seed.items) {
          await db.run(`INSERT INTO shop_items(guild_id,name,emoji,description,price,stock) VALUES(?,?,?,?,?,?)
                        ON CONFLICT DO NOTHING`, [guildId, i.name, i.emoji, i.description, i.price, i.stock]);
        }
      }
    });
  }

  async function ensureAccount(guildId, userId) {
    return db.transaction(async () => {
      let row = await db.get('SELECT * FROM users WHERE guild_id = ? AND user_id = ?', [guildId, userId]);
      if (row) return row;
      await ensureGuild(guildId);
      const eco = await settings.eco(guildId);
      const now = ctx.now();
      await db.run('INSERT INTO users(guild_id,user_id,wallet,bank,created_at) VALUES(?,?,?,?,?)',
        [guildId, userId, eco.startingWallet, eco.startingBank, now]);
      if (eco.startingWallet + eco.startingBank > 0) {
        await db.run(`INSERT INTO transactions(guild_id,user_id,type,wallet_delta,bank_delta,wallet_after,bank_after,note,created_at)
                      VALUES(?,?,?,?,?,?,?,?,?)`,
        [guildId, userId, 'start', eco.startingWallet, eco.startingBank, eco.startingWallet, eco.startingBank, 'Ouverture du compte', now]);
      }
      row = await db.get('SELECT * FROM users WHERE guild_id = ? AND user_id = ?', [guildId, userId]);
      return row;
    });
  }

  const getAccount = ensureAccount;

  /**
   * Seule porte d'entrée pour modifier un solde : vérifie, met à jour et journalise
   * dans une même transaction. Aucun solde ne peut devenir négatif.
   */
  async function adjust(guildId, userId, { wallet = 0, bank = 0 }, { type, note = null, counterpartyId = null }) {
    return db.transaction(async () => {
      const acc = await ensureAccount(guildId, userId);
      const w = acc.wallet + wallet;
      const b = acc.bank + bank;
      if (!Number.isSafeInteger(w) || !Number.isSafeInteger(b)) throw new UserError('Opération invalide.');
      if (w < 0) throw new InsufficientFunds('Tu n\'as pas assez d\'argent liquide.');
      if (b < 0) throw new InsufficientFunds('Tu n\'as pas assez d\'argent en banque.');
      if (w > MAX_BALANCE || b > MAX_BALANCE) throw new UserError('Plafond de richesse atteint.');
      await db.run('UPDATE users SET wallet = ?, bank = ? WHERE guild_id = ? AND user_id = ?', [w, b, guildId, userId]);
      await db.run(`INSERT INTO transactions(guild_id,user_id,type,wallet_delta,bank_delta,wallet_after,bank_after,counterparty_id,note,created_at)
                    VALUES(?,?,?,?,?,?,?,?,?,?)`, [guildId, userId, type, wallet, bank, w, b, counterpartyId, note, ctx.now()]);
      return { wallet: w, bank: b };
    });
  }

  async function addTreasury(guildId, amount) {
    if (amount <= 0) return;
    await ensureGuild(guildId);
    await db.run('UPDATE guild_state SET treasury = treasury + ? WHERE guild_id = ?', [amount, guildId]);
  }

  async function deposit(guildId, userId, amount) {
    return db.transaction(async () => {
      const acc = await ensureAccount(guildId, userId);
      const n = amount == null ? acc.wallet : amount;
      assertAmount(n, { label: 'Le montant' });
      return adjust(guildId, userId, { wallet: -n, bank: n }, { type: 'deposit', note: 'Dépôt en banque' }).then((r) => ({ ...r, amount: n }));
    });
  }

  async function withdraw(guildId, userId, amount) {
    return db.transaction(async () => {
      const acc = await ensureAccount(guildId, userId);
      const n = amount == null ? acc.bank : amount;
      assertAmount(n, { label: 'Le montant' });
      return adjust(guildId, userId, { wallet: n, bank: -n }, { type: 'withdraw', note: 'Retrait de la banque' }).then((r) => ({ ...r, amount: n }));
    });
  }

  async function debtOf(guildId, userId) {
    const r = await db.get(`SELECT COALESCE(SUM(balance),0) AS debt FROM loans
                            WHERE guild_id = ? AND user_id = ? AND status IN ('active','defaulted')`, [guildId, userId]);
    return r.debt;
  }

  async function transfer(guildId, fromId, toId, amount) {
    if (fromId === toId) throw new UserError('Tu ne peux pas te faire un virement à toi-même.');
    const eco = await settings.eco(guildId);
    assertAmount(amount, { min: eco.transferMin, max: eco.transferMax, label: 'Le virement' });
    return db.transaction(async () => {
      if ((await settings.eco(guildId)).blockTransferWhileIndebted && (await debtOf(guildId, fromId))) throw new UserError('Tu ne peux pas faire de virement tant que tu as un prêt en cours.');
      const since = ctx.now() - DAY;
      const sent = await db.get(`SELECT COALESCE(-SUM(wallet_delta),0) AS s FROM transactions
                                 WHERE guild_id = ? AND user_id = ? AND type = 'transfer_out' AND created_at > ?`, [guildId, fromId, since]);
      if (sent.s + amount > eco.transferDailyLimit) {
        throw new UserError(`Limite de virements sur 24 h atteinte (${eco.transferDailyLimit} ${eco.currencySymbol}).`);
      }
      await ensureAccount(guildId, toId);
      const tax = Math.floor((amount * eco.transferTaxPct) / 100);
      const net = amount - tax;
      await adjust(guildId, fromId, { wallet: -amount }, { type: 'transfer_out', counterpartyId: toId, note: tax ? `Taxe ${tax}` : null });
      await adjust(guildId, toId, { wallet: net }, { type: 'transfer_in', counterpartyId: fromId });
      await addTreasury(guildId, tax);
      return { amount, tax, net };
    });
  }

  async function history(guildId, userId, { page = 0, size = 10 } = {}) {
    const total = (await db.get('SELECT COUNT(*) AS c FROM transactions WHERE guild_id = ? AND user_id = ?', [guildId, userId])).c;
    const rows = await db.all(`SELECT * FROM transactions WHERE guild_id = ? AND user_id = ?
                               ORDER BY id DESC LIMIT ? OFFSET ?`, [guildId, userId, size, page * size]);
    return { rows, total, pages: Math.max(1, Math.ceil(total / size)) };
  }

  return { ensureGuild, ensureAccount, getAccount, adjust, addTreasury, deposit, withdraw, transfer, debtOf, history };
};
