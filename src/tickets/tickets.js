'use strict';
const { UserError } = require('../utils/errors');

const REPORT_COOLDOWN_MS = 60_000;
const EMOJI = /^(<a?:\w{2,32}:\d{15,25}>|[^\x00-\x7F]{1,16})$/u;
const checkEmoji = (e) => {
  if (!e) return null;
  const v = String(e).trim();
  if (!EMOJI.test(v)) throw new UserError('Emoji invalide : utilise un emoji standard (🎫) ou un emoji du serveur.');
  return v;
};
const clean = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** Tickets et signalements (base de données) : aucune dépendance à Discord. */
module.exports = function createTickets(ctx) {
  const { db, settings } = ctx;

  // ---------- catégories ----------
  async function addCategory(g, { name, emoji = null, description = '', roleId = null, welcome = null }) {
    const n = clean(name, 40);
    if (n.length < 2) throw new UserError('Le nom de la catégorie doit faire au moins 2 caractères.');
    if (await db.get('SELECT 1 FROM ticket_categories WHERE guild_id = ? AND lower(name) = lower(?)', [g, n])) throw new UserError(`La catégorie **${n}** existe déjà.`);
    const count = (await db.get('SELECT COUNT(*) AS c FROM ticket_categories WHERE guild_id = ?', [g])).c;
    if (count >= 20) throw new UserError('Maximum 20 catégories de tickets.');
    await ctx.accounts.ensureGuild(g);
    const id = await db.insert('INSERT INTO ticket_categories(guild_id,name,emoji,description,role_id,welcome_message,created_at) VALUES(?,?,?,?,?,?,?)',
      [g, n, checkEmoji(emoji), clean(description, 100), roleId, welcome ? String(welcome).slice(0, 1000) : null, ctx.now()]);
    return getCategory(g, id);
  }

  async function getCategory(g, idOrName) {
    const row = /^\d+$/.test(String(idOrName))
      ? await db.get('SELECT * FROM ticket_categories WHERE guild_id = ? AND id = ?', [g, Number(idOrName)])
      : await db.get('SELECT * FROM ticket_categories WHERE guild_id = ? AND lower(name) = lower(?)', [g, clean(idOrName, 40)]);
    if (!row) throw new UserError('Catégorie de tickets introuvable. Voir `/ticket category-list`.');
    return row;
  }

  const listCategories = (g) => db.all('SELECT * FROM ticket_categories WHERE guild_id = ? ORDER BY id', [g]);

  async function editCategory(g, idOrName, patch) {
    const c = await getCategory(g, idOrName);
    const next = {
      name: patch.name != null ? clean(patch.name, 40) : c.name,
      emoji: patch.emoji !== undefined ? checkEmoji(patch.emoji) : c.emoji,
      description: patch.description != null ? clean(patch.description, 100) : c.description,
      role_id: patch.roleId !== undefined ? patch.roleId : c.role_id,
      welcome_message: patch.welcome !== undefined ? (patch.welcome ? String(patch.welcome).slice(0, 1000) : null) : c.welcome_message,
    };
    if (next.name.length < 2) throw new UserError('Le nom de la catégorie doit faire au moins 2 caractères.');
    if (next.name.toLowerCase() !== c.name.toLowerCase() && await db.get('SELECT 1 FROM ticket_categories WHERE guild_id = ? AND lower(name) = lower(?)', [g, next.name])) {
      throw new UserError(`La catégorie **${next.name}** existe déjà.`);
    }
    await db.run('UPDATE ticket_categories SET name=?, emoji=?, description=?, role_id=?, welcome_message=? WHERE id = ?',
      [next.name, next.emoji, next.description, next.role_id, next.welcome_message, c.id]);
    return getCategory(g, c.id);
  }

  async function removeCategory(g, idOrName) {
    const c = await getCategory(g, idOrName);
    await db.run('DELETE FROM ticket_categories WHERE id = ?', [c.id]);
    return c;
  }

  // ---------- tickets ----------
  /** Réserve un numéro de ticket (vérifie la limite par membre). Le salon est rattaché ensuite par `attachChannel`. */
  async function reserve(g, { userId, categoryId = null, subject = '', details = '' }) {
    const cfg = (await settings.get(g)).tickets;
    return db.transaction(async () => {
      const active = (await db.get(`SELECT COUNT(*) AS c FROM tickets WHERE guild_id = ? AND user_id = ? AND status = 'open'`, [g, userId])).c;
      if (active >= cfg.maxOpenPerUser) throw new UserError(`Tu as déjà ${active} ticket(s) ouvert(s) (maximum ${cfg.maxOpenPerUser}). Ferme-en un avant d'en ouvrir un nouveau.`);
      const number = ((await db.get('SELECT COALESCE(MAX(number),0) AS n FROM tickets WHERE guild_id = ?', [g])).n) + 1;
      const id = await db.insert('INSERT INTO tickets(guild_id,number,user_id,category_id,subject,details,status,created_at) VALUES(?,?,?,?,?,?,?,?)',
        [g, number, userId, categoryId, clean(subject, 100) || 'Sans sujet', String(details ?? '').trim().slice(0, 1000), 'open', ctx.now()]);
      return get(g, id);
    });
  }

  const attachChannel = (g, id, channelId) => db.run('UPDATE tickets SET channel_id = ? WHERE guild_id = ? AND id = ?', [channelId, g, id]);
  const discard = (g, id) => db.run(`UPDATE tickets SET status = 'deleted', closed_at = ? WHERE guild_id = ? AND id = ?`, [ctx.now(), g, id]);

  async function get(g, id) {
    const t = await db.get('SELECT * FROM tickets WHERE guild_id = ? AND id = ?', [g, id]);
    if (!t) throw new UserError('Ticket introuvable.');
    return t;
  }
  const byChannel = (g, channelId) => db.get(`SELECT * FROM tickets WHERE guild_id = ? AND channel_id = ? AND status != 'deleted'`, [g, channelId]);
  const byNumber = (g, number) => db.get(`SELECT * FROM tickets WHERE guild_id = ? AND number = ?`, [g, number]);

  /** Ticket du salon courant, sinon erreur claire. */
  async function requireByChannel(g, channelId) {
    const t = await byChannel(g, channelId);
    if (!t) throw new UserError('Cette commande s\'utilise dans un salon de ticket.');
    return t;
  }

  async function close(g, id, closedBy, reason = '') {
    const t = await get(g, id);
    if (t.status !== 'open') throw new UserError('Ce ticket est déjà fermé.');
    await db.run(`UPDATE tickets SET status='closed', closed_at=?, closed_by=?, close_reason=? WHERE id = ?`, [ctx.now(), closedBy, clean(reason, 300) || null, id]);
    return get(g, id);
  }

  async function reopen(g, id) {
    const t = await get(g, id);
    if (t.status !== 'closed') throw new UserError('Seul un ticket fermé peut être rouvert.');
    const cfg = (await settings.get(g)).tickets;
    const active = (await db.get(`SELECT COUNT(*) AS c FROM tickets WHERE guild_id = ? AND user_id = ? AND status = 'open'`, [g, t.user_id])).c;
    if (active >= cfg.maxOpenPerUser) throw new UserError('Ce membre a déjà trop de tickets ouverts pour en rouvrir un.');
    await db.run(`UPDATE tickets SET status='open', closed_at=NULL, closed_by=NULL, close_reason=NULL WHERE id = ?`, [id]);
    return get(g, id);
  }

  async function markDeleted(g, id) {
    await db.run(`UPDATE tickets SET status='deleted', closed_at = COALESCE(closed_at, ?) WHERE guild_id = ? AND id = ?`, [ctx.now(), g, id]);
  }

  async function claim(g, id, userId, { force = false } = {}) {
    const t = await get(g, id);
    if (t.status !== 'open') throw new UserError('Ce ticket n\'est pas ouvert.');
    if (t.claimed_by && t.claimed_by !== userId && !force) throw new UserError(`Ce ticket est déjà pris en charge par <@${t.claimed_by}>.`);
    await db.run('UPDATE tickets SET claimed_by = ? WHERE id = ?', [userId, id]);
    return get(g, id);
  }

  async function unclaim(g, id) {
    await db.run('UPDATE tickets SET claimed_by = NULL WHERE guild_id = ? AND id = ?', [g, id]);
    return get(g, id);
  }

  function list(g, { userId = null, status = null, limit = 25 } = {}) {
    const where = ['guild_id = ?'];
    const args = [g];
    if (userId) { where.push('user_id = ?'); args.push(userId); }
    if (status) { where.push('status = ?'); args.push(status); } else where.push(`status != 'deleted'`);
    return db.all(`SELECT * FROM tickets WHERE ${where.join(' AND ')} ORDER BY number DESC LIMIT ?`, [...args, limit]);
  }

  async function stats(g) {
    const rows = await db.all('SELECT status, COUNT(*) AS c FROM tickets WHERE guild_id = ? GROUP BY status', [g]);
    const by = Object.fromEntries(rows.map((r) => [r.status, r.c]));
    return { open: by.open ?? 0, closed: by.closed ?? 0, deleted: by.deleted ?? 0, total: Object.values(by).reduce((a, b) => a + b, 0) };
  }

  // ---------- signalements ----------
  async function createReport(g, { reporterId, targetId, reason, messageLink = null }) {
    if (reporterId === targetId) throw new UserError('Tu ne peux pas te signaler toi-même.');
    const why = clean(reason, 500);
    if (why.length < 5) throw new UserError('Explique le problème en quelques mots (5 caractères minimum).');
    const last = await db.get('SELECT created_at FROM reports WHERE guild_id = ? AND reporter_id = ? ORDER BY created_at DESC LIMIT 1', [g, reporterId]);
    if (last && ctx.now() - last.created_at < REPORT_COOLDOWN_MS) {
      throw new UserError(`Patiente ${Math.ceil((REPORT_COOLDOWN_MS - (ctx.now() - last.created_at)) / 1000)} s avant un nouveau signalement.`);
    }
    await ctx.accounts.ensureGuild(g);
    const id = await db.insert('INSERT INTO reports(guild_id,reporter_id,target_user_id,message_link,reason,status,created_at) VALUES(?,?,?,?,?,?,?)',
      [g, reporterId, targetId, messageLink, why, 'open', ctx.now()]);
    return getReport(g, id);
  }

  async function getReport(g, id) {
    const r = await db.get('SELECT * FROM reports WHERE guild_id = ? AND id = ?', [g, id]);
    if (!r) throw new UserError('Signalement introuvable.');
    return r;
  }

  const discardReport = (g, id) => db.run('DELETE FROM reports WHERE guild_id = ? AND id = ?', [g, id]);
  const attachReportMessage = (g, id, channelId, messageId) => db.run('UPDATE reports SET channel_id = ?, message_id = ? WHERE guild_id = ? AND id = ?', [channelId, messageId, g, id]);

  async function handleReport(g, id, userId, status) {
    if (!['resolved', 'dismissed'].includes(status)) throw new UserError('Statut invalide.');
    const r = await getReport(g, id);
    if (r.status !== 'open') throw new UserError(`Ce signalement est déjà traité (${r.status === 'resolved' ? 'résolu' : 'classé'}) par <@${r.handled_by}>.`);
    await db.run('UPDATE reports SET status = ?, handled_by = ?, handled_at = ? WHERE id = ?', [status, userId, ctx.now(), id]);
    return getReport(g, id);
  }

  const openReports = (g, limit = 20) => db.all(`SELECT * FROM reports WHERE guild_id = ? AND status = 'open' ORDER BY id DESC LIMIT ?`, [g, limit]);

  return {
    addCategory, getCategory, listCategories, editCategory, removeCategory,
    reserve, attachChannel, discard, get, byChannel, byNumber, requireByChannel, close, reopen, markDeleted, claim, unclaim, list, stats,
    createReport, getReport, discardReport, attachReportMessage, handleReport, openReports,
  };
};
