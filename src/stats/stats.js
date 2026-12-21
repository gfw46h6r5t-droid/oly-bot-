'use strict';

const DAY = 86_400_000;
const TZ = 'Europe/Paris';
const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
/** Jour civil (AAAA-MM-JJ) à Paris. */
const dayKey = (ms) => dayFmt.format(new Date(ms));

/** Périodes proposées par /stats. */
const PERIODS = [7, 14, 30];

const MOD_ACTIONS = ['warn', 'timeout', 'kick', 'ban'];

const CUSTOM_EMOJI = /<(a?):(\w{2,32}):(\d{15,25})>/g;
const UNICODE_EMOJI = /(?:[\u{1F1E6}-\u{1F1FF}]{2})|(?:\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?)*)/gu;

/** Émojis d'un message : clés « c:a?:nom:id » (serveur) ou l'émoji lui-même. 10 au maximum. */
function emojisOf(text) {
  const str = String(text ?? '');
  const out = [];
  for (const m of str.matchAll(CUSTOM_EMOJI)) out.push(`c:${m[1]}:${m[2]}:${m[3]}`);
  for (const m of str.replace(CUSTOM_EMOJI, ' ').matchAll(UNICODE_EMOJI)) {
    if (/^[\d#*]$/.test(m[0])) continue;
    out.push(m[0].replace(/\uFE0F/g, ''));
  }
  return out.slice(0, 10);
}

/** Début du jour civil suivant (à la milliseconde près, changements d'heure compris). */
function nextDayStart(t) {
  const day = dayKey(t);
  let lo = t;
  let hi = t + 26 * 3_600_000;
  while (hi - lo > 1) { const mid = Math.floor((lo + hi) / 2); if (dayKey(mid) === day) lo = mid; else hi = mid; }
  return hi;
}

/** Découpe une présence vocale [from, to[ par jour civil : [[jour, secondes], …]. */
function splitByDay(from, to) {
  const out = [];
  let t = from;
  while (t < to) {
    const stop = Math.min(to, nextDayStart(t));
    const sec = Math.round((stop - t) / 1000);
    if (sec > 0) out.push([dayKey(t), sec]);
    t = stop;
  }
  return out;
}

/** Statistiques du serveur : activité (tampon écrit chaque minute) et agrégats calculés depuis la base. */
module.exports = function createStats(ctx) {
  const { db } = ctx;
  let acts = new Map(); // "g|jour|membre|salon" → { m, v }
  let emos = new Map(); // "g|jour|membre|émoji" → n
  const voice = new Map(); // "g|membre" → { channel, since }
  let flushing = null;

  const add = (g, day, u, ch, m, v) => {
    const k = `${g}|${day}|${u}|${ch}`;
    const cur = acts.get(k) ?? { m: 0, v: 0 };
    cur.m += m; cur.v += v;
    acts.set(k, cur);
  };

  function recordMessage(g, u, channelId, content = '') {
    const day = dayKey(ctx.now());
    add(g, day, u, channelId ?? 'inconnu', 1, 0);
    for (const e of emojisOf(content)) {
      const k = `${g}|${day}|${u}|${e}`;
      emos.set(k, (emos.get(k) ?? 0) + 1);
    }
  }

  // ── Vocal ──
  function credit(g, u, ch, from, to) {
    if (to - from < 1000) return;
    for (const [day, sec] of splitByDay(from, to)) add(g, day, u, ch, 0, sec);
  }
  function voiceJoin(g, u, ch) {
    voiceLeave(g, u);
    voice.set(`${g}|${u}`, { channel: ch, since: ctx.now() });
  }
  function voiceLeave(g, u) {
    const k = `${g}|${u}`;
    const s = voice.get(k);
    if (!s) return 0;
    voice.delete(k);
    const now = ctx.now();
    credit(g, u, s.channel, s.since, now);
    return Math.round((now - s.since) / 1000);
  }
  /** Comptabilise les présences en cours sans les interrompre. */
  function checkpoint() {
    const now = ctx.now();
    for (const [k, s] of voice) {
      const [g, u] = k.split('|');
      credit(g, u, s.channel, s.since, now);
      s.since = now;
    }
  }
  const inVoice = (g, u) => voice.has(`${g}|${u}`);

  /** Écrit les tampons en base (chaque minute et à l'arrêt). */
  async function flush() {
    if (flushing) return flushing;
    checkpoint();
    if (!acts.size && !emos.size) return 0;
    const a = acts;
    const e = emos;
    acts = new Map();
    emos = new Map();
    flushing = (async () => {
      try {
        await db.transaction(async () => {
          for (const [k, { m, v }] of a) {
            const [g, day, u, ch] = k.split('|');
            await db.run(`INSERT INTO activity_uc(guild_id,day,user_id,channel_id,messages,voice_sec) VALUES(?,?,?,?,?,?)
              ON CONFLICT(guild_id,day,user_id,channel_id) DO UPDATE SET messages = messages + excluded.messages, voice_sec = voice_sec + excluded.voice_sec`, [g, day, u, ch, m, v]);
          }
          for (const [k, n] of e) {
            const [g, day, u, ...rest] = k.split('|');
            await db.run(`INSERT INTO activity_emoji(guild_id,day,user_id,emoji,uses) VALUES(?,?,?,?,?)
              ON CONFLICT(guild_id,day,user_id,emoji) DO UPDATE SET uses = uses + excluded.uses`, [g, day, u, rest.join('|'), n]);
          }
        });
        return a.size + e.size;
      } catch (err) {
        for (const [k, { m, v }] of a) { const [g, day, u, ch] = k.split('|'); add(g, day, u, ch, m, v); }
        for (const [k, n] of e) emos.set(k, (emos.get(k) ?? 0) + n);
        throw err;
      } finally { flushing = null; }
    })();
    return flushing;
  }

  async function recordMember(g, kind) {
    const col = kind === 'join' ? 'joins' : 'leaves';
    await db.run(`INSERT INTO activity_daily(guild_id,day,${col}) VALUES(?,?,1)
      ON CONFLICT(guild_id,day) DO UPDATE SET ${col} = ${col} + 1`, [g, dayKey(ctx.now())]);
  }

  /** Conserve 1 an de détail. */
  async function prune() {
    const cut = dayKey(ctx.now() - 365 * DAY);
    for (const t of ['activity_uc', 'activity_emoji', 'activity_daily']) await db.run(`DELETE FROM ${t} WHERE day < ?`, [cut]);
  }

  /** Supprime toute l'activité d'un membre (RGPD / réinitialisation). */
  async function forgetUser(g, u) {
    await flush().catch(() => {});
    await db.run('DELETE FROM activity_uc WHERE guild_id = ? AND user_id = ?', [g, u]);
    await db.run('DELETE FROM activity_emoji WHERE guild_id = ? AND user_id = ?', [g, u]);
  }

  // ── Lectures d'activité ──
  const from = (days) => dayKey(ctx.now() - (days - 1) * DAY);
  const ready = () => flush().catch(() => {});

  /** Messages et vocal (secondes) sur 1, 7 et 14 jours (+ période choisie), pour un membre ou tout le serveur. */
  async function windows(g, { user = null, days = 14 } = {}) {
    await ready();
    const w = [1, 7, 14, days];
    const cols = w.map((d, i) => `COALESCE(SUM(CASE WHEN day >= '${from(d)}' THEN messages END),0) AS m${i}, COALESCE(SUM(CASE WHEN day >= '${from(d)}' THEN voice_sec END),0) AS v${i}`).join(', ');
    const r = await db.get(`SELECT ${cols} FROM activity_uc WHERE guild_id = ?${user ? ' AND user_id = ?' : ''} AND day >= ?`, user ? [g, user, from(Math.max(14, days))] : [g, from(Math.max(14, days))]);
    return { messages: { 1: r.m0, 7: r.m1, 14: r.m2, period: r.m3 }, voice: { 1: r.v0, 7: r.v1, 14: r.v2, period: r.v3 } };
  }

  /** Rang d'un membre (messages et vocal) sur la période. */
  async function ranks(g, u, days = 14) {
    await ready();
    const rank = async (col) => {
      const mine = (await db.get(`SELECT COALESCE(SUM(${col}),0) AS n FROM activity_uc WHERE guild_id = ? AND user_id = ? AND day >= ?`, [g, u, from(days)])).n;
      if (!mine) return null;
      const above = await db.get(`SELECT COUNT(*) AS c FROM (SELECT user_id, SUM(${col}) AS n FROM activity_uc WHERE guild_id = ? AND day >= ? GROUP BY user_id) WHERE n > ?`, [g, from(days), mine]);
      return above.c + 1;
    };
    return { messages: await rank('messages'), voice: await rank('voice_sec') };
  }

  /** Classement des membres ou des salons par messages ou par temps vocal. */
  async function top(g, { by = 'user', kind = 'messages', days = 14, user = null, limit = 10 } = {}) {
    await ready();
    const col = kind === 'voice' ? 'voice_sec' : 'messages';
    const key = by === 'channel' ? 'channel_id' : 'user_id';
    return db.all(`SELECT ${key} AS id, SUM(${col}) AS n FROM activity_uc WHERE guild_id = ? AND day >= ?${user ? ' AND user_id = ?' : ''}
      GROUP BY ${key} HAVING n > 0 ORDER BY n DESC, ${key} LIMIT ?`, user ? [g, from(days), user, limit] : [g, from(days), limit]);
  }

  async function topEmoji(g, { days = 14, user = null, limit = 10 } = {}) {
    await ready();
    return db.all(`SELECT emoji AS id, SUM(uses) AS n FROM activity_emoji WHERE guild_id = ? AND day >= ?${user ? ' AND user_id = ?' : ''}
      GROUP BY emoji ORDER BY n DESC, emoji LIMIT ?`, user ? [g, from(days), user, limit] : [g, from(days), limit]);
  }

  /** Série journalière (jours vides inclus) : messages, heures de vocal, membres actifs, arrivées, départs. */
  async function series(g, { days = 14, user = null } = {}) {
    await ready();
    const rows = await db.all(`SELECT day, SUM(messages) AS m, SUM(voice_sec) AS v, COUNT(DISTINCT user_id) AS a FROM activity_uc
      WHERE guild_id = ? AND day >= ?${user ? ' AND user_id = ?' : ''} GROUP BY day`, user ? [g, from(days), user] : [g, from(days)]);
    const jl = user ? [] : await db.all('SELECT day, joins, leaves FROM activity_daily WHERE guild_id = ? AND day >= ?', [g, from(days)]);
    const byDay = new Map(rows.map((r) => [r.day, r]));
    const jlDay = new Map(jl.map((r) => [r.day, r]));
    const out = [];
    for (let i = days - 1; i >= 0; i -= 1) {
      const d = dayKey(ctx.now() - i * DAY);
      const r = byDay.get(d);
      out.push({ day: d, messages: r?.m ?? 0, voiceHours: (r?.v ?? 0) / 3600, active: r?.a ?? 0, joins: jlDay.get(d)?.joins ?? 0, leaves: jlDay.get(d)?.leaves ?? 0 });
    }
    return out;
  }

  /** Vue communauté : membres actifs, arrivées / départs sur la période. */
  async function community(g, days = 14) {
    await ready();
    const act = await db.get('SELECT COUNT(DISTINCT user_id) AS active, COUNT(DISTINCT CASE WHEN voice_sec > 0 THEN user_id END) AS voiceActive FROM activity_uc WHERE guild_id = ? AND day >= ?', [g, from(days)]);
    const jl = await db.get('SELECT COALESCE(SUM(joins),0) AS joins, COALESCE(SUM(leaves),0) AS leaves FROM activity_daily WHERE guild_id = ? AND day >= ?', [g, from(days)]);
    return { active: act.active, voiceActive: act.voiceActive, joins: jl.joins, leaves: jl.leaves };
  }

  const since = (days) => (days ? ctx.now() - days * DAY : 0);

  async function economy(g, days) {
    const t = since(days);
    const [users, treas, comp, tx, types] = await Promise.all([
      db.get('SELECT COUNT(*) AS n, COALESCE(SUM(wallet),0) AS wallet, COALESCE(SUM(bank),0) AS bank FROM users WHERE guild_id = ?', [g]),
      db.get('SELECT treasury FROM guild_state WHERE guild_id = ?', [g]),
      db.get(`SELECT COUNT(*) AS n, COALESCE(SUM(treasury),0) AS treasury FROM companies WHERE guild_id = ? AND status = 'active'`, [g]),
      db.get('SELECT COUNT(*) AS n, COALESCE(SUM(ABS(wallet_delta) + ABS(bank_delta)),0) AS volume FROM transactions WHERE guild_id = ? AND created_at >= ?', [g, t]),
      db.all(`SELECT type, COUNT(*) AS n FROM transactions WHERE guild_id = ? AND created_at >= ? GROUP BY type ORDER BY n DESC LIMIT 5`, [g, t]),
    ]);
    const loans = await db.get(`SELECT COUNT(*) AS n, COALESCE(SUM(balance),0) AS debt FROM loans WHERE guild_id = ? AND status IN ('active','defaulted')`, [g]);
    return {
      accounts: users.n, wallet: users.wallet, bank: users.bank, circulation: users.wallet + users.bank,
      treasury: treas?.treasury ?? 0, companies: comp.n, companyTreasury: comp.treasury,
      transactions: tx.n, txVolume: tx.volume, topTypes: types, loans: loans.n, debt: loans.debt,
    };
  }

  async function market(g, days) {
    const t = since(days);
    const caps = await db.all(`SELECT type, COUNT(*) AS n, SUM(price * total_units / POWER(10, decimals)) AS cap FROM assets
      WHERE guild_id = ? AND status IN ('listed','halted') GROUP BY type`, [g]);
    const vol = await db.all(`SELECT a.type, COUNT(*) AS n, COALESCE(SUM(t.value),0) AS volume, COALESCE(SUM(t.fee),0) AS fees FROM trades t
      JOIN assets a ON a.id = t.asset_id WHERE t.guild_id = ? AND t.created_at >= ? GROUP BY a.type`, [g, t]);
    const top = await db.all(`SELECT a.symbol, a.type, COALESCE(SUM(t.value),0) AS volume FROM trades t JOIN assets a ON a.id = t.asset_id
      WHERE t.guild_id = ? AND t.created_at >= ? GROUP BY t.asset_id ORDER BY volume DESC LIMIT 3`, [g, t]);
    const held = await db.get(`SELECT COALESCE(SUM(h.units * a.price / POWER(10, a.decimals)),0) AS value, COUNT(DISTINCT h.user_id) AS investors
      FROM holdings h JOIN assets a ON a.id = h.asset_id WHERE h.guild_id = ?`, [g]);
    const pick = (rows, type) => rows.find((r) => r.type === type) ?? {};
    const out = {};
    for (const type of ['stock', 'crypto']) {
      out[type] = { assets: pick(caps, type).n ?? 0, cap: Math.round(pick(caps, type).cap ?? 0), trades: pick(vol, type).n ?? 0, volume: pick(vol, type).volume ?? 0, fees: pick(vol, type).fees ?? 0 };
    }
    return { ...out, top, held: Math.round(held.value), investors: held.investors };
  }

  async function casino(g, days) {
    const t = since(days);
    const r = await db.get(`SELECT COUNT(*) AS games, COUNT(DISTINCT user_id) AS players, COALESCE(SUM(bet),0) AS wagered, COALESCE(SUM(payout),0) AS paid,
      COALESCE(MAX(payout - bet),0) AS bestWin FROM casino_games WHERE guild_id = ? AND created_at >= ?`, [g, t]);
    const games = await db.all(`SELECT game, COUNT(*) AS n, COALESCE(SUM(bet),0) AS wagered, COALESCE(SUM(payout),0) AS paid FROM casino_games
      WHERE guild_id = ? AND created_at >= ? GROUP BY game ORDER BY n DESC`, [g, t]);
    const jp = await db.get('SELECT pool, total_won FROM casino_jackpot WHERE guild_id = ?', [g]);
    return { ...r, playersNet: r.paid - r.wagered, houseNet: r.wagered - r.paid, byGame: games, jackpot: jp?.pool ?? 0, jackpotWon: jp?.total_won ?? 0 };
  }

  async function support(g, days) {
    const t = since(days);
    const tk = await db.all(`SELECT status, COUNT(*) AS n FROM tickets WHERE guild_id = ? GROUP BY status`, [g]);
    const opened = await db.get('SELECT COUNT(*) AS n FROM tickets WHERE guild_id = ? AND created_at >= ?', [g, t]);
    const rep = await db.get(`SELECT COUNT(*) AS n, SUM(status = 'open') AS open FROM reports WHERE guild_id = ? AND created_at >= ?`, [g, t]);
    const by = Object.fromEntries(tk.map((r) => [r.status, r.n]));
    return { ticketsOpen: by.open ?? 0, ticketsClosed: (by.closed ?? 0) + (by.deleted ?? 0), ticketsTotal: tk.reduce((a, r) => a + r.n, 0), ticketsPeriod: opened.n, reports: rep.n, reportsOpen: rep.open ?? 0 };
  }

  async function moderation(g, days) {
    const t = since(days);
    const rows = await db.all(`SELECT action, COUNT(*) AS n, SUM(auto) AS auto FROM mod_cases WHERE guild_id = ? AND created_at >= ? AND action IN (${MOD_ACTIONS.map(() => '?').join(',')}) GROUP BY action`, [g, t, ...MOD_ACTIONS]);
    const by = Object.fromEntries(MOD_ACTIONS.map((a) => [a, 0]));
    let auto = 0;
    for (const r of rows) { by[r.action] = r.n; auto += r.auto ?? 0; }
    return { ...by, total: Object.values(by).reduce((a, b) => a + b, 0), auto };
  }

  return {
    recordMessage, recordMember, voiceJoin, voiceLeave, checkpoint, inVoice, flush, prune, forgetUser,
    windows, ranks, top, topEmoji, series, community, economy, market, casino, support, moderation,
    pending: () => acts.size + emos.size, sessions: () => voice.size,
  };
};
module.exports.dayKey = dayKey;
module.exports.PERIODS = PERIODS;
module.exports.emojisOf = emojisOf;
module.exports.splitByDay = splitByDay;
