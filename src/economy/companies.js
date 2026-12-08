'use strict';
const { UserError } = require('../utils/errors');
const { assertAmount } = require('../utils/amounts');
const { cleanName, cleanText, cleanUrl } = require('../utils/validate');

const H = 3_600_000;

module.exports = function createCompanies(ctx) {
  const { db, settings, accounts, inflation } = ctx;

  async function get(guildId, nameOrId) {
    const asId = /^\d+$/.test(String(nameOrId)) ? Number(nameOrId) : -1;
    return db.get('SELECT * FROM companies WHERE guild_id = ? AND (id = ? OR name = ?)', [guildId, asId, String(nameOrId).trim()]);
  }

  async function owned(guildId, ownerId, nameOrId) {
    const c = nameOrId == null
      ? await db.get(`SELECT * FROM companies WHERE guild_id = ? AND owner_id = ? AND status = 'active' ORDER BY id LIMIT 1`, [guildId, ownerId])
      : await get(guildId, nameOrId);
    if (!c) throw new UserError('Entreprise introuvable.');
    if (c.owner_id !== ownerId) throw new UserError('Cette entreprise ne t\'appartient pas.');
    if (c.status !== 'active') throw new UserError('Cette entreprise est en faillite.');
    return c;
  }

  async function employees(companyId) {
    return db.all('SELECT * FROM company_employees WHERE company_id = ? ORDER BY hired_at', [companyId]);
  }

  async function info(guildId, nameOrId) {
    const c = await get(guildId, nameOrId);
    if (!c) throw new UserError('Entreprise introuvable.');
    const staff = await employees(c.id);
    return { company: c, employees: staff, payroll: staff.reduce((s, e) => s + e.salary, 0) };
  }

  async function list(guildId, { page = 0, size = 10 } = {}) {
    const total = (await db.get(`SELECT COUNT(*) AS c FROM companies WHERE guild_id = ? AND status = 'active'`, [guildId])).c;
    const rows = await db.all(`SELECT c.*, (SELECT COUNT(*) FROM company_employees e WHERE e.company_id = c.id) AS staff
                               FROM companies c WHERE guild_id = ? AND status = 'active' ORDER BY treasury DESC LIMIT ? OFFSET ?`,
    [guildId, size, page * size]);
    return { rows, total, pages: Math.max(1, Math.ceil(total / size)) };
  }

  async function create(guildId, ownerId, { name, description = '', logoUrl = null }) {
    const eco = await settings.eco(guildId);
    const n = cleanName(name, { max: 32, label: 'Le nom de l\'entreprise' });
    return db.transaction(async () => {
      const acc = await accounts.ensureAccount(guildId, ownerId);
      const now = ctx.now();
      if (acc.bankrupt_until > now) throw new UserError('Tu es en faillite : tu ne peux pas fonder d\'entreprise pour le moment.');
      const count = (await db.get(`SELECT COUNT(*) AS c FROM companies WHERE guild_id = ? AND owner_id = ? AND status = 'active'`, [guildId, ownerId])).c;
      if (count >= eco.companyMaxPerUser) throw new UserError(`Tu possèdes déjà ${count} entreprise(s) (maximum ${eco.companyMaxPerUser}).`);
      if (await db.get('SELECT 1 FROM company_employees WHERE guild_id = ? AND user_id = ?', [guildId, ownerId])) {
        throw new UserError('Tu es employé : quitte ton poste (`/company leave`) avant de fonder une entreprise.');
      }
      const cost = inflation.scale(eco.companyCreationCost, await inflation.getIndex(guildId));
      let id;
      try {
        id = await db.insert(`INSERT INTO companies(guild_id,owner_id,name,description,logo_url,last_payroll_at,created_at) VALUES(?,?,?,?,?,?,?)`,
          [guildId, ownerId, n, cleanText(description, { max: 300 }), cleanUrl(logoUrl), now, now]);
      } catch (err) {
        if (String(err.message).includes('UNIQUE')) throw new UserError('Une entreprise porte déjà ce nom.');
        throw err;
      }
      if (cost > 0) {
        await accounts.adjust(guildId, ownerId, { wallet: -cost }, { type: 'company_create', note: n });
        await accounts.addTreasury(guildId, cost);
      }
      return { id, name: n, cost };
    });
  }

  async function deposit(guildId, ownerId, nameOrId, amount) {
    return db.transaction(async () => {
      const c = await owned(guildId, ownerId, nameOrId);
      assertAmount(amount);
      await accounts.adjust(guildId, ownerId, { wallet: -amount }, { type: 'company_deposit', note: c.name });
      await db.run('UPDATE companies SET treasury = treasury + ? WHERE id = ?', [amount, c.id]);
      return { company: c, amount, treasury: c.treasury + amount };
    });
  }

  async function withdraw(guildId, ownerId, nameOrId, amount) {
    return db.transaction(async () => {
      const c = await owned(guildId, ownerId, nameOrId);
      assertAmount(amount);
      if (c.treasury < amount) throw new UserError(`La trésorerie ne contient que ${c.treasury}.`);
      await db.run('UPDATE companies SET treasury = treasury - ? WHERE id = ?', [amount, c.id]);
      await accounts.adjust(guildId, ownerId, { wallet: amount }, { type: 'company_withdraw', note: c.name });
      return { company: c, amount, treasury: c.treasury - amount };
    });
  }

  async function hire(guildId, ownerId, nameOrId, targetId, salary) {
    const eco = await settings.eco(guildId);
    return db.transaction(async () => {
      const c = await owned(guildId, ownerId, nameOrId);
      if (targetId === ownerId) throw new UserError('Tu ne peux pas t\'embaucher toi-même.');
      assertAmount(salary, { min: 0, max: eco.companyMaxSalary, label: 'Le salaire' });
      if ((await employees(c.id)).length >= eco.companyMaxEmployees) throw new UserError(`Effectif maximum atteint (${eco.companyMaxEmployees}).`);
      await accounts.ensureAccount(guildId, targetId);
      if (await db.get('SELECT 1 FROM company_employees WHERE guild_id = ? AND user_id = ?', [guildId, targetId])) {
        throw new UserError('Cette personne travaille déjà pour une entreprise.');
      }
      if (await db.get(`SELECT 1 FROM companies WHERE guild_id = ? AND owner_id = ? AND status = 'active'`, [guildId, targetId])) {
        throw new UserError('Cette personne dirige sa propre entreprise.');
      }
      await db.run('INSERT INTO company_employees(company_id,guild_id,user_id,salary,hired_at) VALUES(?,?,?,?,?)', [c.id, guildId, targetId, salary, ctx.now()]);
      return { company: c, salary };
    });
  }

  async function fire(guildId, ownerId, nameOrId, targetId) {
    const c = await owned(guildId, ownerId, nameOrId);
    const r = await db.run('DELETE FROM company_employees WHERE company_id = ? AND user_id = ?', [c.id, targetId]);
    if (!r.changes) throw new UserError('Cette personne ne travaille pas pour toi.');
    return c;
  }

  async function leave(guildId, userId) {
    const row = await db.get(`SELECT c.name FROM company_employees e JOIN companies c ON c.id = e.company_id WHERE e.guild_id = ? AND e.user_id = ?`, [guildId, userId]);
    if (!row) throw new UserError('Tu ne travailles pour aucune entreprise.');
    await db.run('DELETE FROM company_employees WHERE guild_id = ? AND user_id = ?', [guildId, userId]);
    return row;
  }

  async function setSalary(guildId, ownerId, nameOrId, targetId, salary) {
    const eco = await settings.eco(guildId);
    const c = await owned(guildId, ownerId, nameOrId);
    assertAmount(salary, { min: 0, max: eco.companyMaxSalary, label: 'Le salaire' });
    const r = await db.run('UPDATE company_employees SET salary = ? WHERE company_id = ? AND user_id = ?', [salary, c.id, targetId]);
    if (!r.changes) throw new UserError('Cette personne ne travaille pas pour toi.');
    return c;
  }

  /** Dissolution volontaire : la trésorerie est reversée sur le compte bancaire du propriétaire. */
  async function dissolve(guildId, ownerId, nameOrId) {
    return db.transaction(async () => {
      const c = await owned(guildId, ownerId, nameOrId);
      if (c.treasury > 0) await accounts.adjust(guildId, ownerId, { bank: c.treasury }, { type: 'company_withdraw', note: `Dissolution ${c.name}` });
      await db.run('DELETE FROM companies WHERE id = ?', [c.id]);
      return { company: c, refunded: c.treasury };
    });
  }

  /** Faillite d'une entreprise : salariés libérés, trésorerie résiduelle versée au Trésor du serveur. */
  async function bankrupt(companyId) {
    return db.transaction(async () => {
      const c = await db.get('SELECT * FROM companies WHERE id = ?', [companyId]);
      if (!c || c.status !== 'active') return null;
      const staff = await employees(c.id);
      await db.run('DELETE FROM company_employees WHERE company_id = ?', [c.id]);
      await db.run(`UPDATE companies SET status = 'bankrupt', treasury = 0 WHERE id = ?`, [c.id]);
      await accounts.addTreasury(c.guild_id, c.treasury);
      const eco = await settings.eco(c.guild_id);
      if (eco.bankruptcyCooldownDays > 0) {
        await db.run('UPDATE users SET bankrupt_until = ? WHERE guild_id = ? AND user_id = ?',
          [ctx.now() + eco.bankruptcyCooldownDays * 86_400_000, c.guild_id, c.owner_id]);
      }
      return { company: c, staff: staff.map((s) => s.user_id) };
    });
  }

  /** Versement automatique des salaires (appelé par le planificateur). */
  async function runPayroll(guildId) {
    const eco = await settings.eco(guildId);
    const now = ctx.now();
    const due = await db.all(`SELECT * FROM companies WHERE guild_id = ? AND status = 'active' AND last_payroll_at + ? <= ?`,
      [guildId, eco.companyPayrollIntervalH * H, now]);
    const report = [];
    for (const c of due) {
      const result = await db.transaction(async () => {
        const fresh = await db.get('SELECT * FROM companies WHERE id = ?', [c.id]);
        const staff = await employees(c.id);
        const total = staff.reduce((s, e) => s + e.salary, 0);
        if (!staff.length || total === 0) {
          await db.run('UPDATE companies SET last_payroll_at = ?, missed_payrolls = 0 WHERE id = ?', [now, c.id]);
          return { company: c, paid: 0, failed: false };
        }
        if (fresh.treasury < total) {
          const missed = fresh.missed_payrolls + 1;
          await db.run('UPDATE companies SET last_payroll_at = ?, missed_payrolls = ? WHERE id = ?', [now, missed, c.id]);
          return { company: c, paid: 0, failed: true, missed, bankrupt: missed >= eco.companyBankruptAfterMissed };
        }
        await db.run('UPDATE companies SET treasury = treasury - ?, last_payroll_at = ?, missed_payrolls = 0 WHERE id = ?', [total, now, c.id]);
        let taxes = 0;
        for (const e of staff) {
          const tax = Math.floor((e.salary * eco.incomeTaxPct) / 100);
          taxes += tax;
          if (e.salary - tax > 0) await accounts.adjust(guildId, e.user_id, { bank: e.salary - tax }, { type: 'salary', note: c.name });
        }
        await accounts.addTreasury(guildId, taxes);
        return { company: c, paid: total, failed: false };
      });
      if (result.bankrupt) result.bankruptcy = await bankrupt(c.id);
      report.push(result);
    }
    return report;
  }

  return { get, owned, info, list, create, deposit, withdraw, hire, fire, leave, setSalary, dissolve, bankrupt, runPayroll, employees };
};
