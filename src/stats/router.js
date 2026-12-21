'use strict';
const { UserError } = require('../utils/errors');
const { RateLimiter } = require('../utils/rateLimit');
const { VIEWS, build } = require('./views');
const { PERIODS } = require('./stats');

const limiter = new RateLimiter({ max: 6, windowMs: 15_000 });
setInterval(() => limiter.sweep(), 60_000).unref?.();

const isStatsComponent = (i) => typeof i.customId === 'string' && i.customId.startsWith('stats:') && (i.isButton?.() || i.isStringSelectMenu?.());

/** stats:<vue>:<membre|0>:<jours>:<type> — boutons et menu des cartes de statistiques (ouverts à tous). */
function parse(i) {
  const [, view, target, days] = i.customId.split(':');
  const v = i.isStringSelectMenu?.() ? i.values?.[0] : view;
  const d = Number(days);
  if (!(v === 'me' || VIEWS[v]) || !PERIODS.includes(d) || !/^\w{1,32}$/.test(target ?? '')) throw new UserError('Bouton expiré : relance `/stats`.');
  return { view: v, target: v === 'me' ? target : '0', days: d };
}

async function handle(interaction, ctx) {
  if (!interaction.inGuild()) throw new UserError('Les statistiques ne fonctionnent que dans un serveur.');
  if (!(await ctx.settings.isModuleEnabled(interaction.guildId, 'stats'))) throw new UserError('Ce module est désactivé sur ce serveur.');
  const wait = limiter.check(`${interaction.guildId}:${interaction.user.id}`);
  if (wait) throw new UserError(`Doucement ! Réessaie dans ${Math.ceil(wait / 1000)} s.`);
  const state = parse(interaction);
  await interaction.deferUpdate();
  return interaction.editReply(await build(ctx, interaction.guild, state));
}

module.exports = { handle, isStatsComponent, parse, _limiter: limiter };
