'use strict';
const log = require('../utils/logger');
const { env } = require('../config/env');
const { refreshMenu } = require('../access/gate');
const { inspect, toLines } = require('../diagnostic/access');

/**
 * Portée explicite : installées sur le serveur (0) et utilisables dans le serveur (0). Sans cela, Discord reprend le
 * réglage qu'avait l'application à la création des commandes ; en « installation utilisateur », seul son propriétaire les voit.
 */
const registrationBody = (commands) => [...commands.values()].map((c) => ({ ...c.data.toJSON(), integration_types: [0], contexts: [0] }));

/** « 55 : serveur×51, utilisateur×4 » */
function reach(collection) {
  const n = {};
  for (const c of collection.values()) {
    const types = [...(c.integrationTypes ?? [])].map((t) => (t === 0 ? 'serveur' : 'utilisateur')).join('+') || 'non précisé';
    n[types] = (n[types] ?? 0) + 1;
  }
  return `${collection.size} · ${Object.entries(n).map(([k, v]) => `${k}×${v}`).join(', ')}`;
}

module.exports = {
  name: 'clientReady',
  once: true,
  async execute(client) {
    log.info(`Connecté en tant que ${client.user.tag} — ${client.guilds.cache.size} serveur(s), ${client.commands.size} commandes.`);
    require('../stats/tracking').resumeVoice(client.ctx, client).then((n) => { if (n) log.info(`Statistiques : ${n} membre(s) déjà en vocal suivis.`); }).catch((e) => log.warn(`Statistiques vocales : reprise impossible (${e.message})`));
    const growth = require('../growth/tracker');
    growth.loadAll(client).then((n) => log.info(`Invitations suivies sur ${n}/${client.guilds.cache.size} serveur(s).`)).catch(() => {});
    // Panneaux de rôles déjà publiés : remis à jour après une nouvelle version du bot.
    for (const guild of client.guilds.cache.values()) {
      refreshMenu(client.ctx, guild, { repost: false })
        .then((ok) => { if (ok) log.info(`Accès : panneau des rôles à jour (${guild.name}).`); })
        .catch((e) => log.warn(`Accès : panneau des rôles non mis à jour (${e.message})`));
    }
    // Permissions réelles, dans les logs : dit pourquoi un membre ne peut pas utiliser le bot.
    for (const guild of client.guilds.cache.values()) {
      inspect(client.ctx, client, guild)
        .then((r) => { for (const l of toLines(r)) log.info(`Diagnostic · ${l}`); })
        .catch((e) => log.warn(`Diagnostic impossible (${e.message})`));
    }
    if (!client.growthTimer) {
      client.growthTimer = setInterval(() => { growth.tick(client.ctx, client).catch((e) => log.warn(`Croissance : ${e.message}`)); }, 60_000);
      client.growthTimer.unref?.();
    }
    log.info(require('../render').available() ? 'Images (casino, récompenses, /rank) : activées.' : 'Images : désactivées (affichage texte).');
    if (client.limited) log.warn('Mode limité : AutoMod et anti-raid inactifs tant que « Server Members Intent » et « Message Content Intent » ne sont pas activés (portail développeur → Bot).');
    if (env.autoDeployCommands) {
      try {
        const guildId = env.devGuildId || undefined;
        const before = await client.application.commands.fetch(guildId ? { guildId } : undefined).catch(() => null);
        if (before) log.info(`Commandes avant mise à jour : ${reach(before)}.`);
        const saved = await client.application.commands.set(registrationBody(client.commands), guildId);
        const body = [...saved.values()];
        log.info(`Commandes après mise à jour : ${reach(saved)}.`);
        log.info(`${body.length} commandes slash enregistrées ${guildId ? `sur le serveur ${guildId}` : 'globalement'}.`);
      } catch (err) {
        log.error('Enregistrement des commandes impossible (le bot continue)', err);
      }
    }
    client.scheduler.start();
  },
};
module.exports.registrationBody = registrationBody;
module.exports.reach = reach;
