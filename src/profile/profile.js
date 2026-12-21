'use strict';
const { dayKey } = require('../stats/stats');

const DAY = 86_400_000;

/** Fiche complète d'un membre : argent, placements, patrimoine, entreprises, niveau, historique. */
module.exports = function createProfile(ctx) {
  const { db } = ctx;

  /** Évolution de l'argent (liquide + banque) en fin de journée, sur `days` jours. */
  async function moneySeries(g, u, days = 30) {
    const start = ctx.now() - (days - 1) * DAY;
    const firstDay = dayKey(start);
    const before = await db.get(`SELECT wallet_after + bank_after AS v FROM transactions WHERE guild_id = ? AND user_id = ? AND created_at < ? ORDER BY id DESC LIMIT 1`, [g, u, start - (start % 1)]);
    const rows = await db.all(`SELECT created_at, wallet_after + bank_after AS v FROM transactions WHERE guild_id = ? AND user_id = ? AND created_at >= ? ORDER BY id`, [g, u, start - DAY]);
    const lastOfDay = new Map();
    let carry = before?.v ?? null;
    for (const r of rows) {
      const d = dayKey(r.created_at);
      if (d < firstDay) carry = r.v;
      else lastOfDay.set(d, r.v);
    }
    const out = [];
    for (let i = days - 1; i >= 0; i -= 1) {
      const d = dayKey(ctx.now() - i * DAY);
      if (lastOfDay.has(d)) carry = lastOfDay.get(d);
      out.push({ day: d, value: carry ?? 0 });
    }
    return out;
  }

  async function overview(g, u) {
    const acc = await ctx.accounts.getAccount(g, u);
    const [nw, rank, level, job, owned, employer, cfg, flows] = await Promise.all([
      ctx.property.netWorth(g, u), ctx.leaderboard.rankOf(g, u), ctx.levels.get(g, u), ctx.jobs.current(g, u),
      db.all(`SELECT name, treasury FROM companies WHERE guild_id = ? AND owner_id = ? AND status = 'active' ORDER BY id`, [g, u]),
      db.get(`SELECT c.name, e.salary FROM company_employees e JOIN companies c ON c.id = e.company_id WHERE e.guild_id = ? AND e.user_id = ?`, [g, u]),
      ctx.settings.get(g),
      db.get(`SELECT COALESCE(SUM(CASE WHEN wallet_delta + bank_delta > 0 THEN wallet_delta + bank_delta END),0) AS income,
        COALESCE(SUM(CASE WHEN wallet_delta + bank_delta < 0 THEN -(wallet_delta + bank_delta) END),0) AS spent
        FROM transactions WHERE guild_id = ? AND user_id = ? AND created_at >= ? AND type NOT IN ('deposit','withdraw')`, [g, u, ctx.now() - 30 * DAY]),
    ]);
    const casino = await db.get('SELECT COUNT(*) AS games, COALESCE(SUM(payout - bet),0) AS net FROM casino_games WHERE guild_id = ? AND user_id = ?', [g, u]);
    const nwRank = await networthRank(g, u, nw.total);
    return {
      acc, nw, rank, nwRank, level, job, companies: owned, employer, eco: cfg.economy, flows, casino,
      bankrupt: acc.bankrupt_until > ctx.now() ? acc.bankrupt_until : null, series: await moneySeries(g, u, 30),
    };
  }

  /** Rang par patrimoine total (même calcul que /property top). */
  async function networthRank(g, u, total) {
    try {
      const all = await ctx.property.networthTop(g, { page: 0, size: 100000 });
      const i = all.rows.findIndex((r) => r.user_id === u);
      if (i >= 0) return { rank: i + 1, of: all.total };
      return { rank: all.rows.filter((r) => r.total > total).length + 1, of: all.total };
    } catch { return null; }
  }

  const portfolio = (g, u) => ctx.market.portfolio(g, u);

  async function assets(g, u) {
    const [props, companies, inv] = await Promise.all([
      ctx.property.mine(g, u),
      db.all(`SELECT c.id, c.name, c.treasury, (SELECT COUNT(*) FROM company_employees e WHERE e.company_id = c.id) AS staff FROM companies c
        WHERE c.guild_id = ? AND c.owner_id = ? AND c.status = 'active' ORDER BY c.id`, [g, u]),
      ctx.shop.inventory(g, u),
    ]);
    return { props, companies, inv };
  }

  const history = (g, u, size = 12) => ctx.accounts.history(g, u, { page: 0, size });

  return { overview, portfolio, assets, history, moneySeries };
};
