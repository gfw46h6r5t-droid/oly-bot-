'use strict';
const { MessageFlags } = require('discord.js');
const { PermissionError } = require('./errors');
const { env } = require('../config/env');

const EPHEMERAL = MessageFlags.Ephemeral;

/** Répond (ou modifie la réponse si déjà envoyée/différée). */
async function send(interaction, payload) {
  if (interaction.deferred || interaction.replied) return interaction.editReply({ components: [], ...payload });
  return interaction.reply(payload);
}

const ephemeral = (payload) => ({ ...payload, flags: EPHEMERAL });

/** Administrateur Discord, rôle admin configuré, ou propriétaire du bot (BOT_OWNER_IDS). */
async function requireAdmin(interaction, ctx) {
  if (env.ownerIds.includes(interaction.user.id)) return;
  if (interaction.memberPermissions?.has('Administrator')) return;
  const cfg = await ctx.settings.get(interaction.guildId);
  const roles = interaction.member?.roles?.cache;
  if (roles && cfg.roles.adminRoleIds.some((id) => roles.has(id))) return;
  throw new PermissionError('Cette commande est réservée aux administrateurs.');
}

/** Ajoute ou retire des rôles sans jamais faire échouer l'opération principale. */
async function tryRoles(guild, userId, roleIds, action) {
  if (!guild || !roleIds?.length) return { done: 0, failed: roleIds?.length ?? 0 };
  let done = 0;
  let failed = 0;
  try {
    const member = await guild.members.fetch(userId);
    for (const id of roleIds) {
      try {
        if (action === 'add') await member.roles.add(id); else await member.roles.remove(id);
        done += 1;
      } catch { failed += 1; }
    }
  } catch { failed = roleIds.length; }
  return { done, failed };
}

module.exports = { send, ephemeral, requireAdmin, tryRoles, EPHEMERAL };
