'use strict';
const { UserError, CooldownError } = require('../utils/errors');
const { duration } = require('../utils/format');
const { randomInt } = require('../utils/random');
const { cleanName, cleanText } = require('../utils/validate');

module.exports = function createJobs(ctx) {
  const { db, settings, accounts } = ctx;

  async function list(guildId) {
    await accounts.ensureGuild(guildId);
    return db.all('SELECT * FROM jobs WHERE guild_id = ? ORDER BY min_works, pay_min', [guildId]);
  }

  async function find(guildId, nameOrId) {
    await accounts.ensureGuild(guildId);
    const asId = /^\d+$/.test(String(nameOrId)) ? Number(nameOrId) : -1;
    return db.get('SELECT * FROM jobs WHERE guild_id = ? AND (id = ? OR name = ?)', [guildId, asId, String(nameOrId).trim()]);
  }

  async function current(guildId, userId) {
    const acc = await accounts.ensureAccount(guildId, userId);
    if (!acc.job_id) return null;
    return db.get('SELECT * FROM jobs WHERE id = ?', [acc.job_id]);
  }

  async function apply(guildId, userId, nameOrId) {
    return db.transaction(async () => {
      const acc = await accounts.ensureAccount(guildId, userId);
      const job = await find(guildId, nameOrId);
      if (!job) throw new UserError('Ce métier n\'existe pas. Utilise `/job list`.');
      if (acc.job_id === job.id) throw new UserError('Tu exerces déjà ce métier.');
      if (acc.works_count < job.min_works) {
        throw new UserError(`Il te faut **${job.min_works}** missions effectuées pour ce métier (tu en as ${acc.works_count}).`);
      }
      await db.run('UPDATE users SET job_id = ? WHERE guild_id = ? AND user_id = ?', [job.id, guildId, userId]);
      return job;
    });
  }

  async function quit(guildId, userId) {
    const acc = await accounts.ensureAccount(guildId, userId);
    if (!acc.job_id) throw new UserError('Tu n\'as pas de métier.');
    await db.run('UPDATE users SET job_id = NULL WHERE guild_id = ? AND user_id = ?', [guildId, userId]);
  }

  async function work(guildId, userId) {
    const eco = await settings.eco(guildId);
    return db.transaction(async () => {
      const acc = await accounts.ensureAccount(guildId, userId);
      if (!acc.job_id) throw new UserError('Tu n\'as pas de métier. Choisis-en un avec `/job apply`.');
      const job = await db.get('SELECT * FROM jobs WHERE id = ?', [acc.job_id]);
      const now = ctx.now();
      const cd = eco.workCooldownMin * 60_000;
      if (now < acc.last_work_at + cd) {
        throw new CooldownError(`Tu es fatigué : reviens dans **${duration(acc.last_work_at + cd - now)}**.`, acc.last_work_at + cd);
      }
      const gross = randomInt(job.pay_min, job.pay_max);
      const tax = Math.floor((gross * eco.incomeTaxPct) / 100);
      const net = gross - tax;
      await accounts.adjust(guildId, userId, { wallet: net }, { type: 'work', note: job.name });
      await accounts.addTreasury(guildId, tax);
      await db.run('UPDATE users SET works_count = works_count + 1, last_work_at = ? WHERE guild_id = ? AND user_id = ?', [now, guildId, userId]);

      // Un employeur actif perçoit un revenu sur la production de son employé.
      let company = null;
      let companyRevenue = 0;
      const emp = await db.get(`SELECT c.id, c.name FROM company_employees e JOIN companies c ON c.id = e.company_id
                                WHERE e.guild_id = ? AND e.user_id = ? AND c.status = 'active'`, [guildId, userId]);
      if (emp) {
        companyRevenue = Math.floor((gross * eco.companyRevenuePct) / 100);
        if (companyRevenue > 0) await db.run('UPDATE companies SET treasury = treasury + ? WHERE id = ?', [companyRevenue, emp.id]);
        company = emp;
      }
      const next = await db.get('SELECT name, min_works FROM jobs WHERE guild_id = ? AND min_works > ? ORDER BY min_works LIMIT 1',
        [guildId, acc.works_count + 1]);
      return { job, gross, tax, net, works: acc.works_count + 1, company, companyRevenue, nextJob: next || null, nextAt: now + cd };
    });
  }

  // ── Administration ──
  async function create(guildId, { name, emoji = '💼', description = '', payMin, payMax, minWorks = 0 }) {
    await accounts.ensureGuild(guildId);
    const n = cleanName(name, { max: 32, label: 'Le nom du métier' });
    if (!Number.isInteger(payMin) || !Number.isInteger(payMax) || payMin < 0 || payMax < payMin) {
      throw new UserError('Salaires invalides (min ≥ 0 et max ≥ min).');
    }
    try {
      const id = await db.insert('INSERT INTO jobs(guild_id,name,emoji,description,pay_min,pay_max,min_works) VALUES(?,?,?,?,?,?,?)',
        [guildId, n, emoji.slice(0, 8) || '💼', cleanText(description, { max: 150 }), payMin, payMax, Math.max(0, minWorks)]);
      return db.get('SELECT * FROM jobs WHERE id = ?', [id]);
    } catch (err) {
      if (String(err.message).includes('UNIQUE')) throw new UserError('Un métier porte déjà ce nom.');
      throw err;
    }
  }

  async function remove(guildId, nameOrId) {
    const job = await find(guildId, nameOrId);
    if (!job) throw new UserError('Métier introuvable.');
    await db.run('DELETE FROM jobs WHERE id = ?', [job.id]);
    return job;
  }

  return { list, find, current, apply, quit, work, create, remove };
};
