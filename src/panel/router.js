'use strict';
const embeds = require('../utils/embeds');
const schema = require('../config/settingsSchema');
const { requireAdmin } = require('../utils/discord');
const { UserError } = require('../utils/errors');
const { MODULES, sectionOfKey, editorOf } = require('./sections');
const views = require('./views');

const isPanelComponent = (i) => typeof i.customId === 'string' && i.customId.startsWith('panel:')
  && (i.isButton?.() || i.isAnySelectMenu?.() || i.isStringSelectMenu?.() || i.isModalSubmit?.());

/** Met à jour le message du panneau (ou répond en éphémère si ce n'est pas possible). */
const show = (i, payload) => (typeof i.update === 'function' ? i.update(payload) : i.reply({ ...payload, flags: 64 }));

async function handle(interaction, ctx) {
  await requireAdmin(interaction, ctx);
  const g = interaction.guildId;
  const actor = interaction.user.id;
  const [, action, ...rest] = interaction.customId.split(':');

  if (action === 'close') return show(interaction, { embeds: [embeds.info('Panneau fermé', 'Relance `/panel` quand tu veux.')], components: [] });
  if (action === 'home') return show(interaction, await views.home(ctx, g));
  if (action === 'section') return show(interaction, await views.section(ctx, g, interaction.values[0], 0));
  if (action === 'sec') return show(interaction, await views.section(ctx, g, rest[0], Number(rest[1]) || 0));

  if (action === 'mod') {
    const [mod, back] = rest;
    if (!MODULES.some(([id]) => id === mod)) throw new UserError('Module inconnu.');
    const on = (await ctx.settings.get(g)).modules[mod] !== false;
    await ctx.settings.set(g, `modules.${mod}`, on ? 'non' : 'oui', actor);
    const label = MODULES.find(([id]) => id === mod)[2];
    const notice = `${on ? '🔴' : '🟢'} Module **${label}** ${on ? 'désactivé' : 'activé'}.`;
    return show(interaction, back === 'home' ? await views.home(ctx, g, notice) : await views.section(ctx, g, back, 0, notice));
  }

  if (action === 'edit') {
    const [id, page] = rest;
    const key = interaction.values[0];
    if (!schema[key]) throw new UserError('Réglage inconnu.');
    if (editorOf(key) === 'bool') {
      const cur = ctx.settings.getPath(await ctx.settings.get(g), key);
      await ctx.settings.set(g, key, cur ? 'non' : 'oui', actor);
      return show(interaction, await views.section(ctx, g, id, Number(page), `✅ **${schema[key].label}** : ${cur ? 'non' : 'oui'}`));
    }
    const ed = await views.editor(ctx, g, id, Number(page), key);
    if (ed.modal) return interaction.showModal(ed.modal);
    return show(interaction, ed.payload);
  }

  // Enregistrement d'une valeur : panel:set|clear|modal:<section>:<page>:<clé>
  const [id, page, ...keyParts] = rest;
  const key = keyParts.join(':');
  if (!schema[key] || sectionOfKey(key)?.id !== id) throw new UserError('Réglage inconnu ou formulaire expiré.');
  let raw;
  if (action === 'clear') raw = 'aucun';
  else if (action === 'modal') {
    raw = interaction.fields.getTextInputValue('value') ?? '';
    if (raw.trim() === '' && ['list', 'url', 'snowflake', 'snowflakes'].includes(schema[key].type)) raw = 'aucun';
  } else if (action === 'set') {
    const vals = interaction.values ?? [];
    if (['snowflake', 'snowflakes'].includes(schema[key].type)) raw = vals.length ? vals.join(',') : 'aucun';
    else raw = vals[0];
  } else throw new UserError('Action inconnue.');

  try {
    await ctx.settings.set(g, key, raw, actor);
  } catch (err) {
    if (err instanceof UserError) {
      return show(interaction, await views.section(ctx, g, id, Number(page), `⛔ **${schema[key].label}** : ${err.message}`));
    }
    throw err;
  }
  const v = ctx.settings.getPath(await ctx.settings.get(g), key);
  return show(interaction, await views.section(ctx, g, id, Number(page), `✅ **${schema[key].label}** : ${views.display(key, v)}`));
}

module.exports = { handle, isPanelComponent };
