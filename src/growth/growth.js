'use strict';
const { UserError } = require('../utils/errors');

const H = 3_600_000;
const DAY = 24 * H;

/** Invitations et bumps (base de données uniquement). */
module.exports = function createGrowth(ctx) {
  const { db, settings } = ctx;

  // ── Invitations ──
  /** Enregistre une arrivée. Faux compte = compte trop récent ; « retour » = membre déjà venu par le passé. */
  async function recordJoin(g, { userId, inviterId = null, code = null, accountCreatedAt = 0 }) {
    const cfg = (await settings.get(g)).invites;
    const now = ctx.now();
    const self = inviterId === userId;
    const fake = self || (cfg.minAccountAgeDays > 0 && accountCreatedAt && now - accountCreatedAt < cfg.minAccountAgeDays * DAY) ? 1 : 0;
    const before = await db.get('SELECT 1 FROM invite_joins WHERE guild_id = ? AND user_id = ? LIMIT 1', [g, userId]);
    const rejoin = before ? 1 : 0;
    await ctx.accounts.ensureGuild(g);
    await db.insert('INSERT INTO invite_joins(guild_id,user_id,inviter_id,code,joined_at,fake,rejoin) VALUES(?,?,?,?,?,?,?)',
      [g, userId, self ? null : inviterId, code, now, fake, rejoin]);
    return { inviterId: self ? null : inviterId, code, fake: !!fake, rejoin: !!rejoin };
  }

  async function recordLeave(g, userId) {
    const r = await db.get('SELECT id, inviter_id FROM invite_joins WHERE guild_id = ? AND user_id = ? AND left_at IS NULL ORDER BY id DESC LIMIT 1', [g, userId]);
    if (!r) return null;
    await db.run('UPDATE invite_joins SET left_at = ? WHERE id = ?', [ctx.now(), r.id]);
    return { inviterId: r.inviter_id };
  }

  async function counts(g, u) {
    const r = await db.get(`SELECT
        COALESCE(SUM(fake = 0 AND rejoin = 0 AND left_at IS NULL),0) AS valid,
        COALESCE(SUM(fake = 0 AND rejoin = 0 AND left_at IS NOT NULL),0) AS left_,
        COALESCE(SUM(fake = 1),0) AS fake,
        COALESCE(SUM(rejoin = 1 AND fake = 0),0) AS rejoins,
        COALESCE(SUM(fake = 0 AND rejoin = 0 AND left_at IS NULL AND rewarded = 0),0) AS pending
      FROM invite_joins WHERE guild_id = ? AND inviter_id = ?`, [g, u]);
    const b = await db.get('SELECT bonus FROM invite_bonus WHERE guild_id = ? AND user_id = ?', [g, u]);
    const bonus = b?.bonus ?? 0;
    return { valid: r.valid, left: r.left_, fake: r.fake, rejoins: r.rejoins, pending: r.pending, bonus, total: Math.max(0, r.valid + bonus) };
  }

  /** Classement par invitations valides (+ bonus). */
  async function top(g, limit = 10) {
    return db.all(`SELECT id, SUM(n) AS n FROM (
        SELECT inviter_id AS id, COUNT(*) AS n FROM invite_joins WHERE guild_id = ? AND inviter_id IS NOT NULL AND fake = 0 AND rejoin = 0 AND left_at IS NULL GROUP BY inviter_id
        UNION ALL SELECT user_id AS id, bonus AS n FROM invite_bonus WHERE guild_id = ?
      ) GROUP BY id HAVING n > 0 ORDER BY n DESC, id LIMIT ?`, [g, g, limit]);
  }

  const inviterOf = (g, u) => db.get('SELECT inviter_id, code, joined_at, fake, rejoin FROM invite_joins WHERE guild_id = ? AND user_id = ? ORDER BY id DESC LIMIT 1', [g, u]);

  async function addBonus(g, u, delta) {
    if (!Number.isInteger(delta) || delta === 0) throw new UserError('Nombre invalide.');
    await ctx.accounts.ensureGuild(g);
    await db.run(`INSERT INTO invite_bonus(guild_id,user_id,bonus) VALUES(?,?,?) ON CONFLICT(guild_id,user_id) DO UPDATE SET bonus = bonus + excluded.bonus`, [g, u, delta]);
    return counts(g, u);
  }

  async function resetUser(g, u) {
    await db.run('DELETE FROM invite_bonus WHERE guild_id = ? AND user_id = ?', [g, u]);
    await db.run('UPDATE invite_joins SET inviter_id = NULL WHERE guild_id = ? AND inviter_id = ?', [g, u]);
  }

  /**
   * Arrivées à récompenser : membre resté assez longtemps, compte valide, première venue.
   * Verse l'argent à l'inviteur et renvoie la liste (pour les rôles et les annonces).
   */
  async function payDue(g) {
    const cfg = (await settings.get(g)).invites;
    if (!cfg.enabled) return [];
    const rows = await db.all(`SELECT id, user_id, inviter_id FROM invite_joins WHERE guild_id = ? AND rewarded = 0 AND fake = 0 AND rejoin = 0
      AND left_at IS NULL AND inviter_id IS NOT NULL AND joined_at <= ? ORDER BY id LIMIT 200`, [g, ctx.now() - cfg.holdHours * H]);
    const paid = [];
    for (const r of rows) {
      await db.transaction(async () => {
        await db.run('UPDATE invite_joins SET rewarded = 1 WHERE id = ?', [r.id]);
        if (cfg.rewardCoins > 0) await ctx.accounts.adjust(g, r.inviter_id, { wallet: cfg.rewardCoins }, { type: 'invite_reward', note: 'Invitation validée', counterpartyId: r.user_id });
      });
      paid.push({ inviterId: r.inviter_id, userId: r.user_id, coins: cfg.rewardCoins });
    }
    return paid;
  }

  async function addReward(g, count, roleId) {
    if (!Number.isInteger(count) || count < 1 || count > 100000) throw new UserError('Nombre d\'invitations invalide.');
    const n = (await db.get('SELECT COUNT(*) AS c FROM invite_rewards WHERE guild_id = ?', [g])).c;
    if (n >= 25 && !(await db.get('SELECT 1 FROM invite_rewards WHERE guild_id = ? AND count = ?', [g, count]))) throw new UserError('Maximum 25 paliers.');
    await ctx.accounts.ensureGuild(g);
    await db.run('INSERT INTO invite_rewards(guild_id,count,role_id) VALUES(?,?,?) ON CONFLICT(guild_id,count) DO UPDATE SET role_id = excluded.role_id', [g, count, roleId]);
  }
  async function removeReward(g, count) {
    const r = await db.run('DELETE FROM invite_rewards WHERE guild_id = ? AND count = ?', [g, count]);
    if (!r.changes) throw new UserError(`Aucun palier à ${count} invitation(s).`);
  }
  const listRewards = (g) => db.all('SELECT count, role_id FROM invite_rewards WHERE guild_id = ? ORDER BY count', [g]);
  /** Rôles mérités pour un total d'invitations. */
  async function rolesFor(g, total) { return (await listRewards(g)).filter((r) => r.count <= total).map((r) => r.role_id); }

  /** Meilleurs inviteurs sur les 7 derniers jours (arrivées valides toujours présentes). */
  const weeklyTop = (g, limit = 5) => db.all(`SELECT inviter_id AS id, COUNT(*) AS n FROM invite_joins WHERE guild_id = ? AND inviter_id IS NOT NULL
    AND fake = 0 AND rejoin = 0 AND left_at IS NULL AND joined_at >= ? GROUP BY inviter_id ORDER BY n DESC, MIN(joined_at) LIMIT ?`, [g, ctx.now() - 7 * DAY, limit]);

  /** Marque la semaine comme publiée ; false si elle l'était déjà. */
  async function claimWeek(g, weekKey) {
    await ctx.accounts.ensureGuild(g);
    const r = await db.get('SELECT last_weekly FROM promo_state WHERE guild_id = ?', [g]);
    if (r?.last_weekly === weekKey) return false;
    await db.run('INSERT INTO promo_state(guild_id,last_weekly) VALUES(?,?) ON CONFLICT(guild_id) DO UPDATE SET last_weekly = excluded.last_weekly', [g, weekKey]);
    return true;
  }

  // ── Bumps (Disboard) ──
  async function recordBump(g, userId, channelId) {
    const cfg = (await settings.get(g)).bump;
    const now = ctx.now();
    await ctx.accounts.ensureGuild(g);
    await db.run(`INSERT INTO bump_state(guild_id,next_at,channel_id,last_user_id,reminded,total) VALUES(?,?,?,?,0,1)
      ON CONFLICT(guild_id) DO UPDATE SET next_at = excluded.next_at, channel_id = excluded.channel_id, last_user_id = excluded.last_user_id, reminded = 0, total = total + 1`,
    [g, now + cfg.intervalMin * 60_000, channelId, userId]);
    let coins = 0;
    if (userId) {
      await db.run('INSERT INTO bump_users(guild_id,user_id,bumps) VALUES(?,?,1) ON CONFLICT(guild_id,user_id) DO UPDATE SET bumps = bumps + 1', [g, userId]);
      if (cfg.rewardCoins > 0) { await ctx.accounts.adjust(g, userId, { wallet: cfg.rewardCoins }, { type: 'bump_reward', note: 'Bump du serveur' }); coins = cfg.rewardCoins; }
    }
    return { nextAt: now + cfg.intervalMin * 60_000, coins };
  }

  /** Rappels de bump arrivés à échéance (marqués comme envoyés). */
  async function dueBumps() {
    const rows = await db.all('SELECT * FROM bump_state WHERE reminded = 0 AND next_at <= ?', [ctx.now()]);
    for (const r of rows) await db.run('UPDATE bump_state SET reminded = 1 WHERE guild_id = ?', [r.guild_id]);
    return rows;
  }
  const bumpState = (g) => db.get('SELECT * FROM bump_state WHERE guild_id = ?', [g]);
  const bumpTop = (g, limit = 10) => db.all('SELECT user_id AS id, bumps AS n FROM bump_users WHERE guild_id = ? ORDER BY bumps DESC, user_id LIMIT ?', [g, limit]);

  return { weeklyTop, claimWeek, recordJoin, recordLeave, counts, top, inviterOf, addBonus, resetUser, payDue, addReward, removeReward, listRewards, rolesFor, recordBump, dueBumps, bumpState, bumpTop };
};
