'use strict';
const { UserError } = require('../utils/errors');

const MAX_LEVEL = 200;
const MAX_MULTIPLIER = 10;

/** XP nécessaire pour passer du niveau n au niveau n+1. */
const xpToNext = (n) => 5 * n * n + 50 * n + 100;

const totals = [0];
for (let n = 0; n < MAX_LEVEL; n += 1) totals.push(totals[n] + xpToNext(n));
/** XP cumulé pour atteindre le niveau n. */
const totalForLevel = (n) => totals[Math.max(0, Math.min(MAX_LEVEL, n))];

function levelOf(xp) {
  let lo = 0;
  let hi = MAX_LEVEL;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (totals[mid] <= xp) lo = mid; else hi = mid - 1;
  }
  return lo;
}

function progress(xp) {
  const level = levelOf(xp);
  if (level >= MAX_LEVEL) return { level, into: 0, need: 0, pct: 100 };
  const into = xp - totals[level];
  const need = xpToNext(level);
  return { level, into, need, pct: Math.floor((into / need) * 100) };
}

/** Niveaux et expérience (base de données) : aucune dépendance à Discord. */
function createLevels(ctx) {
  const { db, settings } = ctx;
  const rng = () => ctx.levelRng ?? Math.random;

  async function row(g, u) {
    return (await db.get('SELECT * FROM level_users WHERE guild_id = ? AND user_id = ?', [g, u])) ?? { guild_id: g, user_id: u, xp: 0, level: 0, messages: 0, last_xp_at: 0 };
  }

  async function write(g, u, xp, { message = false, touch = false } = {}) {
    const before = await row(g, u);
    const next = Math.max(0, Math.round(xp));
    const level = levelOf(next);
    await ctx.accounts.ensureGuild(g);
    await db.run(`INSERT INTO level_users(guild_id,user_id,xp,level,messages,last_xp_at) VALUES(?,?,?,?,?,?)
      ON CONFLICT(guild_id,user_id) DO UPDATE SET xp = excluded.xp, level = excluded.level,
        messages = messages + ?, last_xp_at = CASE WHEN ? THEN excluded.last_xp_at ELSE last_xp_at END`,
    [g, u, next, level, message ? 1 : 0, touch ? ctx.now() : 0, message ? 1 : 0, touch ? 1 : 0]);
    return { xp: next, level, oldLevel: before.level, oldXp: before.xp, leveled: level > before.level };
  }

  /** XP d'un message : respecte le délai, applique les bonus. Retourne null si rien n'est accordé. */
  async function award(g, u, { multiplier = 1 } = {}) {
    const cfg = (await settings.get(g)).levels;
    return db.transaction(async () => {
      const r = await row(g, u);
      if (r.last_xp_at && ctx.now() - r.last_xp_at < cfg.cooldownSec * 1000) return null;
      const lo = Math.min(cfg.xpMin, cfg.xpMax);
      const hi = Math.max(cfg.xpMin, cfg.xpMax);
      const base = lo + Math.floor(rng()() * (hi - lo + 1));
      const gain = Math.max(1, Math.round(base * Math.min(multiplier, MAX_MULTIPLIER)));
      const res = await write(g, u, r.xp + gain, { message: true, touch: true });
      return { ...res, gain, multiplier };
    });
  }

  /** Ajustement manuel (administrateur) : positif ou négatif, jamais sous 0. */
  async function addXp(g, u, delta) {
    if (!Number.isInteger(delta) || delta === 0) throw new UserError('Quantité d\'XP invalide.');
    const r = await row(g, u);
    return write(g, u, Math.min(totalForLevel(MAX_LEVEL), Math.max(0, r.xp + delta)));
  }

  async function setLevel(g, u, level) {
    if (!Number.isInteger(level) || level < 0 || level > MAX_LEVEL) throw new UserError(`Niveau entre 0 et ${MAX_LEVEL}.`);
    return write(g, u, totalForLevel(level));
  }

  async function reset(g, u) { await db.run('DELETE FROM level_users WHERE guild_id = ? AND user_id = ?', [g, u]); }

  /** Fiche d'un membre : XP, niveau, progression, rang. */
  async function get(g, u) {
    const r = await row(g, u);
    const rank = r.xp > 0 || r.messages > 0
      ? 1 + (await db.get('SELECT COUNT(*) AS c FROM level_users WHERE guild_id = ? AND (xp > ? OR (xp = ? AND user_id < ?))', [g, r.xp, r.xp, u])).c
      : null;
    const total = (await db.get('SELECT COUNT(*) AS c FROM level_users WHERE guild_id = ? AND xp > 0', [g])).c;
    return { ...r, ...progress(r.xp), rank, total };
  }

  async function top(g, { page = 0, size = 10 } = {}) {
    const total = (await db.get('SELECT COUNT(*) AS c FROM level_users WHERE guild_id = ? AND xp > 0', [g])).c;
    const rows = await db.all('SELECT user_id, xp, level, messages FROM level_users WHERE guild_id = ? AND xp > 0 ORDER BY xp DESC, user_id LIMIT ? OFFSET ?', [g, size, page * size]);
    return { rows, total, pages: Math.max(1, Math.ceil(total / size)) };
  }

  // ---------- récompenses ----------
  async function addReward(g, level, roleId) {
    if (!Number.isInteger(level) || level < 1 || level > MAX_LEVEL) throw new UserError(`Niveau entre 1 et ${MAX_LEVEL}.`);
    const count = (await db.get('SELECT COUNT(*) AS c FROM level_rewards WHERE guild_id = ?', [g])).c;
    const exists = await db.get('SELECT 1 FROM level_rewards WHERE guild_id = ? AND level = ?', [g, level]);
    if (!exists && count >= 25) throw new UserError('Maximum 25 récompenses de niveau.');
    await ctx.accounts.ensureGuild(g);
    await db.run('INSERT INTO level_rewards(guild_id,level,role_id) VALUES(?,?,?) ON CONFLICT(guild_id,level) DO UPDATE SET role_id = excluded.role_id', [g, level, roleId]);
  }
  async function removeReward(g, level) {
    const r = await db.run('DELETE FROM level_rewards WHERE guild_id = ? AND level = ?', [g, level]);
    if (!r.changes) throw new UserError(`Aucune récompense au niveau ${level}.`);
  }
  const listRewards = (g) => db.all('SELECT level, role_id FROM level_rewards WHERE guild_id = ? ORDER BY level', [g]);

  /** Rôles à ajouter / retirer pour un membre de ce niveau. */
  async function rewardsFor(g, level, { stack = true } = {}) {
    const all = await listRewards(g);
    const earned = all.filter((r) => r.level <= level);
    const above = all.filter((r) => r.level > level).map((r) => r.role_id); // niveau baissé (admin) : rôles retirés
    if (stack) {
      const add = earned.map((r) => r.role_id);
      return { add, remove: above.filter((id) => !add.includes(id)) };
    }
    const top = earned.at(-1);
    return { add: top ? [top.role_id] : [], remove: all.map((r) => r.role_id).filter((id) => id !== top?.role_id) };
  }

  // ---------- bonus ----------
  async function setBoost(g, type, targetId, multiplier) {
    if (!(multiplier > 0) || multiplier > MAX_MULTIPLIER) throw new UserError(`Multiplicateur entre 0,1 et ${MAX_MULTIPLIER}.`);
    await ctx.accounts.ensureGuild(g);
    await db.run('INSERT INTO level_boosts(guild_id,target_type,target_id,multiplier) VALUES(?,?,?,?) ON CONFLICT(guild_id,target_type,target_id) DO UPDATE SET multiplier = excluded.multiplier', [g, type, targetId, multiplier]);
  }
  async function removeBoost(g, type, targetId) {
    const r = await db.run('DELETE FROM level_boosts WHERE guild_id = ? AND target_type = ? AND target_id = ?', [g, type, targetId]);
    if (!r.changes) throw new UserError('Aucun bonus pour cette cible.');
  }
  const listBoosts = (g) => db.all('SELECT target_type, target_id, multiplier FROM level_boosts WHERE guild_id = ? ORDER BY target_type, target_id', [g]);

  /** Multiplicateur final : global × meilleur bonus de rôle × bonus de salon (plafonné). */
  async function multiplierFor(g, { roleIds = [], channelIds = [] }) {
    const cfg = (await settings.get(g)).levels;
    const boosts = await listBoosts(g);
    const roleBest = Math.max(1, ...boosts.filter((b) => b.target_type === 'role' && roleIds.includes(b.target_id)).map((b) => b.multiplier));
    // Salon : le bonus du salon lui-même prime sur celui de sa catégorie (un bonus < 1 réduit l'XP, ex. salon de spam).
    const chan = channelIds.map((id) => boosts.find((b) => b.target_type === 'channel' && b.target_id === id)).find(Boolean);
    const chanBest = chan ? chan.multiplier : 1;
    return Math.min(MAX_MULTIPLIER, cfg.xpMultiplier * roleBest * chanBest);
  }

  return { award, addXp, setLevel, reset, get, top, addReward, removeReward, listRewards, rewardsFor, setBoost, removeBoost, listBoosts, multiplierFor };
}

module.exports = createLevels;
module.exports.curve = { xpToNext, totalForLevel, levelOf, progress, MAX_LEVEL };
