'use strict';
const crypto = require('node:crypto');
const log = require('../utils/logger');
const embeds = require('../utils/embeds');
const { UserError } = require('../utils/errors');
const { send, ephemeral } = require('../utils/discord');
const { KeyedLock } = require('../utils/mutex');
const { RateLimiter } = require('../utils/rateLimit');
const tickets = require('../tickets/components');
const panel = require('../panel/router');
const statsRouter = require('../stats/router');
const profileRouter = require('../profile/router');
const promo = require('../growth/promo');

const locks = new KeyedLock();
const limiter = new RateLimiter({ max: 6, windowMs: 10_000 }); // anti-spam : 6 commandes / 10 s
setInterval(() => limiter.sweep(), 60_000).unref?.();

async function handleError(interaction, err, cmdName) {
  let payload;
  if (err instanceof UserError) {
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

module.exports = {
  name: 'interactionCreate',
  async execute(interaction, client) {
    const { ctx, commands } = client;

    if (interaction.isAutocomplete()) {
      const cmd = commands.get(interaction.commandName);
      if (!cmd?.autocomplete || !interaction.inGuild()) return interaction.respond([]).catch(() => {});
      try { await interaction.respond((await cmd.autocomplete(interaction, ctx)).slice(0, 25)); } catch { /* expiré */ }
      return undefined;
    }
    if (promo.isPromoComponent(interaction)) {
      try { if (!interaction.inGuild()) throw new UserError('Uniquement sur un serveur.'); await promo.toggleBumper(ctx, interaction); } catch (err) { await handleError(interaction, err, 'promo'); }
      return undefined;
    }
    if (profileRouter.isProfileComponent(interaction)) {
      try { await profileRouter.handle(interaction, ctx); } catch (err) { await handleError(interaction, err, 'profile'); }
      return undefined;
    }
    if (statsRouter.isStatsComponent(interaction)) {
      try { await statsRouter.handle(interaction, ctx); } catch (err) { await handleError(interaction, err, 'stats'); }
      return undefined;
    }
    if (panel.isPanelComponent(interaction)) {
      try {
        if (!interaction.inGuild()) throw new UserError('Le panneau ne fonctionne que dans un serveur.');
        await panel.handle(interaction, ctx);
      } catch (err) { await handleError(interaction, err, 'panel'); }
      return undefined;
    }
    if (tickets.isTicketComponent(interaction)) {
      try { await tickets.handle(interaction, ctx); } catch (err) { await handleError(interaction, err, interaction.customId); }
      return undefined;
    }
    if (!interaction.isChatInputCommand()) return undefined;

    const cmd = commands.get(interaction.commandName);
    if (!cmd) return undefined;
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
    } catch (err) {
      await handleError(interaction, err, interaction.commandName);
    }
    return undefined;
  },
};
