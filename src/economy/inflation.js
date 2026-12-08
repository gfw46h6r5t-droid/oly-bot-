'use strict';
const { UserError } = require('../utils/errors');
const DAY = 86_400_000;
const MIN_INDEX = 0.5;
const MAX_INDEX = 5;

module.exports = function createInflation(ctx) {
  const { db, settings, accounts } = ctx;

  async function getIndex(guildId) {
    await accounts.ensureGuild(guildId);
    return (await db.get('SELECT inflation_index AS i FROM guild_state WHERE guild_id = ?', [guildId])).i;
  }

  /** Prix ajusté à l'inflation (jamais inférieur à 1). */
  const scale = (base, index) => (base <= 0 ? 0 : Math.max(1, Math.round(base * index)));

  async function setIndex(guildId, value) {
    if (!Number.isFinite(value) || value < MIN_INDEX || value > MAX_INDEX) {
      throw new UserError(`L'indice doit être compris entre ${MIN_INDEX} et ${MAX_INDEX}.`);
    }
    await accounts.ensureGuild(guildId);
    await db.run('UPDATE guild_state SET inflation_index = ?, last_inflation_at = ? WHERE guild_id = ?', [value, ctx.now(), guildId]);
    return value;
  }

  /** Mode auto : l'indice suit l'argent moyen par membre, borné par une variation journalière max. */
  async function runAuto(guildId) {
    const eco = await settings.eco(guildId);
    if (eco.inflationMode !== 'auto') return null;
    const st = await db.get('SELECT inflation_index AS i, last_inflation_at AS t FROM guild_state WHERE guild_id = ?', [guildId]);
    if (!st || ctx.now() - st.t < DAY) return null;
    const agg = await db.get('SELECT COALESCE(SUM(wallet + bank),0) AS total, COUNT(*) AS n FROM users WHERE guild_id = ?', [guildId]);
    if (!agg.n) return null;
    const desired = Math.min(MAX_INDEX, Math.max(MIN_INDEX, agg.total / agg.n / eco.inflationTargetPerMember));
    const m = eco.inflationMaxDailyChangePct / 100;
    const factor = Math.min(1 + m, Math.max(1 - m, desired / st.i));
    const next = Math.min(MAX_INDEX, Math.max(MIN_INDEX, Math.round(st.i * factor * 10000) / 10000));
    await db.run('UPDATE guild_state SET inflation_index = ?, last_inflation_at = ? WHERE guild_id = ?', [next, ctx.now(), guildId]);
    return { from: st.i, to: next };
  }

  return { getIndex, setIndex, scale, runAuto, MIN_INDEX, MAX_INDEX };
};
