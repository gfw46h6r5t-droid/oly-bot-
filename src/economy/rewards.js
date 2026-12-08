'use strict';
const { CooldownError } = require('../utils/errors');
const { duration } = require('../utils/format');

const H = 3_600_000;
const KINDS = {
  daily: { col: 'last_daily_at', cooldown: 24 * H, amount: 'dailyAmount', label: 'récompense quotidienne' },
  weekly: { col: 'last_weekly_at', cooldown: 7 * 24 * H, amount: 'weeklyAmount', label: 'récompense hebdomadaire' },
  monthly: { col: 'last_monthly_at', cooldown: 30 * 24 * H, amount: 'monthlyAmount', label: 'récompense mensuelle' },
};

module.exports = function createRewards(ctx) {
  const { db, settings, accounts } = ctx;

  async function claim(guildId, userId, kind) {
    const k = KINDS[kind];
    if (!k) throw new Error(`Type de récompense inconnu : ${kind}`);
    const eco = await settings.eco(guildId);
    return db.transaction(async () => {
      const acc = await accounts.ensureAccount(guildId, userId);
      const now = ctx.now();
      const last = acc[k.col];
      if (now < last + k.cooldown) {
        throw new CooldownError(`Ta ${k.label} sera disponible dans **${duration(last + k.cooldown - now)}**.`, last + k.cooldown);
      }
      let streak = acc.daily_streak;
      let bonus = 0;
      const base = eco[k.amount];
      if (kind === 'daily') {
        streak = last && now - last <= k.cooldown * 2 ? streak + 1 : 1;
        bonus = Math.floor((base * Math.min(streak - 1, eco.dailyStreakMax) * eco.dailyStreakBonusPct) / 100);
      }
      const gross = base + bonus;
      const tax = Math.floor((gross * eco.incomeTaxPct) / 100);
      const net = gross - tax;
      if (net > 0) await accounts.adjust(guildId, userId, { wallet: net }, { type: kind, note: tax ? `Taxe ${tax}` : null });
      await accounts.addTreasury(guildId, tax);
      await db.run(`UPDATE users SET ${k.col} = ?, daily_streak = ? WHERE guild_id = ? AND user_id = ?`,
        [now, streak, guildId, userId]);
      return { kind, gross, bonus, tax, net, streak, nextAt: now + k.cooldown };
    });
  }

  return { claim, KINDS };
};
