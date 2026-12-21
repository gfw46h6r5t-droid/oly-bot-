'use strict';
const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ChannelSelectMenuBuilder, RoleSelectMenuBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle, ChannelType,
} = require('discord.js');
const embeds = require('../utils/embeds');
const schema = require('../config/settingsSchema');
const { SECTIONS, MODULES, sectionById, keysOf, editorOf } = require('./sections');

const PAGE = 20;
const cut = (s, n) => { const t = String(s ?? ''); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const btn = (id, label, style = ButtonStyle.Secondary, { emoji, disabled = false } = {}) => {
  const b = new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
  if (emoji) b.setEmoji(emoji);
  return b;
};
const row = (...c) => new ActionRowBuilder().addComponents(...c);

/** Valeur lisible dans un message Discord (mentions des salons et rôles). */
function display(key, v) {
  const ed = editorOf(key);
  if (ed === 'bool') return v ? '✅ oui' : '❌ non';
  if (ed === 'role' || ed === 'channel' || ed === 'category') {
    const ids = Array.isArray(v) ? v : v ? [v] : [];
    if (!ids.length) return '—';
    return ids.map((id) => (ed === 'role' ? `<@&${id}>` : `<#${id}>`)).join(' ');
  }
  if (Array.isArray(v)) return v.length ? cut(v.join(', '), 80) : '—';
  if (v === null || v === undefined || v === '') return '—';
  return cut(String(v).replace(/\n/g, ' '), 80);
}

/** Valeur en texte brut (descriptions de menus, champs de formulaire). */
function plain(key, v) {
  const ed = editorOf(key);
  if (ed === 'bool') return v ? 'oui' : 'non';
  if (['role', 'channel', 'category'].includes(ed)) {
    const n = Array.isArray(v) ? v.length : v ? 1 : 0;
    return n === 0 ? 'aucun' : `${n} ${ed === 'role' ? 'rôle' : 'salon'}${n > 1 ? 's' : ''}`;
  }
  if (Array.isArray(v)) return v.join(', ');
  return v === null || v === undefined ? '' : String(v);
}

async function home(ctx, guildId, notice = null) {
  const cfg = await ctx.settings.get(guildId);
  const mods = MODULES.map(([id, emoji, label]) => `${cfg.modules[id] !== false ? '🟢' : '🔴'} ${emoji} ${label}`);
  const e = embeds.info('⚙️ Panneau de configuration',
    `${notice ? `${notice}\n\n` : ''}**Modules** (clique pour activer / désactiver)\n${mods.join('\n')}\n\nChoisis une **section** dans le menu pour régler le module en détail : salons, rôles, montants, messages…`);
  const menu = new StringSelectMenuBuilder().setCustomId('panel:section').setPlaceholder('📂 Ouvrir une section…')
    .addOptions(SECTIONS.map((s) => ({ label: s.name, value: s.id, emoji: s.emoji, description: `${keysOf(s.id).length} réglages` })));
  const buttons = MODULES.map(([id, emoji, label]) => btn(`panel:mod:${id}:home`, label, cfg.modules[id] !== false ? ButtonStyle.Success : ButtonStyle.Secondary, { emoji }));
  const rows = [];
  for (let i = 0; i < buttons.length; i += 5) rows.push(row(...buttons.slice(i, i + 5)));
  const close = btn('panel:close', 'Fermer', ButtonStyle.Danger);
  if (rows.length < 3) rows.push(row(close));
  else if (rows.at(-1).components.length < 5) rows.at(-1).addComponents(close);
  return { embeds: [e], components: [row(menu), ...rows.slice(0, 4)] };
}

async function section(ctx, guildId, id, page = 0, notice = null) {
  const s = sectionById(id);
  if (!s) return home(ctx, guildId);
  const cfg = await ctx.settings.get(guildId);
  const keys = keysOf(id);
  const pages = Math.max(1, Math.ceil(keys.length / PAGE));
  const p = Math.min(Math.max(0, page), pages - 1);
  const slice = keys.slice(p * PAGE, p * PAGE + PAGE);
  const lines = slice.map((k) => `**${schema[k].label}** : ${display(k, ctx.settings.getPath(cfg, k))}`);
  const status = s.module ? `Module : ${cfg.modules[s.module] !== false ? '🟢 activé' : '🔴 désactivé'}\n\n` : '';
  const e = embeds.info(`${s.emoji} ${s.name}${pages > 1 ? ` · page ${p + 1}/${pages}` : ''}`, cut(`${notice ? `${notice}\n\n` : ''}${status}${lines.join('\n')}`, 4000))
    .setFooter({ text: 'Choisis un réglage dans le menu pour le modifier.' });
  const menu = new StringSelectMenuBuilder().setCustomId(`panel:edit:${id}:${p}`).setPlaceholder('✏️ Modifier un réglage…')
    .addOptions(slice.map((k) => ({ label: cut(schema[k].label, 100), value: k, description: cut(`Actuel : ${plain(k, ctx.settings.getPath(cfg, k)) || '—'}`, 100) })));
  const nav = [btn('panel:home', 'Accueil', ButtonStyle.Secondary, { emoji: '🏠' })];
  if (pages > 1) nav.push(btn(`panel:sec:${id}:${p - 1}`, 'Précédent', ButtonStyle.Secondary, { disabled: p === 0 }), btn(`panel:sec:${id}:${p + 1}`, 'Suivant', ButtonStyle.Secondary, { disabled: p >= pages - 1 }));
  if (s.module) {
    const on = cfg.modules[s.module] !== false;
    nav.push(btn(`panel:mod:${s.module}:${id}`, on ? 'Désactiver le module' : 'Activer le module', on ? ButtonStyle.Danger : ButtonStyle.Success));
  }
  return { embeds: [e], components: [row(menu), row(...nav)] };
}

/** Éditeur d'un réglage : retourne { payload } (message) ou { modal }. */
async function editor(ctx, guildId, id, page, key) {
  const def = schema[key];
  const cfg = await ctx.settings.get(guildId);
  const cur = ctx.settings.getPath(cfg, key);
  const ed = editorOf(key);
  const back = btn(`panel:sec:${id}:${page}`, 'Retour', ButtonStyle.Secondary, { emoji: '↩️' });
  const tail = `${id}:${page}:${key}`;
  if (ed === 'text') {
    const multi = def.type === 'list' || (def.type === 'string' && (def.max ?? 100) > 100);
    const input = new TextInputBuilder().setCustomId('value').setLabel(cut(def.label, 45)).setRequired(def.min !== 0 && def.type !== 'list' && def.type !== 'url')
      .setStyle(multi ? TextInputStyle.Paragraph : TextInputStyle.Short).setMaxLength(Math.min(4000, def.type === 'list' ? 4000 : (def.max ?? 100) + 20));
    const value = plain(key, cur);
    if (value) input.setValue(value.slice(0, 4000));
    const hint = def.type === 'int' || def.type === 'float' ? `Nombre${def.min != null ? ` de ${def.min}` : ''}${def.max != null ? ` à ${def.max}` : ''}`
      : def.type === 'url' ? 'https://… ou « aucun »' : def.type === 'list' ? 'Éléments séparés par des virgules, ou « aucun »' : null;
    if (hint) input.setPlaceholder(cut(hint, 100));
    return { modal: new ModalBuilder().setCustomId(`panel:modal:${tail}`).setTitle(cut(def.label, 45)).addComponents(row(input)) };
  }
  const e = embeds.info(`✏️ ${def.label}`, `Valeur actuelle : ${display(key, cur)}`);
  let picker;
  const extra = [back];
  if (ed === 'enum') {
    picker = new StringSelectMenuBuilder().setCustomId(`panel:set:${tail}`).setPlaceholder('Choisis une valeur…')
      .addOptions(def.values.map((v) => ({ label: v, value: v, default: v === cur })));
  } else if (ed === 'role') {
    const multi = def.type === 'snowflakes';
    picker = new RoleSelectMenuBuilder().setCustomId(`panel:set:${tail}`).setPlaceholder(multi ? 'Choisis un ou plusieurs rôles…' : 'Choisis un rôle…')
      .setMinValues(0).setMaxValues(multi ? 25 : 1);
    const ids = (Array.isArray(cur) ? cur : cur ? [cur] : []).slice(0, 25);
    if (ids.length) picker.setDefaultRoles(...ids);
    extra.push(btn(`panel:clear:${tail}`, 'Aucun', ButtonStyle.Danger, { emoji: '🧹' }));
  } else {
    const multi = def.type === 'snowflakes';
    picker = new ChannelSelectMenuBuilder().setCustomId(`panel:set:${tail}`).setPlaceholder(ed === 'category' ? 'Choisis une catégorie…' : multi ? 'Choisis un ou plusieurs salons…' : 'Choisis un salon…')
      .setMinValues(0).setMaxValues(multi ? 25 : 1)
      .setChannelTypes(...(ed === 'category' ? [ChannelType.GuildCategory] : multi ? [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildCategory, ChannelType.GuildVoice]
        : [ChannelType.GuildText, ChannelType.GuildAnnouncement]));
    const ids = (Array.isArray(cur) ? cur : cur ? [cur] : []).slice(0, 25);
    if (ids.length) picker.setDefaultChannels(...ids);
    extra.push(btn(`panel:clear:${tail}`, 'Aucun', ButtonStyle.Danger, { emoji: '🧹' }));
  }
  return { payload: { embeds: [e], components: [row(picker), row(...extra)] } };
}

module.exports = { home, section, editor, display, plain, PAGE };
