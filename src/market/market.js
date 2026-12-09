'use strict';
const seed = require('../config/seed');
const { UserError } = require('../utils/errors');
const { cleanName, cleanText, cleanUrl } = require('../utils/validate');
const { gaussian, float } = require('../utils/random');

const H = 3_600_000;
const DAY = 24 * H;
const MAX_UNITS = 9e15;
const SYMBOL_RE = /^(?=.*[A-Z])[A-Z0-9]{2,8}$/;
const MAX_IMPACT = 0.15;
const REVERT_K = 0.0002; // rappel vers le prix d'ancrage, par pas de 5 min
const STEP_MIN = 5;

const scaleOf = (a) => 10 ** a.decimals;
const valueOf = (units, price, a) => (units * price) / scaleOf(a);
const roundPrice = (p, a) => Math.max(a.type === 'stock' ? 0.01 : 0.000001, Math.round(p * 1e6) / 1e6);
const ceilV = (x) => Math.ceil(x - 1e-9);
const floorV = (x) => Math.floor(x + 1e-9);
const impactOf = (value, a) => Math.min(MAX_IMPACT, (value / a.liquidity) * 0.5);
const SQL_SCALE = '(CASE a.decimals WHEN 0 THEN 1.0 ELSE 1000000.0 END)';

module.exports = function createMarket(ctx) {
  const { db, settings, accounts } = ctx;
  const seeded = new Set();

  // ── Lecture ────────────────────────────────────────────────────────────
  async function ensureSeed(g) {
    if (seeded.has(g)) return;
    await db.transaction(async () => {
      await accounts.ensureGuild(g);
      const claim = await db.run('UPDATE guild_state SET market_seeded = 1 WHERE guild_id = ? AND market_seeded = 0', [g]);
      if (claim.changes === 1) {
        const now = ctx.now();
        for (const s of seed.stocks) {
          const id = await insertAsset(g, { type: 'stock', symbol: s.symbol, name: s.name, description: s.description, sector: s.sector, price: s.price,
            totalUnits: s.shares, capital: s.price * s.shares, volatility: s.vol, dividendYield: s.yield, profitMargin: s.margin, liquidity: Math.round(s.price * s.shares * 0.01), status: 'listed' }, now);
          await db.run('UPDATE assets SET float_units = ?, treasury = ? WHERE id = ?', [Math.floor(s.shares * 0.4), Math.round(s.price * s.shares * 0.05), id]);
        }
        for (const c of seed.cryptos) {
          await createCrypto(g, null, { symbol: c.symbol, name: c.name, description: c.description, price: c.price, supply: c.supply, volatility: c.vol, liquidity: c.liquidity });
        }
      }
    });
    // Mémorisé seulement si la création a été validée par sa propre transaction (un rollback parent l'annulerait).
    if (!db.inTransaction) seeded.add(g);
  }

  async function insertAsset(g, d, now) {
    const decimals = d.type === 'crypto' ? 6 : 0;
    const id = await db.insert(`INSERT INTO assets(guild_id,type,symbol,name,description,logo_url,sector,decimals,price,anchor,day_open,day_open_at,ath,total_units,float_units,
        capital,treasury,volatility_pct,drift_pct,liquidity,dividend_yield_pct,dividend_interval_h,last_dividend_at,profit_margin_pct,status,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [g, d.type, d.symbol, d.name, d.description ?? '', d.logoUrl ?? null, d.sector ?? '', decimals, d.price, d.price, d.price, now, d.price, d.totalUnits,
      d.type === 'crypto' ? d.totalUnits : 0, d.capital ?? 0, d.treasury ?? 0, d.volatility ?? 2, d.drift ?? 0, d.liquidity ?? 100000,
      d.dividendYield ?? 0, d.dividendInterval ?? 24, now, d.profitMargin ?? 0, d.status ?? 'private', now]);
    await db.run('INSERT INTO price_history(asset_id, ts, price) VALUES(?,?,?)', [id, now, d.price]);
    return id;
  }

  async function get(g, ref, { type = null, required = true } = {}) {
    await ensureSeed(g);
    const key = String(ref ?? '').trim();
    const asId = /^\d+$/.test(key) ? Number(key) : -1;
    const row = await db.get(`SELECT * FROM assets WHERE guild_id = ? AND (symbol = ? OR id = ?) ${type ? 'AND type = ?' : ''}`,
      type ? [g, key, asId, type] : [g, key, asId]);
    if (!row && required) throw new UserError(`Actif introuvable : \`${key.toUpperCase()}\`. Utilise la commande \`list\`.`);
    return row ?? null;
  }

  async function list(g, type, { includePrivate = false } = {}) {
    await ensureSeed(g);
    const statuses = includePrivate ? "('private','listed','halted')" : "('listed','halted')";
    return db.all(`SELECT * FROM assets WHERE guild_id = ? AND type = ? AND status IN ${statuses} ORDER BY symbol`, [g, type]);
  }

  async function tradable(g, ref, type = null) {
    const a = await get(g, ref, { type });
    if (a.status === 'private') throw new UserError(`**${a.symbol}** n'est pas encore coté en bourse.`);
    if (a.status === 'halted') throw new UserError(`La cotation de **${a.symbol}** est suspendue.`);
    if (a.status === 'bankrupt') throw new UserError(`**${a.symbol}** est en faillite.`);
    return a;
  }

  /** Convertit une saisie (« 12 », « 0,25 », « 50% », « tout ») en unités entières. */
  function parseUnits(input, a, { all = null } = {}) {
    const raw = String(input ?? '').trim().toLowerCase().replace(/\s+/g, '');
    if (!raw) throw new UserError('Indique une quantité.');
    if (['tout', 'all', 'max'].includes(raw)) {
      if (!all || all < 1) throw new UserError('Tu n\'as rien à utiliser.');
      return all;
    }
    const pct = raw.match(/^(\d+(?:[.,]\d+)?)%$/);
    if (pct) {
      if (all == null) throw new UserError('Les pourcentages ne sont pas acceptés ici.');
      const u = Math.floor((all * Number(pct[1].replace(',', '.'))) / 100);
      if (u < 1) throw new UserError('Ce pourcentage représente moins d\'une unité.');
      return u;
    }
    if (!/^\d+(?:[.,]\d+)?$/.test(raw)) throw new UserError('Quantité invalide. Exemples : `10`, `0,25`, `50%`, `tout`.');
    const [intPart, frac = ''] = raw.replace(',', '.').split('.');
    if (frac.length > a.decimals) throw new UserError(a.decimals === 0 ? 'Les actions s\'achètent à l\'unité (nombre entier).' : `Maximum ${a.decimals} décimales.`);
    const units = Number(intPart) * scaleOf(a) + Number(frac.padEnd(a.decimals, '0') || 0);
    if (!Number.isSafeInteger(units) || units < 1) throw new UserError('Quantité invalide.');
    if (units > MAX_UNITS) throw new UserError('Quantité trop élevée.');
    return units;
  }

  const feePctOf = (cfg, a) => (a.type === 'stock' ? cfg.market.stockFeePct : cfg.market.cryptoFeePct);
  const feeOf = (value, pct) => ceilV((value * pct) / 100);
  const unitsLabel = (a, units) => (a.decimals ? (units / scaleOf(a)).toLocaleString('fr-FR', { maximumFractionDigits: a.decimals }) : String(units));

  async function setPrice(a, p, now = ctx.now()) {
    const price = roundPrice(p, a);
    await db.run('UPDATE assets SET price = ?, ath = MAX(ath, ?) WHERE id = ?', [price, price, a.id]);
    await db.run('INSERT INTO price_history(asset_id, ts, price) VALUES(?,?,?)', [a.id, now, price]);
    return price;
  }

  async function guardInvestor(g, u, cfg) {
    await accounts.ensureAccount(g, u);
    if (cfg.market.blockWhileIndebted && (await accounts.debtOf(g, u))) {
      throw new UserError('Tu ne peux pas acheter d\'actifs tant que tu as un prêt en cours.');
    }
  }

  const addHolding = (g, u, assetId, units, cost) => db.run(
    `INSERT INTO holdings(guild_id,user_id,asset_id,units,cost) VALUES(?,?,?,?,?)
     ON CONFLICT(guild_id,user_id,asset_id) DO UPDATE SET units = units + excluded.units, cost = cost + excluded.cost`, [g, u, assetId, units, cost]);

  // ── Achat / vente au comptant ─────────────────────────────────────────
  async function buy(g, u, ref, units, { via = 'market', type = null } = {}) {
    const cfg = await settings.get(g);
    return db.transaction(async () => {
      const a = await tradable(g, ref, type);
      if (!Number.isSafeInteger(units) || units < 1) throw new UserError('Quantité invalide.');
      await guardInvestor(g, u, cfg);
      if (a.float_units < units) throw new UserError(`Pas assez de **${a.symbol}** disponibles sur le marché (${unitsLabel(a, a.float_units)}).`);
      const est = valueOf(units, a.price, a);
      if (est < 0.5) throw new UserError('Montant trop faible (minimum environ 1 pièce).');
      const i = impactOf(est, a);
      const exec = a.price * (1 + i / 2);
      const value = Math.max(1, ceilV(valueOf(units, exec, a)));
      const fee = feeOf(value, feePctOf(cfg, a));
      await accounts.adjust(g, u, { wallet: -(value + fee) }, { type: 'invest_buy', note: `${unitsLabel(a, units)} ${a.symbol}` });
      const moved = await db.run('UPDATE assets SET float_units = float_units - ? WHERE id = ? AND float_units >= ?', [units, a.id, units]);
      if (!moved.changes) throw new UserError('Le marché vient d\'être vidé, réessaie.');
      await addHolding(g, u, a.id, units, value + fee);
      await accounts.addTreasury(g, fee);
      await db.run('INSERT INTO trades(guild_id,user_id,asset_id,side,units,price,value,fee,via,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)', [g, u, a.id, 'buy', units, exec, value, fee, via, ctx.now()]);
      await setPrice(a, a.price * (1 + i));
      return { asset: a, units, price: exec, value, fee, total: value + fee, impactPct: i * 100 };
    });
  }

  async function sell(g, u, ref, units, { via = 'market', type = null } = {}) {
    const cfg = await settings.get(g);
    return db.transaction(async () => {
      const a = await tradable(g, ref, type);
      if (!Number.isSafeInteger(units) || units < 1) throw new UserError('Quantité invalide.');
      await accounts.ensureAccount(g, u);
      const h = await db.get('SELECT * FROM holdings WHERE guild_id = ? AND user_id = ? AND asset_id = ?', [g, u, a.id]);
      if (!h || h.units < units) throw new UserError(`Tu ne possèdes pas assez de **${a.symbol}** (${unitsLabel(a, h?.units ?? 0)}).`);
      const est = valueOf(units, a.price, a);
      const i = impactOf(est, a);
      const exec = a.price * (1 - i / 2);
      const value = floorV(valueOf(units, exec, a));
      const fee = Math.min(value, feeOf(value, feePctOf(cfg, a)));
      const net = value - fee;
      const costSold = units === h.units ? h.cost : Math.floor((h.cost * units) / h.units);
      if (units === h.units) await db.run('DELETE FROM holdings WHERE guild_id = ? AND user_id = ? AND asset_id = ?', [g, u, a.id]);
      else await db.run('UPDATE holdings SET units = units - ?, cost = cost - ? WHERE guild_id = ? AND user_id = ? AND asset_id = ?', [units, costSold, g, u, a.id]);
      if (net > 0) await accounts.adjust(g, u, { wallet: net }, { type: 'invest_sell', note: `${unitsLabel(a, units)} ${a.symbol}` });
      await db.run('UPDATE assets SET float_units = float_units + ? WHERE id = ?', [units, a.id]);
      await accounts.addTreasury(g, fee);
      const pnl = net - costSold;
      await db.run('INSERT INTO trades(guild_id,user_id,asset_id,side,units,price,value,fee,pnl,via,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)', [g, u, a.id, 'sell', units, exec, value, fee, pnl, via, ctx.now()]);
      await setPrice(a, a.price * (1 - i));
      return { asset: a, units, price: exec, value, fee, net, pnl, impactPct: i * 100 };
    });
  }

  /** Achat d'un budget en pièces : calcule la plus grande quantité finançable. */
  async function buyWithBudget(g, u, ref, budget, opts = {}) {
    const cfg = await settings.get(g);
    const a = await tradable(g, ref, opts.type);
    const pct = feePctOf(cfg, a);
    let units = Math.floor(((budget / (1 + pct / 100)) * scaleOf(a)) / a.price);
    for (let n = 0; n < 40 && units > 0; n += 1) {
      const est = valueOf(units, a.price, a);
      const exec = a.price * (1 + impactOf(est, a) / 2);
      const value = Math.max(1, ceilV(valueOf(units, exec, a)));
      if (value + feeOf(value, pct) <= budget) break;
      units = Math.floor(units * 0.998) - 1;
    }
    if (units < 1) throw new UserError('Budget trop faible pour acheter la moindre quantité.');
    return buy(g, u, ref, units, opts);
  }

  // ── Ordres limites ─────────────────────────────────────────────────────
  async function placeOrder(g, u, ref, side, units, limit, { type = null } = {}) {
    const cfg = await settings.get(g);
    return db.transaction(async () => {
      const a = await tradable(g, ref, type);
      if (!['buy', 'sell'].includes(side)) throw new UserError('Sens d\'ordre invalide.');
      if (!Number.isSafeInteger(units) || units < 1) throw new UserError('Quantité invalide.');
      if (!Number.isFinite(limit) || limit <= 0) throw new UserError('Prix limite invalide.');
      limit = roundPrice(limit, a);
      const open = (await db.get(`SELECT COUNT(*) AS c FROM orders WHERE guild_id = ? AND user_id = ? AND status = 'open'`, [g, u])).c;
      if (open >= cfg.market.maxOpenOrders) throw new UserError(`Tu as déjà ${open} ordres ouverts (maximum ${cfg.market.maxOpenOrders}).`);
      await accounts.ensureAccount(g, u);
      const now = ctx.now();
      const expires = now + cfg.market.orderExpiryDays * DAY;
      let reserved = 0;
      let cost = 0;
      if (side === 'buy') {
        await guardInvestor(g, u, cfg);
        if (limit >= a.price) throw new UserError(`Un ordre d'achat limite doit être **inférieur** au cours actuel (${a.price}). Utilise \`buy\` pour acheter maintenant.`);
        const v = Math.max(1, ceilV(valueOf(units, limit, a)));
        reserved = v + feeOf(v, feePctOf(cfg, a));
        await accounts.adjust(g, u, { wallet: -reserved }, { type: 'order_reserve', note: `Ordre ${a.symbol}` });
      } else {
        if (limit <= a.price) throw new UserError(`Un ordre de vente limite doit être **supérieur** au cours actuel (${a.price}). Utilise \`sell\` pour vendre maintenant.`);
        const h = await db.get('SELECT * FROM holdings WHERE guild_id = ? AND user_id = ? AND asset_id = ?', [g, u, a.id]);
        if (!h || h.units < units) throw new UserError(`Tu ne possèdes pas assez de **${a.symbol}**.`);
        cost = units === h.units ? h.cost : Math.floor((h.cost * units) / h.units);
        if (units === h.units) await db.run('DELETE FROM holdings WHERE guild_id = ? AND user_id = ? AND asset_id = ?', [g, u, a.id]);
        else await db.run('UPDATE holdings SET units = units - ?, cost = cost - ? WHERE guild_id = ? AND user_id = ? AND asset_id = ?', [units, cost, g, u, a.id]);
      }
      const id = await db.insert('INSERT INTO orders(guild_id,user_id,asset_id,side,units,limit_price,reserved,cost,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?)', [g, u, a.id, side, units, limit, reserved, cost, now, expires]);
      return { id, asset: a, side, units, limit, reserved, expiresAt: expires };
    });
  }

  const closeOrder = (o, status, now = ctx.now()) => db.run('UPDATE orders SET status = ?, closed_at = ? WHERE id = ?', [status, now, o.id]);

  async function refundOrder(o) {
    if (o.side === 'buy') {
      if (o.reserved > 0) await accounts.adjust(o.guild_id, o.user_id, { wallet: o.reserved }, { type: 'order_refund', note: `Ordre #${o.id}` });
    } else {
      await addHolding(o.guild_id, o.user_id, o.asset_id, o.units, o.cost);
    }
  }

  async function cancelOrder(g, u, id) {
    return db.transaction(async () => {
      const o = await db.get('SELECT * FROM orders WHERE id = ? AND guild_id = ?', [Number(id), g]);
      if (!o || o.user_id !== u) throw new UserError('Ordre introuvable.');
      if (o.status !== 'open') throw new UserError('Cet ordre n\'est plus ouvert.');
      const a = await db.get('SELECT * FROM assets WHERE id = ?', [o.asset_id]);
      if (a.status === 'bankrupt' && o.side === 'sell') { await closeOrder(o, 'cancelled'); return o; }
      await refundOrder(o);
      await closeOrder(o, 'cancelled');
      return { ...o, symbol: a.symbol };
    });
  }

  async function openOrders(g, u, type = null) {
    return db.all(`SELECT o.*, a.symbol, a.price, a.decimals, a.type FROM orders o JOIN assets a ON a.id = o.asset_id
                   WHERE o.guild_id = ? AND o.user_id = ? AND o.status = 'open' ${type ? 'AND a.type = ?' : ''} ORDER BY o.id`, type ? [g, u, type] : [g, u]);
  }

  async function processOrders(g, events) {
    const cfg = await settings.get(g);
    const now = ctx.now();
    const open = await db.all(`SELECT o.id FROM orders o WHERE o.guild_id = ? AND o.status = 'open'`, [g]);
    for (const { id } of open) {
      await db.transaction(async () => {
        const o = await db.get('SELECT * FROM orders WHERE id = ?', [id]);
        if (!o || o.status !== 'open') return;
        const a = await db.get('SELECT * FROM assets WHERE id = ?', [o.asset_id]);
        if (a.status === 'bankrupt') return;
        if (o.expires_at <= now) {
          await refundOrder(o); await closeOrder(o, 'cancelled', now);
          events.push({ type: 'order_expired', userId: o.user_id, symbol: a.symbol, orderId: o.id });
          return;
        }
        if (a.status !== 'listed') return;
        if (o.side === 'buy' && a.price <= o.limit_price && a.float_units >= o.units) {
          const value = Math.max(1, ceilV(valueOf(o.units, a.price, a)));
          const fee = feeOf(value, feePctOf(cfg, a));
          const refund = o.reserved - (value + fee);
          if (refund > 0) await accounts.adjust(g, o.user_id, { wallet: refund }, { type: 'order_refund', note: `Ordre #${o.id}` });
          await db.run('UPDATE assets SET float_units = float_units - ? WHERE id = ?', [o.units, a.id]);
          await addHolding(g, o.user_id, a.id, o.units, value + fee);
          await accounts.addTreasury(g, fee);
          await db.run('INSERT INTO trades(guild_id,user_id,asset_id,side,units,price,value,fee,via,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)', [g, o.user_id, a.id, 'buy', o.units, a.price, value, fee, 'order', now]);
          await closeOrder(o, 'filled', now);
          events.push({ type: 'order_filled', userId: o.user_id, symbol: a.symbol, side: 'buy', units: o.units, label: unitsLabel(a, o.units), price: a.price, total: value + fee });
        } else if (o.side === 'sell' && a.price >= o.limit_price) {
          const value = floorV(valueOf(o.units, a.price, a));
          const fee = Math.min(value, feeOf(value, feePctOf(cfg, a)));
          const net = value - fee;
          if (net > 0) await accounts.adjust(g, o.user_id, { wallet: net }, { type: 'invest_sell', note: `Ordre #${o.id} ${a.symbol}` });
          await db.run('UPDATE assets SET float_units = float_units + ? WHERE id = ?', [o.units, a.id]);
          await accounts.addTreasury(g, fee);
          await db.run('INSERT INTO trades(guild_id,user_id,asset_id,side,units,price,value,fee,pnl,via,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)', [g, o.user_id, a.id, 'sell', o.units, a.price, value, fee, net - o.cost, 'order', now]);
          await closeOrder(o, 'filled', now);
          events.push({ type: 'order_filled', userId: o.user_id, symbol: a.symbol, side: 'sell', units: o.units, label: unitsLabel(a, o.units), price: a.price, total: net });
        }
      });
    }
  }

  // ── Portefeuille, classements, historiques ──────────────────────────────
  async function portfolio(g, u) {
    await ensureSeed(g);
    await accounts.ensureAccount(g, u);
    const rows = await db.all(`SELECT h.units, h.cost, a.* FROM holdings h JOIN assets a ON a.id = h.asset_id WHERE h.guild_id = ? AND h.user_id = ? ORDER BY a.type, a.symbol`, [g, u]);
    const positions = rows.map((r) => {
      const value = floorV(valueOf(r.units, r.price, r));
      return { asset: r, units: r.units, label: unitsLabel(r, r.units), cost: r.cost, value, pnl: value - r.cost, pnlPct: r.cost ? ((value - r.cost) / r.cost) * 100 : 0 };
    });
    const orders = await openOrders(g, u);
    return { positions, orders, value: positions.reduce((s, p) => s + p.value, 0), cost: positions.reduce((s, p) => s + p.cost, 0),
      reserved: orders.filter((o) => o.side === 'buy').reduce((s, o) => s + o.reserved, 0) };
  }

  async function traders(g, type, { page = 0, size = 10 } = {}) {
    await ensureSeed(g);
    const realized = await db.all('SELECT t.user_id, SUM(t.pnl) AS pnl, SUM(t.value) AS volume FROM trades t JOIN assets a ON a.id = t.asset_id WHERE t.guild_id = ? AND a.type = ? GROUP BY t.user_id', [g, type]);
    const open = await db.all(`SELECT h.user_id, SUM(CAST(h.units * a.price / ${SQL_SCALE} AS INTEGER) - h.cost) AS pnl
                               FROM holdings h JOIN assets a ON a.id = h.asset_id WHERE h.guild_id = ? AND a.type = ? GROUP BY h.user_id`, [g, type]);
    const divs = type === 'stock' ? await db.all(`SELECT user_id, SUM(bank_delta) AS d FROM transactions WHERE guild_id = ? AND type = 'dividend' GROUP BY user_id`, [g]) : [];
    const score = new Map();
    const add = (id, k, v) => { const e = score.get(id) ?? { user_id: id, pnl: 0, unrealized: 0, dividends: 0, volume: 0 }; e[k] += v; score.set(id, e); };
    realized.forEach((r) => { add(r.user_id, 'pnl', r.pnl); add(r.user_id, 'volume', r.volume); });
    open.forEach((r) => add(r.user_id, 'unrealized', r.pnl));
    divs.forEach((r) => add(r.user_id, 'dividends', r.d));
    const all = [...score.values()].map((e) => ({ ...e, total: e.pnl + e.unrealized + e.dividends })).sort((x, y) => y.total - x.total);
    return { rows: all.slice(page * size, (page + 1) * size), total: all.length, pages: Math.max(1, Math.ceil(all.length / size)) };
  }

  async function trades(g, u, { page = 0, size = 10, type = null } = {}) {
    const where = `t.guild_id = ? AND t.user_id = ? ${type ? 'AND a.type = ?' : ''}`;
    const args = type ? [g, u, type] : [g, u];
    const total = (await db.get(`SELECT COUNT(*) AS c FROM trades t JOIN assets a ON a.id = t.asset_id WHERE ${where}`, args)).c;
    const rows = await db.all(`SELECT t.*, a.symbol, a.decimals FROM trades t JOIN assets a ON a.id = t.asset_id WHERE ${where} ORDER BY t.id DESC LIMIT ? OFFSET ?`, [...args, size, page * size]);
    return { rows, total, pages: Math.max(1, Math.ceil(total / size)) };
  }

  async function stats(g, ref, type = null) {
    const a = await get(g, ref, { type });
    const since = ctx.now() - DAY;
    const r = await db.get('SELECT MIN(price) AS lo, MAX(price) AS hi FROM price_history WHERE asset_id = ? AND ts >= ?', [a.id, since]);
    const v = await db.get('SELECT COALESCE(SUM(value),0) AS vol, COUNT(*) AS n FROM trades WHERE asset_id = ? AND created_at >= ?', [a.id, since]);
    const holders = await db.get('SELECT COUNT(DISTINCT user_id) AS c FROM holdings WHERE asset_id = ?', [a.id]);
    return { asset: a, low24: Math.min(r.lo ?? a.price, a.price), high24: Math.max(r.hi ?? a.price, a.price), volume24: v.vol, trades24: v.n, holders: holders.c,
      marketCap: a.price * (a.total_units / scaleOf(a)), circulating: a.total_units - a.float_units };
  }

  async function chartPoints(g, ref, periodMs, type = null) {
    const a = await get(g, ref, { type });
    const rows = await db.all('SELECT price FROM price_history WHERE asset_id = ? AND ts >= ? ORDER BY ts', [a.id, ctx.now() - periodMs]);
    const points = rows.map((r) => r.price);
    if (points.at(-1) !== a.price) points.push(a.price);
    return { asset: a, points };
  }

  // ── Administration ──────────────────────────────────────────────────────
  const num = (v, label, { min = -Infinity, max = Infinity } = {}) => {
    if (!Number.isFinite(v) || v < min || v > max) throw new UserError(`${label} invalide (entre ${min} et ${max}).`);
    return v;
  };
  const symbolOf = (s) => {
    const sym = String(s ?? '').trim().toUpperCase();
    if (!SYMBOL_RE.test(sym)) throw new UserError('Le symbole doit faire 2 à 8 caractères (lettres/chiffres, au moins une lettre).');
    return sym;
  };
  const duplicate = (err) => { if (String(err.message).includes('UNIQUE')) throw new UserError('Ce symbole existe déjà.'); throw err; };

  async function createStock(g, actor, d) {
    await ensureSeed(g);
    const symbol = symbolOf(d.symbol);
    const name = cleanName(d.name, { min: 2, max: 40, label: 'Le nom' });
    const shares = num(d.shares, 'Le nombre d\'actions', { min: 100, max: 1e9 });
    const capital = num(d.capital, 'Le capital', { min: 1000, max: 1e13 });
    if (!Number.isInteger(shares) || !Number.isInteger(capital)) throw new UserError('Capital et nombre d\'actions : nombres entiers.');
    const price = Math.max(0.01, Math.round((capital / shares) * 100) / 100);
    try {
      const id = await insertAsset(g, { type: 'stock', symbol, name, description: cleanText(d.description, { max: 300 }), logoUrl: cleanUrl(d.logoUrl), sector: cleanText(d.sector, { max: 40 }),
        price, totalUnits: shares, capital, treasury: Math.round(capital * 0.05), volatility: num(d.volatility ?? 2, 'La volatilité', { min: 0, max: 50 }),
        dividendYield: num(d.dividendYield ?? 0, 'Le rendement', { min: 0, max: 20 }), profitMargin: num(d.profitMargin ?? 0, 'La marge', { min: 0, max: 20 }),
        liquidity: Math.max(1000, Math.round(capital * 0.01)) }, ctx.now());
      await ctx.audit.log(g, actor, 'market.stock_create', { symbol, shares, capital });
      return db.get('SELECT * FROM assets WHERE id = ?', [id]);
    } catch (err) { return duplicate(err); }
  }

  async function createCrypto(g, actor, d) {
    const symbol = symbolOf(d.symbol);
    const name = cleanName(d.name, { min: 2, max: 40, label: 'Le nom' });
    const supply = num(d.supply, 'L\'offre totale', { min: 1, max: 9e9 });
    const price = num(d.price, 'Le prix', { min: 0.000001, max: 1e9 });
    try {
      const id = await insertAsset(g, { type: 'crypto', symbol, name, description: cleanText(d.description, { max: 300 }), logoUrl: cleanUrl(d.logoUrl), price,
        totalUnits: Math.round(supply * 1e6), volatility: num(d.volatility ?? 6, 'La volatilité', { min: 0, max: 80 }), drift: num(d.drift ?? 0, 'La dérive', { min: -50, max: 50 }),
        liquidity: Math.round(num(d.liquidity ?? Math.max(10000, price * supply * 0.001), 'La liquidité', { min: 1000, max: 1e13 })), status: 'listed' }, ctx.now());
      if (actor) await ctx.audit.log(g, actor, 'market.crypto_create', { symbol, supply, price });
      return db.get('SELECT * FROM assets WHERE id = ?', [id]);
    } catch (err) { return duplicate(err); }
  }

  async function edit(g, actor, ref, c) {
    const a = await get(g, ref);
    const n = { name: a.name, description: a.description, logo_url: a.logo_url, sector: a.sector, volatility_pct: a.volatility_pct, drift_pct: a.drift_pct, liquidity: a.liquidity,
      dividend_yield_pct: a.dividend_yield_pct, dividend_interval_h: a.dividend_interval_h, profit_margin_pct: a.profit_margin_pct, anchor: a.anchor };
    if (c.name !== undefined) n.name = cleanName(c.name, { min: 2, max: 40, label: 'Le nom' });
    if (c.description !== undefined) n.description = cleanText(c.description, { max: 300 });
    if (c.logoUrl !== undefined) n.logo_url = cleanUrl(c.logoUrl);
    if (c.sector !== undefined) n.sector = cleanText(c.sector, { max: 40 });
    if (c.volatility !== undefined) n.volatility_pct = num(c.volatility, 'La volatilité', { min: 0, max: 80 });
    if (c.drift !== undefined) n.drift_pct = num(c.drift, 'La dérive', { min: -50, max: 50 });
    if (c.liquidity !== undefined) n.liquidity = Math.round(num(c.liquidity, 'La liquidité', { min: 1000, max: 1e13 }));
    if (c.dividendYield !== undefined) n.dividend_yield_pct = num(c.dividendYield, 'Le rendement', { min: 0, max: 20 });
    if (c.dividendInterval !== undefined) n.dividend_interval_h = Math.round(num(c.dividendInterval, 'L\'intervalle', { min: 1, max: 720 }));
    if (c.profitMargin !== undefined) n.profit_margin_pct = num(c.profitMargin, 'La marge', { min: 0, max: 20 });
    if (c.anchor !== undefined) n.anchor = num(c.anchor, 'L\'ancrage', { min: 0.000001, max: 1e12 });
    await db.run(`UPDATE assets SET name=?, description=?, logo_url=?, sector=?, volatility_pct=?, drift_pct=?, liquidity=?, dividend_yield_pct=?, dividend_interval_h=?, profit_margin_pct=?, anchor=? WHERE id=?`,
      [n.name, n.description, n.logo_url, n.sector, n.volatility_pct, n.drift_pct, n.liquidity, n.dividend_yield_pct, n.dividend_interval_h, n.profit_margin_pct, n.anchor, a.id]);
    await ctx.audit.log(g, actor, 'market.edit', { symbol: a.symbol, changes: c });
    return get(g, a.id);
  }

  async function ipo(g, actor, ref, { price = null, floatPct = 30 } = {}) {
    return db.transaction(async () => {
      const a = await get(g, ref, { type: 'stock' });
      if (a.status !== 'private') throw new UserError(`**${a.symbol}** est déjà coté.`);
      num(floatPct, 'Le flottant', { min: 1, max: 100 });
      const p = price ? num(price, 'Le prix', { min: 0.01, max: 1e9 }) : a.price;
      const floatUnits = Math.floor((a.total_units * floatPct) / 100);
      await db.run(`UPDATE assets SET status = 'listed', float_units = ?, price = ?, anchor = ?, day_open = ?, day_open_at = ?, ath = ?, last_dividend_at = ? WHERE id = ?`, [floatUnits, p, p, p, ctx.now(), p, ctx.now(), a.id]);
      await db.run('INSERT INTO price_history(asset_id, ts, price) VALUES(?,?,?)', [a.id, ctx.now(), p]);
      await ctx.audit.log(g, actor, 'market.ipo', { symbol: a.symbol, price: p, floatPct });
      return { asset: await get(g, a.id), floatUnits, price: p };
    });
  }

  async function adminSetPrice(g, actor, ref, p) {
    return db.transaction(async () => {
      const a = await get(g, ref);
      if (a.status === 'bankrupt') throw new UserError('Cet actif est en faillite.');
      const old = a.price;
      const price = await setPrice(a, num(p, 'Le prix', { min: 0.000001, max: 1e12 }));
      await ctx.audit.log(g, actor, 'market.set_price', { symbol: a.symbol, from: old, to: price });
      return { asset: a, from: old, to: price };
    });
  }

  async function setStatus(g, actor, ref, status) {
    const a = await get(g, ref);
    if (a.status === 'private' || a.status === 'bankrupt') throw new UserError('Cet actif ne peut pas être suspendu/repris dans son état actuel.');
    await db.run('UPDATE assets SET status = ? WHERE id = ?', [status, a.id]);
    await ctx.audit.log(g, actor, `market.${status}`, { symbol: a.symbol });
    return a;
  }

  const tradeRow = (g, u, assetId, side, units, price, value, pnl, via, now) => db.run(
    'INSERT INTO trades(guild_id,user_id,asset_id,side,units,price,value,fee,pnl,via,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)', [g, u, assetId, side, units, price, value, 0, pnl, via, now]);

  /** Faillite : positions perdues (pertes enregistrées), ordres annulés. */
  async function bankrupt(g, actor, ref) {
    return db.transaction(async () => {
      const a = await get(g, ref);
      if (a.status === 'bankrupt') throw new UserError('Déjà en faillite.');
      const orders = await db.all(`SELECT * FROM orders WHERE asset_id = ? AND status = 'open'`, [a.id]);
      for (const o of orders) { if (o.side === 'buy') await refundOrder(o); await closeOrder(o, 'cancelled'); }
      const hs = await db.all('SELECT * FROM holdings WHERE asset_id = ?', [a.id]);
      const now = ctx.now();
      for (const h of hs) await tradeRow(g, h.user_id, a.id, 'sell', h.units, 0, 0, -h.cost, 'bankruptcy', now);
      for (const o of orders.filter((x) => x.side === 'sell')) await tradeRow(g, o.user_id, a.id, 'sell', o.units, 0, 0, -o.cost, 'bankruptcy', now);
      await db.run('DELETE FROM holdings WHERE asset_id = ?', [a.id]);
      await db.run(`UPDATE assets SET status = 'bankrupt', float_units = 0, treasury = 0 WHERE id = ?`, [a.id]);
      if (actor) await ctx.audit.log(g, actor, 'market.bankrupt', { symbol: a.symbol });
      return { asset: a, holders: new Set([...hs.map((h) => h.user_id), ...orders.filter((x) => x.side === 'sell').map((x) => x.user_id)]).size };
    });
  }

  /** Retrait de la cote : les porteurs sont remboursés au dernier cours, puis l'actif disparaît. */
  async function delist(g, actor, ref) {
    return db.transaction(async () => {
      const a = await get(g, ref);
      const orders = await db.all(`SELECT * FROM orders WHERE asset_id = ? AND status = 'open'`, [a.id]);
      for (const o of orders) await refundOrder(o);
      let paid = 0;
      if (a.status !== 'bankrupt' && a.status !== 'private') {
        for (const h of await db.all('SELECT * FROM holdings WHERE asset_id = ?', [a.id])) {
          const v = floorV(valueOf(h.units, a.price, a));
          if (v > 0) { await accounts.adjust(g, h.user_id, { wallet: v }, { type: 'delist_payout', note: a.symbol }); paid += v; }
        }
      }
      await db.run('DELETE FROM assets WHERE id = ?', [a.id]);
      await ctx.audit.log(g, actor, 'market.delist', { symbol: a.symbol, paid });
      return { asset: a, paid };
    });
  }

  // ── Événements de marché (krachs, bull runs…) ───────────────────────────
  async function startEvent(g, actor, { name, kind = 'custom', scope = 'all', symbol = null, totalPct, durationH }) {
    await ensureSeed(g);
    num(totalPct, 'L\'amplitude', { min: -90, max: 500 });
    num(durationH, 'La durée', { min: 0.25, max: 720 });
    let assetId = null;
    if (scope === 'asset') assetId = (await get(g, symbol)).id;
    const now = ctx.now();
    const id = await db.insert('INSERT INTO market_events(guild_id,name,kind,scope,asset_id,total_pct,starts_at,ends_at,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
      [g, cleanText(name, { max: 60 }) || kind, kind, scope, assetId, totalPct, now, now + durationH * H, actor, now]);
    await ctx.audit.log(g, actor, 'market.event', { id, kind, scope, totalPct, durationH });
    return db.get('SELECT * FROM market_events WHERE id = ?', [id]);
  }

  async function activeEvents(g) {
    return db.all(`SELECT e.*, a.symbol FROM market_events e LEFT JOIN assets a ON a.id = e.asset_id WHERE e.guild_id = ? AND e.ends_at > ? ORDER BY e.ends_at`, [g, ctx.now()]);
  }

  async function endEvent(g, actor, id) {
    const r = await db.run('UPDATE market_events SET ends_at = ? WHERE id = ? AND guild_id = ? AND ends_at > ?', [ctx.now(), Number(id), g, ctx.now()]);
    if (!r.changes) throw new UserError('Événement introuvable ou déjà terminé.');
    await ctx.audit.log(g, actor, 'market.event_end', { id });
  }

  // ── Liquidation (prêts impayés, faillite personnelle) ───────────────────
  /** Vend des positions (les plus grosses d'abord) à `pct` % de leur valeur jusqu'à couvrir `needed`. */
  async function seizeHoldings(g, u, needed, pct) {
    return db.transaction(async () => {
      const rows = await db.all(`SELECT h.units, h.cost, a.* FROM holdings h JOIN assets a ON a.id = h.asset_id WHERE h.guild_id = ? AND h.user_id = ? AND a.status IN ('listed','halted')`, [g, u]);
      rows.sort((x, y) => valueOf(y.units, y.price, y) - valueOf(x.units, x.price, x));
      let got = 0;
      const items = [];
      for (const r of rows) {
        if (got >= needed) break;
        const unitVal = (r.price / scaleOf(r)) * (pct / 100);
        const units = Math.min(r.units, Math.ceil((needed - got) / unitVal));
        const value = floorV(units * unitVal);
        if (value <= 0 || units <= 0) continue;
        const cost = units === r.units ? r.cost : Math.floor((r.cost * units) / r.units);
        if (units === r.units) await db.run('DELETE FROM holdings WHERE guild_id = ? AND user_id = ? AND asset_id = ?', [g, u, r.id]);
        else await db.run('UPDATE holdings SET units = units - ?, cost = cost - ? WHERE guild_id = ? AND user_id = ? AND asset_id = ?', [units, cost, g, u, r.id]);
        await db.run('UPDATE assets SET float_units = float_units + ? WHERE id = ?', [units, r.id]);
        await tradeRow(g, u, r.id, 'sell', units, r.price, value, value - cost, 'seizure', ctx.now());
        got += value;
        items.push({ symbol: r.symbol, label: unitsLabel(r, units), value });
      }
      return { value: got, items };
    });
  }

  /** Faillite personnelle : annule les ordres (remboursés avant saisie) et efface les positions. */
  async function wipeUser(g, u) {
    return db.transaction(async () => {
      for (const o of await db.all(`SELECT * FROM orders WHERE guild_id = ? AND user_id = ? AND status = 'open'`, [g, u])) {
        await refundOrder(o); await closeOrder(o, 'cancelled');
      }
      const rows = await db.all('SELECT h.units, h.cost, a.* FROM holdings h JOIN assets a ON a.id = h.asset_id WHERE h.guild_id = ? AND h.user_id = ?', [g, u]);
      for (const r of rows) {
        await db.run(`UPDATE assets SET float_units = float_units + ? WHERE id = ? AND status != 'bankrupt'`, [r.units, r.id]);
        await tradeRow(g, u, r.id, 'sell', r.units, r.price, 0, -r.cost, 'bankruptcy', ctx.now());
      }
      await db.run('DELETE FROM holdings WHERE guild_id = ? AND user_id = ?', [g, u]);
      return rows.length;
    });
  }

  // ── Pas de simulation (appelé par le planificateur) ─────────────────────
  async function tick(g) {
    await ensureSeed(g);
    const events = [];
    const now = ctx.now();
    const stepsPerDay = 1440 / STEP_MIN;
    await db.transaction(async () => {
      const assets = await db.all(`SELECT * FROM assets WHERE guild_id = ? AND status = 'listed'`, [g]);
      const active = await db.all('SELECT * FROM market_events WHERE guild_id = ? AND starts_at <= ? AND ends_at > ?', [g, now, now]);
      for (const a of assets) {
        let evt = 0;
        for (const e of active) {
          if (e.scope === 'all' || e.scope === a.type || (e.scope === 'asset' && e.asset_id === a.id)) evt += Math.log(1 + e.total_pct / 100) / Math.max(1, (e.ends_at - e.starts_at) / (STEP_MIN * 60_000));
        }
        const r = Math.max(-0.25, Math.min(0.25, a.drift_pct / 100 / stepsPerDay - REVERT_K * Math.log(a.price / a.anchor) + (a.volatility_pct / 100 / Math.sqrt(stepsPerDay)) * gaussian() + evt));
        let price = roundPrice(a.price * Math.exp(r), a);
        let treasury = a.treasury;
        let lastDiv = a.last_dividend_at;
        const rollDay = now - a.day_open_at >= DAY;
        const dayOpen = rollDay ? price : a.day_open;
        const dayOpenAt = rollDay ? now : a.day_open_at;

        if (a.type === 'stock' && now - a.last_dividend_at >= a.dividend_interval_h * H) {
          lastDiv = now;
          if (a.profit_margin_pct > 0) {
            const f = float() * 4 - 1; // résultat simulé : de −1× à +3× la marge (moyenne 1×)
            const earnings = Math.round(price * a.total_units * (a.profit_margin_pct / 100) * f);
            treasury = Math.max(0, treasury + earnings);
            price = roundPrice(price * (1 + (f - 1) * (a.profit_margin_pct / 100) * 0.5), a);
            events.push({ type: 'earnings', symbol: a.symbol, earnings });
          }
          const holders = await db.all(`SELECT user_id, SUM(units) AS u FROM (SELECT user_id, units FROM holdings WHERE asset_id = ? UNION ALL
                                        SELECT user_id, units FROM orders WHERE asset_id = ? AND side = 'sell' AND status = 'open') GROUP BY user_id`, [a.id, a.id]);
          const held = holders.reduce((s, h) => s + h.u, 0);
          const wanted = Math.floor(held * price * (a.dividend_yield_pct / 100));
          const total = Math.min(treasury, wanted);
          if (total > 0 && held > 0) {
            let paid = 0;
            for (const h of holders) {
              const share = Math.floor((total * h.u) / held);
              if (share > 0) { await accounts.adjust(g, h.user_id, { bank: share }, { type: 'dividend', note: a.symbol }); paid += share; }
            }
            treasury -= paid;
            if (paid > 0) events.push({ type: 'dividend', symbol: a.symbol, total: paid, perUnit: paid / held });
          }
        }
        const threshold = a.type === 'stock' ? 0.02 : 0.0005;
        await db.run('UPDATE assets SET price = ?, ath = MAX(ath, ?), treasury = ?, last_dividend_at = ?, day_open = ?, day_open_at = ? WHERE id = ?', [price, price, treasury, lastDiv, dayOpen, dayOpenAt, a.id]);
        await db.run('INSERT INTO price_history(asset_id, ts, price) VALUES(?,?,?)', [a.id, now, price]);
        if (price <= a.anchor * threshold) {
          const res = await bankrupt(g, null, a.id);
          events.push({ type: 'market_bankrupt', symbol: a.symbol, name: a.name, holders: res.holders });
        }
      }
      await processOrders(g, events);
      await db.run('DELETE FROM price_history WHERE ts < ? AND asset_id IN (SELECT id FROM assets WHERE guild_id = ?)', [now - 30 * DAY, g]);
      await db.run('DELETE FROM market_events WHERE guild_id = ? AND ends_at < ?', [g, now - 30 * DAY]);
    });
    return events;
  }

  return {
    ensureSeed, get, list, tradable, parseUnits, buy, sell, buyWithBudget, placeOrder, cancelOrder, openOrders, portfolio, traders, trades, stats, chartPoints,
    createStock, createCrypto, edit, ipo, adminSetPrice, setStatus, bankrupt, delist, startEvent, activeEvents, endEvent, seizeHoldings, wipeUser, tick, unitsLabel, valueOf,
  };
};
