'use strict';
const { UserError } = require('../utils/errors');
const { cleanText, cleanName } = require('../utils/validate');
const random = require('../utils/random');
const seed = require('../config/seed');

const DAY = 86_400_000;
const KINDS = { apartment: '🏢 Appartement', house: '🏠 Maison', shop: '🏪 Boutique', car: '🚗 Voiture' };
const MAX_STEPS = 7; // jours d'évolution rattrapés au maximum après une longue absence
const CEIL_MULT = 5; // une valeur ne dépasse jamais 5 × son prix de base

module.exports = function createProperty(ctx) {
  const { db, accounts, settings } = ctx;
  const seeded = new Set();
  const rnd = () => ctx.random ?? random;
  const cfgOf = async (g) => (await settings.get(g)).property;

  async function insertProperty(g, d, now) {
    const id = await db.insert(`INSERT INTO properties(guild_id,kind,name,emoji,description,base_price,price,rent_pct,upkeep_pct,drift_pct,volatility_pct,floor_pct,stock,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [g, d.kind, d.name, d.emoji ?? '🏠', d.description ?? '', d.price, d.price, d.rent ?? 0, d.upkeep ?? 0, d.drift ?? 0, d.vol ?? 0, d.floor ?? 20, d.stock ?? null, now]);
    await db.run('INSERT INTO property_prices(property_id, ts, price) VALUES(?,?,?)', [id, now, d.price]);
    return id;
  }

  async function ensureSeed(g) {
    if (seeded.has(g)) return;
    await db.transaction(async () => {
      await accounts.ensureGuild(g);
      const claim = await db.run('UPDATE guild_state SET property_seeded = 1, property_updated_at = ? WHERE guild_id = ? AND property_seeded = 0', [ctx.now(), g]);
      if (claim.changes === 1) for (const p of seed.properties) await insertProperty(g, p, ctx.now());
    });
    if (!db.inTransaction) seeded.add(g);
  }

  const withCount = `SELECT p.*, (SELECT COUNT(*) FROM property_owned o WHERE o.property_id = p.id) AS owned_count FROM properties p`;
  const left = (p) => (p.stock == null ? Infinity : p.stock - p.owned_count);

  async function list(g, kind = null, { all = false } = {}) {
    await ensureSeed(g);
    const rows = await db.all(`${withCount} WHERE p.guild_id = ? ${kind ? 'AND p.kind = ?' : ''} ${all ? '' : 'AND p.active = 1'} ORDER BY p.kind, p.price`, kind ? [g, kind] : [g]);
    return rows.map((p) => ({ ...p, available: left(p) }));
  }

  async function get(g, ref, { activeOnly = false } = {}) {
    await ensureSeed(g);
    const n = Number(ref);
    const row = Number.isInteger(n) && n > 0
      ? await db.get(`${withCount} WHERE p.guild_id = ? AND p.id = ?`, [g, n])
      : await db.get(`${withCount} WHERE p.guild_id = ? AND p.name = ?`, [g, String(ref).trim()]);
    if (!row || (activeOnly && !row.active)) throw new UserError('Bien introuvable. Consulte `/property catalog`.');
    return { ...row, available: left(row) };
  }

  // ── Loyers ──────────────────────────────────────────────────────────────
  function netRentPerDay(p, cfg) {
    return Math.max(0, (p.price * (p.rent_pct - p.upkeep_pct) * cfg.rentMultiplierPct) / 10000);
  }
  function pendingRent(o, p, cfg, now = ctx.now()) {
    const elapsed = Math.min(Math.max(0, now - o.last_collect_at), cfg.rentMaxDays * DAY);
    return Math.floor((netRentPerDay(p, cfg) * elapsed) / DAY);
  }

  // ── Achat / revente ─────────────────────────────────────────────────────
  async function buy(g, u, ref) {
    const cfg = await cfgOf(g);
    return db.transaction(async () => {
      const p = await get(g, ref, { activeOnly: true });
      await accounts.ensureAccount(g, u);
      if (cfg.blockWhileIndebted && (await accounts.debtOf(g, u))) throw new UserError('Tu ne peux rien acheter tant que tu as un prêt en cours.');
      if (p.available <= 0) throw new UserError(`${p.name} n'est plus disponible.`);
      const isCar = p.kind === 'car';
      const have = (await db.get(`SELECT COUNT(*) AS c FROM property_owned o JOIN properties q ON q.id = o.property_id WHERE o.guild_id = ? AND o.user_id = ? AND (q.kind = 'car') = ?`, [g, u, isCar ? 1 : 0])).c;
      const max = isCar ? cfg.maxCars : cfg.maxProperties;
      if (have >= max) throw new UserError(isCar ? `Tu possèdes déjà ${max} voiture(s) (maximum).` : `Tu possèdes déjà ${max} bien(s) immobilier(s) (maximum).`);
      const price = p.price;
      const tax = Math.ceil((price * cfg.buyTaxPct) / 100);
      await accounts.adjust(g, u, { wallet: -(price + tax) }, { type: 'property_buy', note: p.name });
      if (tax > 0) await accounts.addTreasury(g, tax);
      const now = ctx.now();
      const id = await db.insert('INSERT INTO property_owned(guild_id,user_id,property_id,bought_price,bought_at,last_collect_at) VALUES(?,?,?,?,?,?)', [g, u, p.id, price, now, now]);
      return { ownedId: id, property: p, price, tax, total: price + tax };
    });
  }

  async function ownedRow(g, u, id) {
    const o = await db.get(`SELECT o.*, p.name, p.emoji, p.kind, p.price AS value, p.rent_pct, p.upkeep_pct FROM property_owned o JOIN properties p ON p.id = o.property_id
                            WHERE o.id = ? AND o.guild_id = ? AND o.user_id = ?`, [id, g, u]);
    if (!o) throw new UserError('Tu ne possèdes pas ce bien (voir `/property mine`).');
    return o;
  }

  const sellNet = (value, kind, cfg) => {
    const fee = Math.ceil((value * (kind === 'car' ? cfg.carSellFeePct : cfg.sellFeePct)) / 100);
    return { fee, net: value - fee };
  };

  async function sell(g, u, ownedId) {
    const cfg = await cfgOf(g);
    return db.transaction(async () => {
      const o = await ownedRow(g, u, ownedId);
      const rent = pendingRent(o, { price: o.value, rent_pct: o.rent_pct, upkeep_pct: o.upkeep_pct }, cfg);
      const { fee, net } = sellNet(o.value, o.kind, cfg);
      await db.run('DELETE FROM property_owned WHERE id = ?', [o.id]);
      if (net + rent > 0) await accounts.adjust(g, u, { wallet: net + rent }, { type: 'property_sell', note: o.name });
      if (fee > 0) await accounts.addTreasury(g, fee);
      return { name: o.name, emoji: o.emoji, value: o.value, fee, net, rent, pnl: net - o.bought_price };
    });
  }

  /** Estimation (sans écriture) pour la confirmation de revente. */
  async function quoteSale(g, u, ownedId) {
    const cfg = await cfgOf(g);
    const o = await ownedRow(g, u, ownedId);
    return { ...sellNet(o.value, o.kind, cfg), name: o.name, value: o.value };
  }

  async function mine(g, u) {
    await ensureSeed(g);
    await accounts.ensureAccount(g, u);
    const cfg = await cfgOf(g);
    const rows = await db.all(`SELECT o.id AS owned_id, o.bought_price, o.bought_at, o.last_collect_at, p.* FROM property_owned o JOIN properties p ON p.id = o.property_id
                               WHERE o.guild_id = ? AND o.user_id = ? ORDER BY p.kind, o.id`, [g, u]);
    const items = rows.map((r) => {
      const rent = pendingRent(r, r, cfg);
      return { ownedId: r.owned_id, property: r, value: r.price, bought: r.bought_price, pnl: r.price - r.bought_price, rent, perDay: Math.floor(netRentPerDay(r, cfg)) };
    });
    return { items, value: items.reduce((s, i) => s + i.value, 0), cost: items.reduce((s, i) => s + i.bought, 0), rent: items.reduce((s, i) => s + i.rent, 0), perDay: items.reduce((s, i) => s + i.perDay, 0) };
  }

  async function collect(g, u) {
    const cfg = await cfgOf(g);
    return db.transaction(async () => {
      const rows = await db.all(`SELECT o.*, p.price, p.rent_pct, p.upkeep_pct FROM property_owned o JOIN properties p ON p.id = o.property_id WHERE o.guild_id = ? AND o.user_id = ?`, [g, u]);
      if (!rows.length) throw new UserError('Tu ne possèdes aucun bien. Consulte `/property catalog`.');
      const total = rows.reduce((s, r) => s + pendingRent(r, r, cfg), 0);
      const now = ctx.now();
      if (total < 1) throw new UserError('Aucun loyer à collecter pour l\'instant (les voitures n\'en rapportent pas).');
      await db.run('UPDATE property_owned SET last_collect_at = ? WHERE guild_id = ? AND user_id = ?', [now, g, u]);
      await accounts.adjust(g, u, { wallet: total }, { type: 'property_rent', note: `${rows.length} bien(s)` });
      return { total, count: rows.length };
    });
  }

  // ── Évolution des valeurs (une fois par jour) ───────────────────────────
  async function tick(g) {
    await ensureSeed(g);
    const st = await db.get('SELECT property_updated_at AS t FROM guild_state WHERE guild_id = ?', [g]);
    if (!st || ctx.now() - st.t < DAY) return [];
    const steps = Math.min(MAX_STEPS, Math.floor((ctx.now() - st.t) / DAY));
    return db.transaction(async () => {
      const events = [];
      for (const p of await db.all('SELECT * FROM properties WHERE guild_id = ?', [g])) {
        let price = p.price;
        for (let i = 0; i < steps; i += 1) {
          const r = (p.drift_pct + p.volatility_pct * rnd().gaussian()) / 100;
          price = Math.round(price * Math.exp(r));
        }
        price = Math.min(Math.round(p.base_price * CEIL_MULT), Math.max(Math.round((p.base_price * p.floor_pct) / 100), price, 1));
        if (price !== p.price) {
          await db.run('UPDATE properties SET price = ? WHERE id = ?', [price, p.id]);
          const ts = ctx.now();
          await db.run('INSERT INTO property_prices(property_id, ts, price) VALUES(?,?,?) ON CONFLICT(property_id, ts) DO UPDATE SET price = excluded.price', [p.id, ts, price]);
        }
      }
      await db.run('UPDATE guild_state SET property_updated_at = ? WHERE guild_id = ?', [st.t + steps * DAY, g]);
      return events;
    });
  }

  async function chartPoints(g, ref, periodMs) {
    const p = await get(g, ref);
    const rows = await db.all('SELECT price FROM property_prices WHERE property_id = ? AND ts >= ? ORDER BY ts', [p.id, ctx.now() - periodMs]);
    const points = rows.map((r) => r.price);
    if (points.at(-1) !== p.price) points.push(p.price);
    return { property: p, points };
  }

  // ── Patrimoine ──────────────────────────────────────────────────────────
  async function netWorth(g, u) {
    const acc = await accounts.ensureAccount(g, u);
    const props = await db.get(`SELECT COALESCE(SUM(CASE WHEN p.kind != 'car' THEN p.price END),0) AS realEstate, COALESCE(SUM(CASE WHEN p.kind = 'car' THEN p.price END),0) AS cars, COUNT(*) AS count
                                FROM property_owned o JOIN properties p ON p.id = o.property_id WHERE o.guild_id = ? AND o.user_id = ?`, [g, u]);
    const pf = await ctx.market.portfolio(g, u);
    const stocks = pf.positions.filter((x) => x.asset.type === 'stock').reduce((s, x) => s + x.value, 0);
    const crypto = pf.positions.filter((x) => x.asset.type === 'crypto').reduce((s, x) => s + x.value, 0);
    const reserved = pf.reserved;
    const items = (await db.get(`SELECT COALESCE(SUM(i.quantity * s.price),0) AS v FROM inventory i JOIN shop_items s ON s.id = i.item_id WHERE i.guild_id = ? AND i.user_id = ?`, [g, u])).v;
    const company = (await db.get(`SELECT COALESCE(SUM(treasury),0) AS v FROM companies WHERE guild_id = ? AND owner_id = ? AND status = 'active'`, [g, u])).v;
    const debt = await accounts.debtOf(g, u);
    const assets = acc.wallet + acc.bank + stocks + crypto + reserved + props.realEstate + props.cars + items + company;
    return { wallet: acc.wallet, bank: acc.bank, stocks, crypto, orders: reserved, realEstate: props.realEstate, cars: props.cars, propertyCount: props.count, items, companies: company, debt, total: assets - debt };
  }

  /** Classement par patrimoine total (calculé pour tous les membres en quelques requêtes agrégées). */
  async function networthTop(g, { page = 0, size = 10 } = {}) {
    await accounts.ensureGuild(g);
    await ctx.market.ensureSeed(g);
    const m = new Map();
    const add = (id, v) => m.set(id, (m.get(id) ?? 0) + v);
    for (const r of await db.all('SELECT user_id, wallet + bank AS v FROM users WHERE guild_id = ?', [g])) add(r.user_id, r.v);
    for (const r of await db.all(`SELECT h.user_id, SUM(CAST(h.units * a.price / (CASE a.decimals WHEN 0 THEN 1.0 ELSE 1000000.0 END) AS INTEGER)) AS v FROM holdings h JOIN assets a ON a.id = h.asset_id WHERE h.guild_id = ? GROUP BY h.user_id`, [g])) add(r.user_id, r.v);
    for (const r of await db.all(`SELECT user_id, SUM(reserved) AS v FROM orders WHERE guild_id = ? AND status = 'open' AND side = 'buy' GROUP BY user_id`, [g])) add(r.user_id, r.v);
    for (const r of await db.all('SELECT o.user_id, SUM(p.price) AS v FROM property_owned o JOIN properties p ON p.id = o.property_id WHERE o.guild_id = ? GROUP BY o.user_id', [g])) add(r.user_id, r.v);
    for (const r of await db.all('SELECT i.user_id, SUM(i.quantity * s.price) AS v FROM inventory i JOIN shop_items s ON s.id = i.item_id WHERE i.guild_id = ? GROUP BY i.user_id', [g])) add(r.user_id, r.v);
    for (const r of await db.all(`SELECT owner_id AS user_id, SUM(treasury) AS v FROM companies WHERE guild_id = ? AND status = 'active' GROUP BY owner_id`, [g])) add(r.user_id, r.v);
    for (const r of await db.all(`SELECT user_id, SUM(balance) AS v FROM loans WHERE guild_id = ? AND status IN ('active','defaulted') GROUP BY user_id`, [g])) add(r.user_id, -r.v);
    const all = [...m.entries()].map(([user_id, total]) => ({ user_id, total })).sort((a, b) => b.total - a.total);
    return { rows: all.slice(page * size, (page + 1) * size), total: all.length, pages: Math.max(1, Math.ceil(all.length / size)) };
  }

  /** Saisie pour dette : revend les biens les plus chers (au pourcentage de la valeur) jusqu'à couvrir `needed`. */
  async function seize(g, u, needed, pct) {
    return db.transaction(async () => {
      const rows = await db.all('SELECT o.id, p.name, p.price FROM property_owned o JOIN properties p ON p.id = o.property_id WHERE o.guild_id = ? AND o.user_id = ? ORDER BY p.price DESC', [g, u]);
      let got = 0;
      const items = [];
      for (const r of rows) {
        if (got >= needed) break;
        const value = Math.floor((r.price * pct) / 100);
        await db.run('DELETE FROM property_owned WHERE id = ?', [r.id]);
        got += value;
        items.push({ name: r.name, value });
      }
      return { value: got, items };
    });
  }

  async function wipeUser(g, u) {
    const r = await db.run('DELETE FROM property_owned WHERE guild_id = ? AND user_id = ?', [g, u]);
    return r.changes;
  }

  // ── Administration ──────────────────────────────────────────────────────
  const num = (v, label, { min, max }) => {
    if (!Number.isFinite(v) || v < min || v > max) throw new UserError(`${label} invalide (entre ${min} et ${max}).`);
    return v;
  };

  async function create(g, actor, d) {
    await ensureSeed(g);
    if (!KINDS[d.kind]) throw new UserError('Type de bien invalide.');
    const name = cleanName(d.name, { min: 2, max: 40 });
    if (await db.get('SELECT 1 FROM properties WHERE guild_id = ? AND name = ?', [g, name])) throw new UserError('Un bien porte déjà ce nom.');
    const price = Math.round(num(d.price, 'Le prix', { min: 1, max: 1e12 }));
    const id = await insertProperty(g, {
      kind: d.kind, name, emoji: cleanText(d.emoji ?? '', { max: 8 }) || (d.kind === 'car' ? '🚗' : '🏠'), description: cleanText(d.description ?? '', { max: 200 }), price,
      rent: d.kind === 'car' ? 0 : num(d.rent ?? 0.4, 'Le loyer', { min: 0, max: 20 }), upkeep: d.kind === 'car' ? 0 : num(d.upkeep ?? 0.1, 'L\'entretien', { min: 0, max: 20 }),
      drift: num(d.drift ?? 0, 'La tendance', { min: -5, max: 5 }), vol: num(d.vol ?? 1, 'La volatilité', { min: 0, max: 20 }), floor: num(d.floor ?? 20, 'Le plancher', { min: 1, max: 100 }),
      stock: d.stock == null ? null : Math.round(num(d.stock, 'Le stock', { min: 0, max: 1e6 })),
    }, ctx.now());
    await ctx.audit.log(g, actor, 'property.create', { id, name, price });
    return get(g, id);
  }

  async function edit(g, actor, ref, d) {
    const p = await get(g, ref);
    const sets = []; const vals = [];
    const set = (col, v) => { sets.push(`${col} = ?`); vals.push(v); };
    if (d.price != null) { const price = Math.round(num(d.price, 'Le prix', { min: 1, max: 1e12 })); set('price', price); if (price > p.base_price * CEIL_MULT) set('base_price', Math.ceil(price / CEIL_MULT)); }
    if (d.name != null) set('name', cleanName(d.name, { min: 2, max: 40 }));
    if (d.description != null) set('description', cleanText(d.description, { max: 200 }));
    if (d.rent != null) set('rent_pct', num(d.rent, 'Le loyer', { min: 0, max: 20 }));
    if (d.upkeep != null) set('upkeep_pct', num(d.upkeep, 'L\'entretien', { min: 0, max: 20 }));
    if (d.drift != null) set('drift_pct', num(d.drift, 'La tendance', { min: -5, max: 5 }));
    if (d.vol != null) set('volatility_pct', num(d.vol, 'La volatilité', { min: 0, max: 20 }));
    if (d.stock != null) set('stock', Math.round(num(d.stock, 'Le stock', { min: 0, max: 1e6 })));
    if (d.active != null) set('active', d.active ? 1 : 0);
    if (!sets.length) throw new UserError('Rien à modifier.');
    await db.transaction(async () => {
      await db.run(`UPDATE properties SET ${sets.join(', ')} WHERE id = ?`, [...vals, p.id]);
      if (d.price != null) await db.run('INSERT INTO property_prices(property_id, ts, price) VALUES(?,?,?) ON CONFLICT(property_id, ts) DO UPDATE SET price = excluded.price', [p.id, ctx.now(), Math.round(d.price)]);
      await ctx.audit.log(g, actor, 'property.edit', { id: p.id, ...d });
    });
    return get(g, p.id);
  }

  async function stats(g) {
    await ensureSeed(g);
    const t = await db.get(`SELECT COUNT(*) AS owned, COUNT(DISTINCT user_id) AS owners, COALESCE(SUM(p.price),0) AS value FROM property_owned o JOIN properties p ON p.id = o.property_id WHERE o.guild_id = ?`, [g]);
    return t;
  }

  return { KINDS, ensureSeed, list, get, buy, sell, quoteSale, mine, collect, tick, chartPoints, netWorth, networthTop, seize, wipeUser, create, edit, stats, pendingRent, netRentPerDay };
};
