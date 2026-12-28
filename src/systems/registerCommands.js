'use strict';
const log = require('../utils/logger');

/**
 * Commandes slash enregistrées serveur par serveur : Discord prévient aussitôt les membres connectés, alors qu'une
 * commande globale dépend du cache de chaque appareil. La liste globale est vidée ensuite, sinon chaque commande
 * apparaîtrait en double ; elle ne sert plus que de secours si un serveur refuse l'enregistrement.
 */
const bodyOf = (commands) => [...commands.values()].map((c) => c.data.toJSON());
/** Portée serveur explicite : sinon Discord reprend le réglage de l'application, et en « installation utilisateur » seul son propriétaire voit les commandes. */
const globalBodyOf = (commands) => bodyOf(commands).map((c) => ({ ...c, integration_types: [0], contexts: [0] }));

async function registerGuild(client, guild) {
  const saved = await guild.commands.set(bodyOf(client.commands));
  const open = [...saved.values()].filter((c) => !c.defaultMemberPermissions).length;
  log.info(`${saved.size} commandes slash enregistrées sur ${guild.name}, dont ${open} visibles de tous les membres.`);
  return saved.size;
}

async function registerAll(client) {
  let failed = 0;
  for (const guild of client.guilds.cache.values()) {
    try { await registerGuild(client, guild); } catch (err) {
      failed += 1;
      log.warn(`Commandes refusées par ${guild.name} (${err.code ?? ''} ${err.message}). Si le code est 50001, réinvite le bot avec le lien complet (applications.commands).`);
    }
  }
  const global = failed ? globalBodyOf(client.commands) : [];
  await client.application.commands.set(global);
  if (global.length) log.info(`${global.length} commandes slash enregistrées globalement (secours).`);
  return { failed };
}

module.exports = { registerAll, registerGuild, bodyOf, globalBodyOf };
