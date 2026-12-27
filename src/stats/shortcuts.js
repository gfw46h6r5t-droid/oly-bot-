'use strict';
const { dispatch } = require('../systems/dispatch');
const { virtualInteraction } = require('../chat/virtualInteraction');

/**
 * Raccourcis par message, comme sur Statbot : « s?t » (classements du serveur), « s?u » (mes stats),
 * « s?u @membre ». Période facultative : « s?t 7 ». Le message doit être exactement la commande.
 */
const SHORTCUT = /^s\s?\?\s?(t|top|u|user)(?:\s+<@!?(\d+)>)?(?:\s+(7|14|30)\s?[jd]?)?$/i;

function parse(content) {
  const m = SHORTCUT.exec(String(content ?? '').trim());
  if (!m) return null;
  const top = m[1].toLowerCase().startsWith('t');
  if (top && m[2]) return null;
  return { sub: top ? 'top' : 'user', target: m[2] ?? null, period: m[3] ? Number(m[3]) : null };
}

/** Répond au raccourci avec la commande /stats correspondante. Retourne true si le message en était un. */
async function handle(message, client) {
  if (!message.guild || message.author?.bot || message.webhookId) return false;
  const call = parse(message.content);
  const cmd = call && client.commands?.get('stats');
  if (!cmd) return false;
  if (!(await client.ctx.settings.isModuleEnabled(message.guild.id, cmd.module))) return false; // module coupé : message ordinaire
  const values = {};
  if (call.period) values.period = call.period;
  const user = call.target && (message.mentions?.users?.get?.(call.target) ?? await message.client?.users?.fetch?.(call.target).catch(() => null));
  if (call.target && !user) return false;
  if (user) values.user = { user, member: message.mentions?.members?.get?.(call.target) ?? null };
  await dispatch(cmd, virtualInteraction(message, { commandName: 'stats', subcommand: call.sub, values }), client.ctx);
  return true;
}

module.exports = { parse, handle };
