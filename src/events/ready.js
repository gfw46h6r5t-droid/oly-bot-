'use strict';
const log = require('../utils/logger');
const { env } = require('../config/env');

module.exports = {
  name: 'clientReady',
  once: true,
  async execute(client) {
    log.info(`Connecté en tant que ${client.user.tag} — ${client.guilds.cache.size} serveur(s), ${client.commands.size} commandes.`);
    require('../stats/tracking').resumeVoice(client.ctx, client).then((n) => { if (n) log.info(`Statistiques : ${n} membre(s) déjà en vocal suivis.`); }).catch((e) => log.warn(`Statistiques vocales : reprise impossible (${e.message})`));
    const growth = require('../growth/tracker');
    growth.loadAll(client).then((n) => log.info(`Invitations suivies sur ${n}/${client.guilds.cache.size} serveur(s).`)).catch(() => {});
    if (!client.growthTimer) {
      client.growthTimer = setInterval(() => { growth.tick(client.ctx, client).catch((e) => log.warn(`Croissance : ${e.message}`)); }, 60_000);
      client.growthTimer.unref?.();
    }
    log.info(require('../render').available() ? 'Images (casino, récompenses, /rank) : activées.' : 'Images : désactivées (affichage texte).');
    if (client.limited) log.warn('Mode limité : AutoMod et anti-raid inactifs tant que « Server Members Intent » et « Message Content Intent » ne sont pas activés (portail développeur → Bot).');
    if (env.autoDeployCommands) {
      try {
        const body = [...client.commands.values()].map((c) => c.data.toJSON());
        const guildId = env.devGuildId || undefined;
        await client.application.commands.set(body, guildId);
        log.info(`${body.length} commandes slash enregistrées ${guildId ? `sur le serveur ${guildId}` : 'globalement'}.`);
      } catch (err) {
        log.error('Enregistrement des commandes impossible (le bot continue)', err);
      }
    }
    client.scheduler.start();
  },
};
