'use strict';
const { UserError } = require('../utils/errors');
const { dispatch, handleError } = require('../systems/dispatch');
const tickets = require('../tickets/components');
const panel = require('../panel/router');
const statsRouter = require('../stats/router');
const profileRouter = require('../profile/router');
const promo = require('../growth/promo');
const access = require('../access/gate');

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
    if (access.isAccessComponent(interaction)) {
      try { await access.handle(interaction, ctx); } catch (err) { await handleError(interaction, err, 'access'); }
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
    await dispatch(cmd, interaction, ctx);
    return undefined;
  },
};
