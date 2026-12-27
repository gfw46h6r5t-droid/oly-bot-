'use strict';
const { UserError } = require('../utils/errors');

const MAX_CHOICES = 25; // limite d'un menu Discord
const FIELDS = ['member_role_id', 'rules_channel_id', 'rules_message_id', 'roles_channel_id', 'roles_message_id'];

/** Accès des nouveaux membres (base de données uniquement ; la partie Discord est dans gate.js). */
module.exports = function createAccess(ctx) {
  const { db } = ctx;

  async function get(g) {
    return (await db.get('SELECT * FROM access_gate WHERE guild_id = ?', [g])) ?? { guild_id: g, ...Object.fromEntries(FIELDS.map((f) => [f, null])) };
  }

  async function save(g, patch) {
    const next = { ...(await get(g)), ...patch };
    await db.run(`INSERT INTO access_gate(guild_id, ${FIELDS.join(', ')}) VALUES(?, ${FIELDS.map(() => '?').join(', ')})
      ON CONFLICT(guild_id) DO UPDATE SET ${FIELDS.map((f) => `${f} = excluded.${f}`).join(', ')}`, [g, ...FIELDS.map((f) => next[f])]);
    return next;
  }

  async function choices(g) {
    return (await db.all('SELECT role_id FROM access_choices WHERE guild_id = ? ORDER BY position, role_id', [g])).map((r) => r.role_id);
  }

  async function addChoice(g, roleId) {
    const list = await choices(g);
    if (list.includes(roleId)) return false;
    if (list.length >= MAX_CHOICES) throw new UserError(`${MAX_CHOICES} rôles au choix maximum (limite de Discord).`);
    await db.run(`INSERT INTO access_choices(guild_id, role_id, position)
      VALUES(?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM access_choices WHERE guild_id = ?))`, [g, roleId, g]);
    return true;
  }

  async function removeChoice(g, roleId) {
    if (!(await choices(g)).includes(roleId)) return false;
    await db.run('DELETE FROM access_choices WHERE guild_id = ? AND role_id = ?', [g, roleId]);
    return true;
  }

  async function accept(g, userId) {
    await db.run(`INSERT INTO access_accepted(guild_id, user_id, accepted_at) VALUES(?, ?, ?)
      ON CONFLICT(guild_id, user_id) DO UPDATE SET accepted_at = excluded.accepted_at`, [g, userId, ctx.now()]);
  }

  /** Une acceptation d'avant la dernière arrivée ne compte plus : qui part et revient accepte à nouveau. */
  async function hasAccepted(g, userId, joinedAt = 0) {
    const r = await db.get('SELECT accepted_at FROM access_accepted WHERE guild_id = ? AND user_id = ?', [g, userId]);
    return !!r && r.accepted_at >= (joinedAt ?? 0);
  }

  return { get, save, choices, addChoice, removeChoice, accept, hasAccepted };
};
