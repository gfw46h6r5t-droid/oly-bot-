'use strict';
const { UserError } = require('../utils/errors');

const DAY = 86_400_000;
const ACTIONS = ['warn', 'timeout', 'untimeout', 'kick', 'ban', 'unban', 'note'];

/** Dossier des sanctions (base de données) : aucune dépendance à Discord. */
module.exports = function createModeration(ctx) {
  const { db, settings } = ctx;
  const cfgOf = async (g) => (await settings.get(g)).moderation;

  async function record(g, { userId, moderatorId = null, action, reason = '', durationMs = null, auto = false, rule = null }) {
    if (!ACTIONS.includes(action)) throw new UserError('Action de modération inconnue.');
    await ctx.accounts.ensureGuild(g); // le planificateur ne parcourt que les serveurs connus (bannissements temporaires)
    const now = ctx.now();
    const expires = durationMs && (action === 'timeout' || action === 'ban') ? now + durationMs : null;
    const id = await db.insert(`INSERT INTO mod_cases(guild_id,user_id,moderator_id,action,reason,duration_ms,expires_at,active,auto,rule,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
      [g, userId, moderatorId, action, String(reason ?? '').slice(0, 500), durationMs, expires, ['untimeout', 'unban', 'note'].includes(action) ? 0 : 1, auto ? 1 : 0, rule, now]);
    return getCase(g, id);
  }

  async function getCase(g, id) {
    const c = await db.get('SELECT * FROM mod_cases WHERE guild_id = ? AND id = ?', [g, id]);
    if (!c) throw new UserError(`Dossier n°${id} introuvable.`);
    return c;
  }

  async function activeWarnCount(g, u) {
    const cfg = await cfgOf(g);
    return (await db.get(`SELECT COUNT(*) AS c FROM mod_cases WHERE guild_id = ? AND user_id = ? AND action = 'warn' AND active = 1 AND created_at > ?`, [g, u, ctx.now() - cfg.warnExpireDays * DAY])).c;
  }

  /** Enregistre un avertissement et indique si un seuil de sanction automatique est atteint. */
  async function warn(g, { userId, moderatorId, reason, auto = false, rule = null }) {
    const cfg = await cfgOf(g);
    const c = await record(g, { userId, moderatorId, action: 'warn', reason, auto, rule });
    const count = await activeWarnCount(g, userId);
    let escalation = null;
    if (cfg.warnBanAt > 0 && count === cfg.warnBanAt) escalation = { action: 'ban' };
    else if (cfg.warnKickAt > 0 && count === cfg.warnKickAt) escalation = { action: 'kick' };
    else if (cfg.warnTimeoutAt > 0 && count === cfg.warnTimeoutAt) escalation = { action: 'timeout', durationMs: cfg.warnTimeoutMinutes * 60_000 };
    if (escalation) escalation.reason = `${count} avertissements atteints (sanction automatique)`;
    return { case: c, count, escalation };
  }

  /** Retire un avertissement (par numéro de dossier, ou le dernier actif du membre). */
  async function unwarn(g, moderatorId, { caseId = null, userId = null }) {
    let c;
    if (caseId) {
      c = await getCase(g, caseId);
      if (c.action !== 'warn') throw new UserError(`Le dossier n°${caseId} n'est pas un avertissement.`);
    } else {
      if (!userId) throw new UserError('Indique un membre ou un numéro de dossier.');
      c = await db.get(`SELECT * FROM mod_cases WHERE guild_id = ? AND user_id = ? AND action = 'warn' AND active = 1 ORDER BY id DESC LIMIT 1`, [g, userId]);
      if (!c) throw new UserError('Ce membre n\'a aucun avertissement actif.');
    }
    if (!c.active) throw new UserError(`L'avertissement n°${c.id} est déjà retiré.`);
    await db.run('UPDATE mod_cases SET active = 0 WHERE id = ?', [c.id]);
    await ctx.audit.log(g, moderatorId, 'moderation.unwarn', { caseId: c.id, userId: c.user_id });
    return { case: c, remaining: await activeWarnCount(g, c.user_id) };
  }

  async function cases(g, u, { warnsOnly = false, page = 0, size = 8 } = {}) {
    const where = `guild_id = ? AND user_id = ? ${warnsOnly ? `AND action = 'warn'` : ''}`;
    const total = (await db.get(`SELECT COUNT(*) AS c FROM mod_cases WHERE ${where}`, [g, u])).c;
    const rows = await db.all(`SELECT * FROM mod_cases WHERE ${where} ORDER BY id DESC LIMIT ? OFFSET ?`, [g, u, size, page * size]);
    return { rows, total, pages: Math.max(1, Math.ceil(total / size)), active: await activeWarnCount(g, u) };
  }

  /** Clôture les dossiers actifs d'un type (ex. la sourdine est levée à la main). */
  async function close(g, u, action) {
    await db.run('UPDATE mod_cases SET active = 0 WHERE guild_id = ? AND user_id = ? AND action = ? AND active = 1', [g, u, action]);
  }

  /** Bannissements temporaires arrivés à échéance. */
  const dueUnbans = (g) => db.all(`SELECT * FROM mod_cases WHERE guild_id = ? AND action = 'ban' AND active = 1 AND expires_at IS NOT NULL AND expires_at <= ?`, [g, ctx.now()]);

  async function stats(g, sinceMs = 30 * DAY) {
    const rows = await db.all('SELECT action, COUNT(*) AS n, SUM(auto) AS auto FROM mod_cases WHERE guild_id = ? AND created_at > ? GROUP BY action', [g, ctx.now() - sinceMs]);
    const top = await db.all(`SELECT user_id, COUNT(*) AS n FROM mod_cases WHERE guild_id = ? AND action = 'warn' AND created_at > ? GROUP BY user_id ORDER BY n DESC LIMIT 5`, [g, ctx.now() - sinceMs]);
    return { byAction: Object.fromEntries(rows.map((r) => [r.action, { n: r.n, auto: r.auto ?? 0 }])), topWarned: top };
  }

  return { record, getCase, activeWarnCount, warn, unwarn, cases, close, dueUnbans, stats };
};
