'use strict';
const { ChannelType } = require('discord.js');
const gate = require('../access/gate');

const NEEDS = [['ViewChannel', 'voir'], ['SendMessages', 'écrire'], ['UseApplicationCommands', 'commandes']];
const BOT_NEEDS = [['ViewChannel', 'voir'], ['SendMessages', 'écrire'], ['EmbedLinks', 'liens intégrés'], ['AttachFiles', 'images'], ['ReadMessageHistory', 'historique']];
const missing = (perms, list) => list.filter(([f]) => !perms?.has(f)).map(([, l]) => l);

/**
 * Photo des permissions réelles, en lecture seule : ce que peut faire un membre ordinaire (@everyone + rôle Membre)
 * et le bot dans chaque salon textuel, et où en sont les membres dans l'accès au serveur.
 */
async function inspect(ctx, client, guild) {
  const state = await ctx.access.get(guild.id);
  const me = guild.members.me;
  const memberRole = guild.roles.cache.get(state.member_role_id) ?? null;
  const base = memberRole ?? guild.roles.everyone;
  const out = {
    gated: gate.isGated(guild), memberRole: memberRole?.name ?? null,
    memberRoleBelowBot: memberRole ? me.roles.highest.position > memberRole.position : null,
    everyone: missing(guild.roles.everyone.permissions, NEEDS), member: missing(base.permissions, NEEDS), bot: missing(me.permissions, [...BOT_NEEDS, ['ManageRoles', 'gérer les rôles'], ['ManageChannels', 'gérer les salons']]),
    verification: guild.verificationLevel, choices: [], channels: [], counts: null, restrictions: null,
  };
  const offered = new Set((await gate.available(ctx, guild)).map((r) => r.id));
  for (const id of await ctx.access.choices(guild.id)) {
    const r = guild.roles.cache.get(id);
    out.choices.push(`${r?.name ?? 'supprimé'}${offered.has(id) ? '' : ' (non proposable)'}`);
  }
  for (const c of guild.channels.cache.values()) {
    if (c.type !== ChannelType.GuildText) continue;
    out.channels.push({ id: c.id, name: c.name, member: missing(c.permissionsFor(base), NEEDS), bot: missing(c.permissionsFor(me), BOT_NEEDS) });
  }
  try {
    const people = [...(await guild.members.fetch()).values()].filter((m) => !m.user.bot);
    // Droits réels de chacun, tous rôles et exceptions de salon compris.
    const plain = people.filter((m) => !m.permissions.has('Administrator'));
    out.plain = plain.length;
    for (const c of out.channels) {
      const channel = guild.channels.cache.get(c.id);
      c.blocked = NEEDS.map(([f, l]) => [l, plain.filter((m) => !channel.permissionsFor(m)?.has(f)).length]).filter(([, n]) => n);
    }
    out.timeouts = people.filter((m) => m.isCommunicationDisabled?.()).length;
    out.counts = {
      total: people.length, withRole: memberRole ? people.filter((m) => m.roles.cache.has(memberRole.id)).length : null,
      pending: people.filter((m) => m.pending).length, accepted: (await ctx.db.get('SELECT COUNT(*) AS n FROM access_accepted WHERE guild_id = ?', [guild.id])).n,
      noCommands: people.filter((m) => !m.permissions.has('UseApplicationCommands')).length,
    };
  } catch (err) { out.counts = { error: err.message }; }
  try {
    const rules = await client.application.commands.permissions.fetch({ guild });
    out.restrictions = [...rules.entries()].map(([id, list]) => ({ id: id === client.application.id ? 'toutes les commandes' : id, rules: list.map((p) => `${p.permission ? 'autorisé' : 'refusé'} type ${p.type} ${p.id === guild.id ? '@everyone' : guild.roles.cache.get(p.id)?.name ?? guild.channels.cache.get(p.id)?.name ?? p.id}`) }));
  } catch (err) { out.restrictions = { error: err.message }; }
  try {
    const own = [...(await guild.fetchIntegrations()).values()].find((i) => i.application?.id === client.application.id);
    out.scopes = own ? (own.scopes ?? []).join('+') || 'non précisés' : 'intégration introuvable';
  } catch (err) { out.scopes = err.message; }
  out.usage = await usage(ctx, guild);
  return out;
}

/** Réglages modifiés, et preuves d'utilisation du bot sur 24 h (nombres seulement, sans identité). */
async function usage(ctx, guild) {
  const g = guild.id;
  const since = ctx.now() - 86_400_000;
  const users = async (sql) => (await ctx.db.all(sql, [g, since])).map((r) => r.id);
  const staff = (id) => id === guild.ownerId || guild.members.cache.get(id)?.permissions.has('Administrator') === true;
  const count = (ids) => `${ids.filter((id) => !staff(id)).length} membre(s), ${ids.filter(staff).length} admin(s)`;
  const row = await ctx.db.get('SELECT data FROM guild_settings WHERE guild_id = ?', [g]);
  return {
    settings: row?.data ?? '{}',
    economy: count(await users('SELECT DISTINCT user_id AS id FROM transactions WHERE guild_id = ? AND created_at >= ?')),
    casino: count(await users('SELECT DISTINCT user_id AS id FROM casino_games WHERE guild_id = ? AND created_at >= ?')),
    sanctions: (await ctx.db.all('SELECT action, auto, COUNT(*) AS n FROM mod_cases WHERE guild_id = ? AND created_at >= ? GROUP BY action, auto', [g, since])).map((r) => `${r.action}${r.auto ? ' auto' : ''}×${r.n}`).join(', ') || 'aucune',
    audit: (await ctx.db.all('SELECT action, COUNT(*) AS n FROM audit_log WHERE guild_id = ? AND created_at >= ? GROUP BY action ORDER BY n DESC LIMIT 15', [g, since])).map((r) => `${r.action}×${r.n}`).join(', ') || 'rien',
  };
}

/** Résumé pour les logs : une ligne par information. */
function toLines(r) {
  const none = (l) => (l.length ? `sans ${l.join(', ')}` : 'ok');
  return [
    `accès fermé=${r.gated} rôle=${r.memberRole} sous le bot=${r.memberRoleBelowBot} vérification=${r.verification}`,
    `droits serveur : @everyone ${none(r.everyone)} | membre ${none(r.member)} | bot ${none(r.bot)}`,
    `membres : ${JSON.stringify(r.counts)} dont ${r.plain} non-admin(s), ${r.timeouts} en timeout | rôles au choix : ${r.choices.join(', ') || 'aucun'}`,
    `restrictions des commandes : ${JSON.stringify(r.restrictions)} | autorisations du bot : ${r.scopes}`,
    `réglages modifiés : ${r.usage.settings}`,
    `utilisation sur 24 h : économie ${r.usage.economy} | casino ${r.usage.casino} | sanctions ${r.usage.sanctions} | actions ${r.usage.audit}`,
    ...r.channels.map((c) => `#${c.name} (${c.id}) : membre ${none(c.member)} | bot ${none(c.bot)}${c.blocked?.length ? ` | bloqués : ${c.blocked.map(([l, n]) => `${l} ${n}/${r.plain}`).join(', ')}` : ''}`),
  ];
}

module.exports = { inspect, toLines };
