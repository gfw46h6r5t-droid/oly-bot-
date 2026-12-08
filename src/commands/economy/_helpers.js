'use strict';
const { UserError } = require('../../utils/errors');

/** Cible d'une commande : l'option `user` ou l'auteur. Refuse les bots. */
function targetUser(interaction, name = 'user') {
  const u = interaction.options.getUser(name) || interaction.user;
  if (u.bot) throw new UserError('Les bots n\'ont pas de compte.');
  return u;
}

const jobAutocomplete = async (interaction, ctx) => {
  const q = interaction.options.getFocused().toLowerCase();
  return (await ctx.jobs.list(interaction.guildId)).filter((j) => j.name.toLowerCase().includes(q)).map((j) => ({ name: `${j.emoji} ${j.name}`.slice(0, 100), value: j.name }));
};
const itemAutocomplete = async (interaction, ctx) => {
  const q = interaction.options.getFocused().toLowerCase();
  return (await ctx.shop.list(interaction.guildId)).items.filter((i) => i.name.toLowerCase().includes(q)).map((i) => ({ name: `${i.emoji} ${i.name}`.slice(0, 100), value: i.name }));
};
const companyAutocomplete = async (interaction, ctx) => {
  const q = interaction.options.getFocused().toLowerCase();
  return (await ctx.companies.list(interaction.guildId, { size: 50 })).rows.filter((c) => c.name.toLowerCase().includes(q)).map((c) => ({ name: c.name.slice(0, 100), value: c.name }));
};

module.exports = { targetUser, jobAutocomplete, itemAutocomplete, companyAutocomplete };
