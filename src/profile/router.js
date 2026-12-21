'use strict';
const { UserError } = require('../utils/errors');
const { RateLimiter } = require('../utils/rateLimit');
const { VIEWS, build } = require('./views');

const limiter = new RateLimiter({ max: 6, windowMs: 15_000 });
setInterval(() => limiter.sweep(), 60_000).unref?.();

const isProfileComponent = (i) => typeof i.customId === 'string' && i.customId.startsWith('prof:') && (i.isButton?.() || i.isStringSelectMenu?.());

/** prof:<vue>:<membre>:<s|r> — menu et bouton du profil (ouverts à tous, lecture seule). */
function parse(i) {
  const [, view, userId] = i.customId.split(':');
  const v = i.isStringSelectMenu?.() ? i.values?.[0] : view;
  if (!VIEWS[v] || !/^\w{1,32}$/.test(userId ?? '')) throw new UserError('Bouton expiré : relance `/profile`.');
  return { view: v, userId };
}

async function handle(interaction, ctx) {
  if (!interaction.inGuild()) throw new UserError('Le profil ne fonctionne que dans un serveur.');
  if (!(await ctx.settings.isModuleEnabled(interaction.guildId, 'economy'))) throw new UserError('Ce module est désactivé sur ce serveur.');
  const wait = limiter.check(`${interaction.guildId}:${interaction.user.id}`);
  if (wait) throw new UserError(`Doucement ! Réessaie dans ${Math.ceil(wait / 1000)} s.`);
  const state = parse(interaction);
  await interaction.deferUpdate();
  return interaction.editReply(await build(ctx, interaction.guild, state));
}

module.exports = { handle, isProfileComponent, parse, _limiter: limiter };
