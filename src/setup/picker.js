'use strict';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } = require('discord.js');
const embeds = require('../utils/embeds');
const log = require('../utils/logger');
const { ephemeral } = require('../utils/discord');
const { THEMES } = require('./templates');
const { plan } = require('./setup');

const TIME = 10 * 60_000; // Discord ne laisse modifier la réponse que 15 minutes
const ROLES = 'roles'; // onglet des rôles, à côté des catégories
const PER_ROW = 5;

const tabsOf = (p) => [...p.categories.map((c) => ({ key: c.key, name: c.name, items: c.channels })), ...(p.roles.length ? [{ key: ROLES, name: '🏷️ RÔLES', items: p.roles }] : [])];
const line = (x) => (x.on ? `${x.voice ? '🔈 ' : ''}${x.name}${x.existing ? ' ✔️' : ''}` : `❌ ~~${x.name}~~`);

/** Écran de sélection : thèmes (plusieurs possibles), onglet à modifier, un bouton par salon. */
function view(id, state, p) {
  const themes = new StringSelectMenuBuilder().setCustomId(`${id}|themes`).setPlaceholder('Choisis un ou plusieurs thèmes…')
    .setMinValues(1).setMaxValues(Object.keys(THEMES).length)
    .addOptions(Object.entries(THEMES).map(([value, t]) => ({ label: t.label, value, default: state.themes.includes(value) })));
  const rows = [new ActionRowBuilder().addComponents(themes)];
  const cancel = new ButtonBuilder().setCustomId(`${id}|cancel`).setLabel('Annuler').setStyle(ButtonStyle.Secondary);
  if (!p) return { embeds: [embeds.info('🏗️ Installer le serveur', 'Choisis un ou plusieurs thèmes. Tu pourras ensuite enlever les salons que tu ne veux pas.')], components: [...rows, new ActionRowBuilder().addComponents(cancel)] };

  const tabs = tabsOf(p);
  const tab = tabs.find((t) => t.key === state.tab) ?? tabs[0];
  const total = p.categories.flatMap((c) => c.channels).filter((c) => c.on).length;
  const e = embeds.info(`🏗️ ${p.themes.map((t) => THEMES[t].label).join(' + ')}`, [
    '**1.** Choisis tes thèmes (plusieurs possibles).',
    '**2.** Choisis une catégorie, puis **touche un salon pour l\'enlever**. Touche-le encore pour le remettre.',
    '**3.** Appuie sur **Tout créer**.',
    '\n✔️ = existe déjà, je le garde. Je ne supprime rien sur ton serveur.',
  ].join('\n'));
  for (const t of tabs) e.addFields({ name: `${t.key === tab.key ? '👉 ' : ''}${t.name}`, value: t.items.map(line).join('\n').slice(0, 1024), inline: true });

  rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`${id}|tab`).setPlaceholder('Catégorie à modifier…')
    .addOptions(tabs.map((t) => ({ label: t.name, value: t.key, description: `${t.items.filter((x) => x.on).length}/${t.items.length} gardé(s)`, default: t.key === tab.key })))));
  const some = tab.items.some((x) => x.on);
  const buttons = [
    ...tab.items.map((x) => new ButtonBuilder().setCustomId(`${id}|item|${x.key}`).setLabel(`${x.on ? '' : '✖ '}${x.name}`.slice(0, 80)).setStyle(x.on ? ButtonStyle.Success : ButtonStyle.Secondary)),
    new ButtonBuilder().setCustomId(`${id}|all|${tab.key}`).setLabel(some ? 'Tout enlever ici' : 'Tout remettre ici').setStyle(some ? ButtonStyle.Danger : ButtonStyle.Primary),
  ];
  for (let i = 0; i < buttons.length; i += PER_ROW) rows.push(new ActionRowBuilder().addComponents(...buttons.slice(i, i + PER_ROW)));
  const nothing = !total && !p.roles.some((r) => r.on);
  rows.push(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`${id}|create`).setLabel(`Tout créer (${total} salons)`).setStyle(ButtonStyle.Success).setDisabled(nothing), cancel));
  return { embeds: [e], components: rows };
}

/** Applique un clic à la sélection. */
function reduce(state, p, action, arg, values) {
  const toggle = (key, on) => (on ? state.off.delete(key) : state.off.add(key));
  if (action === 'themes') state.themes = Object.keys(THEMES).filter((t) => values.includes(t));
  if (action === 'tab') [state.tab] = values;
  if (action === 'item') toggle(arg, state.off.has(arg));
  if (action === 'all') {
    const items = tabsOf(p).find((t) => t.key === arg)?.items ?? [];
    const on = !items.some((x) => x.on);
    for (const x of items) toggle(x.key, on);
  }
}

/** Affiche l'écran et attend le choix de l'admin. Retourne { themes, off } ou null (annulé, expiré). */
async function pick(interaction, ctx, initial = []) {
  const { guild } = interaction;
  const id = `su:${interaction.id}`;
  const state = { themes: initial, off: new Set(), tab: null };
  const current = () => (state.themes.length ? plan(ctx, guild, state.themes, state.off) : null);
  await interaction.reply(ephemeral(view(id, state, await current())));
  const message = await interaction.fetchReply();
  return new Promise((resolve) => {
    const collector = message.createMessageComponentCollector({ filter: (i) => i.user.id === interaction.user.id && i.customId.startsWith(`${id}|`), time: TIME });
    let queue = Promise.resolve(); // clics rapides : traités un par un, dans l'ordre
    collector.on('collect', (i) => {
      queue = queue.then(async () => {
        if (collector.ended) return;
        const [, action, arg] = i.customId.split('|');
        if (action === 'cancel') { collector.stop('cancel'); await i.update({ embeds: [embeds.info('Opération annulée')], components: [] }); return; }
        if (action === 'create') { collector.stop('create'); await i.deferUpdate(); return; }
        reduce(state, await current(), action, arg, i.values);
        await i.update(view(id, state, await current()));
      }).catch((err) => log.warn(`/setup : ${err.message}`));
    });
    collector.on('end', async (_, reason) => {
      if (reason === 'create') return resolve({ themes: state.themes, off: state.off });
      if (reason !== 'cancel') await interaction.editReply({ embeds: [embeds.info('Sélection expirée', 'Rien n\'a été créé. Relance `/setup`.')], components: [] }).catch(() => {});
      return resolve(null);
    });
  });
}

module.exports = { pick, view, reduce };
