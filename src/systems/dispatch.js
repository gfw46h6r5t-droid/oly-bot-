'use strict';
const crypto = require('node:crypto');
const log = require('../utils/logger');
const embeds = require('../utils/embeds');
const { UserError } = require('../utils/errors');
const { ephemeral } = require('../utils/discord');
const { KeyedLock } = require('../utils/mutex');
const { RateLimiter } = require('../utils/rateLimit');

const locks = new KeyedLock();
const limiter = new RateLimiter({ max: 6, windowMs: 10_000 }); // anti-spam : 6 commandes / 10 s
setInterval(() => limiter.sweep(), 60_000).unref?.();

async function handleError(interaction, err, cmdName) {
  let payload;
  if (err instanceof UserError) {
    log.info(`Refus /${cmdName} : ${String(err.message).replace(/\s+/g, ' ').slice(0, 160)}`); // sans identité : sert à comprendre « ça ne marche pas »
    payload = ephemeral({ embeds: [embeds.error(err.message)], components: [] });
  } else {
    const ref = crypto.randomBytes(3).toString('hex');
    log.error(`Erreur dans /${cmdName} [réf ${ref}]`, err);
    payload = ephemeral({ embeds: [embeds.error(`Une erreur inattendue est survenue. Référence : \`${ref}\``, 'Erreur interne')], components: [] });
  }
  try {
    if (interaction.deferred || interaction.replied) await interaction.editReply({ embeds: payload.embeds, components: [] });
    else await interaction.reply(payload);
  } catch (e) {
    log.warn('Impossible de répondre à l\'interaction', e.message);
  }
}

/**
 * Exécute une commande (slash ou demandée à Oly) avec les mêmes garde-fous :
 * serveur uniquement, anti-spam, module actif, une commande à la fois par membre.
 */
async function dispatch(cmd, interaction, ctx) {
  try {
    if (!interaction.inGuild()) throw new UserError('Les commandes du bot ne fonctionnent que dans un serveur.');
    const wait = limiter.check(`${interaction.guildId}:${interaction.user.id}`);
    if (wait) throw new UserError(`Doucement ! Réessaie dans ${Math.ceil(wait / 1000)} s.`);
    if (!(await ctx.settings.isModuleEnabled(interaction.guildId, cmd.module))) {
      throw new UserError('Ce module est désactivé sur ce serveur.');
    }
    const run = () => cmd.execute(interaction, ctx);
    // Une seule commande « économique » à la fois par membre : protège des doubles clics et des exploits de timing.
    await (cmd.lock === false ? run() : locks.run(`${interaction.guildId}:${interaction.user.id}`, run));
    return true;
  } catch (err) {
    await handleError(interaction, err, interaction.commandName);
    return false;
  }
}

module.exports = { dispatch, handleError, _limiter: limiter };
