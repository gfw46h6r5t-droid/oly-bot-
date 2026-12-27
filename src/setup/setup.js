'use strict';
const { ChannelType } = require('discord.js');
const embeds = require('../utils/embeds');
const { UserError } = require('../utils/errors');
const { bare } = require('../utils/names');
const { panelPayload } = require('../tickets/actions');
const { THEMES, LEVEL_ROLES, RULES_TEXT } = require('./templates');

const BOT_ACCESS = ['ViewChannel', 'SendMessages', 'EmbedLinks', 'AttachFiles', 'ReadMessageHistory'];
const STAFF_ACCESS = ['ViewChannel', 'SendMessages', 'ReadMessageHistory', 'AttachFiles', 'EmbedLinks'];
const STAFF_ROLES = [
  { key: 'mod', setting: 'modRoleIds', name: '🔨 Modérateur', color: 0xe67e22, permissions: ['KickMembers', 'BanMembers', 'ModerateMembers', 'ManageMessages'] },
  { key: 'support', setting: 'supportRoleIds', name: '🎧 Support', color: 0x1abc9c, permissions: [] },
];
/** Rôle d'un salon → réglage(s) du bot. [clé du salon, clé d'activation, valeur d'activation, libellé] */
const WIRING = {
  welcome: ['welcome.channelId', 'welcome.enabled', 'oui', 'Messages de bienvenue'],
  goodbye: ['goodbye.channelId', 'goodbye.enabled', 'oui', 'Messages de départ'],
  levels: ['levels.announceChannelId', 'levels.announce', 'channel', 'Annonces de niveau'],
  log: ['channels.logChannelId', null, null, 'Logs du bot'],
  modLog: ['channels.modLogChannelId', null, null, 'Logs de modération'],
  ticketLog: ['tickets.logChannelId', null, null, 'Logs des tickets'],
  report: ['tickets.reportChannelId', null, null, 'Signalements'],
  ticketCategory: ['tickets.categoryChannelId', null, null, 'Catégorie des tickets'],
};
const running = new Set(); // un seul /setup à la fois par serveur

const typeOf = (c) => (c.voice ? ChannelType.GuildVoice : ChannelType.GuildText);
const read = (cfg, key) => key.split('.').reduce((o, k) => o?.[k], cfg);

function hint(err) {
  if (err instanceof UserError) return err.message;
  const c = err?.code ?? err?.rawError?.code;
  if (c === 50013 || c === 50001) return 'permission manquante';
  if (c === 30013) return 'le serveur a atteint le maximum de salons';
  if (c === 30005) return 'le serveur a atteint le maximum de rôles';
  return err?.message ?? 'erreur inconnue';
}

/** Vrai si @everyone ne voit pas le salon : seul un salon déjà privé peut servir au staff (logs, transcriptions…). */
function isPrivate(guild, channel) {
  return channel.permissionOverwrites?.cache?.get(guild.roles.everyone.id)?.deny?.has?.('ViewChannel') === true;
}

/** Salon du même type et du même nom (emojis, accents et séparateurs ignorés), sinon null. */
function findChannel(guild, name, type, { staff = false } = {}) {
  const q = bare(name);
  return [...guild.channels.cache.values()].find((c) => c.type === type && bare(c.name) === q && (!staff || isPrivate(guild, c))) ?? null;
}
const findRole = (guild, name) => [...guild.roles.cache.values()].find((r) => !r.managed && bare(r.name) === bare(name)) ?? null;

function assertPermissions(guild) {
  const p = guild.members.me?.permissions;
  const missing = [['ManageChannels', 'Gérer les salons'], ['ManageRoles', 'Gérer les rôles']].filter(([f]) => !p?.has(f)).map(([, l]) => `« ${l} »`);
  if (missing.length) throw new UserError(`Il me manque la permission ${missing.join(' et ')}. Donne-la à mon rôle dans Paramètres du serveur → Rôles, puis relance la commande.`);
}

/** Ce que /setup va faire, sans rien modifier : catégories, salons (déjà là ou à créer) et rôles. */
async function plan(ctx, guild, themeId) {
  const theme = THEMES[themeId];
  if (!theme) throw new UserError('Thème inconnu.');
  const cfg = await ctx.settings.get(guild.id);
  const on = (x) => !x.module || cfg.modules[x.module] !== false;
  const categories = theme.categories.filter(on).map((cat) => ({
    ...cat,
    existing: findChannel(guild, cat.name, ChannelType.GuildCategory, { staff: cat.staff }),
    channels: cat.channels.filter(on).map((c) => ({ ...c, staff: !!cat.staff, existing: findChannel(guild, c.name, typeOf(c), { staff: cat.staff }) })),
  }));
  const roles = STAFF_ROLES.map((r) => ({ ...r, configured: cfg.roles[r.setting].filter((id) => guild.roles.cache.has(id)), existing: findRole(guild, r.name) }));
  const levelRoles = cfg.modules.levels !== false && !(await ctx.levels.listRewards(guild.id)).length;
  return { theme, categories, roles, levelRoles };
}

function previewEmbed(p) {
  const e = embeds.warn(`Créer le serveur « ${p.theme.label} » ?`, 'Je ne supprime, ne renomme et ne déplace rien. ✔️ = existe déjà, je le garde.');
  for (const c of p.categories) {
    e.addFields({ name: `${c.name}${c.staff ? ' (privé)' : ''}${c.existing ? ' ✔️' : ''}`, value: c.channels.map((x) => `${x.voice ? '🔈 ' : ''}${x.name}${x.existing ? ' ✔️' : ''}`).join('\n').slice(0, 1024) });
  }
  const roles = p.roles.filter((r) => !r.configured.length).map((r) => `${r.name}${r.existing ? ' ✔️' : ''}`);
  if (p.levelRoles) roles.push(`⭐ Niveau ${LEVEL_ROLES.map(([n]) => n).reverse().join(', ')}`);
  if (roles.length) e.addFields({ name: 'Rôles', value: roles.join('\n') });
  e.addFields({ name: 'Réglages du bot', value: 'Bienvenue, départs, niveaux, tickets, signalements et logs seront branchés sur ces salons. Ce qui est déjà réglé ne change pas.' });
  return e;
}

/**
 * Applique le plan. Chaque élément est indépendant : une erreur est notée et le reste continue,
 * et relancer la commande complète ce qui manque sans créer de doublon.
 */
async function apply(ctx, guild, themeId, { actorId = 'system', onProgress = async () => {} } = {}) {
  if (running.has(guild.id)) throw new UserError('Une installation est déjà en cours sur ce serveur.');
  running.add(guild.id);
  try { return await build(ctx, guild, themeId, actorId, onProgress); } finally { running.delete(guild.id); }
}

async function build(ctx, guild, themeId, actorId, onProgress) {
  assertPermissions(guild);
  const p = await plan(ctx, guild, themeId);
  const g = guild.id;
  const reason = `/setup ${themeId}`;
  const me = guild.members.me;
  const mine = (list) => list.filter((f) => me.permissions.has(f)); // Discord refuse d'accorder un droit que le bot n'a pas
  const out = { created: 0, kept: 0, roles: 0, wired: [], errors: [], channels: {} };
  const attempt = async (label, fn) => { try { return await fn(); } catch (err) { out.errors.push(`${label} : ${hint(err)}`); return null; } };

  // 1. Rôles (l'équipe d'abord : ils se retrouvent au-dessus des rôles de niveau)
  for (const r of p.roles) {
    if (r.configured.length) continue;
    await attempt(r.name, async () => {
      let role = r.existing;
      if (!role) { role = await guild.roles.create({ name: r.name, color: r.color, hoist: true, permissions: mine(r.permissions), reason }); out.roles += 1; }
      await ctx.settings.set(g, `roles.${r.setting}`, role.id, actorId);
    });
  }
  if (p.levelRoles) {
    for (const [level, color] of LEVEL_ROLES) {
      await attempt(`Rôle niveau ${level}`, async () => {
        const name = `⭐ Niveau ${level}`;
        let role = findRole(guild, name);
        if (!role) { role = await guild.roles.create({ name, color, permissions: [], reason }); out.roles += 1; }
        await ctx.levels.addReward(g, level, role.id);
      });
    }
  }

  // 2. Catégories et salons
  const { roles } = await ctx.settings.get(g);
  const team = [...new Set([...roles.adminRoleIds, ...roles.modRoleIds, ...roles.supportRoleIds])].filter((id) => guild.roles.cache.has(id));
  const leads = [...new Set([...roles.adminRoleIds, ...roles.modRoleIds])].filter((id) => guild.roles.cache.has(id));
  const bot = { id: me.id, allow: mine(BOT_ACCESS) };
  const overwrites = (c) => {
    if (c.staff) return [{ id: guild.roles.everyone.id, deny: ['ViewChannel'] }, ...team.map((id) => ({ id, allow: mine(STAFF_ACCESS) })), bot];
    if (c.mode === 'info') return [{ id: guild.roles.everyone.id, deny: ['SendMessages'] }, ...leads.map((id) => ({ id, allow: mine(['SendMessages']) })), bot];
    return [];
  };
  for (const [n, cat] of p.categories.entries()) {
    await onProgress(n, p.categories.length, cat.name);
    let parent = cat.existing;
    if (parent) out.kept += 1;
    else {
      parent = await attempt(cat.name, () => guild.channels.create({ name: cat.name, type: ChannelType.GuildCategory, permissionOverwrites: overwrites(cat), reason }));
      if (parent) out.created += 1;
    }
    if (parent && cat.use) out.channels[cat.use] = { channel: parent, isNew: !cat.existing };
    for (const c of cat.channels) {
      let channel = c.existing;
      if (channel) out.kept += 1;
      else {
        channel = await attempt(c.name, () => guild.channels.create({
          name: c.name, type: typeOf(c), parent: parent?.id, permissionOverwrites: overwrites(c), reason,
          ...(c.topic ? { topic: c.topic } : {}), ...(c.slowmode ? { rateLimitPerUser: c.slowmode } : {}), ...(c.limit ? { userLimit: c.limit } : {}),
        }));
        if (channel) out.created += 1;
      }
      if (channel && c.use) out.channels[c.use] = { channel, isNew: !c.existing };
    }
  }

  // 3. Réglages du bot : seulement ceux qui ne pointent pas déjà vers un salon existant
  for (const [use, [key, toggle, value, label]] of Object.entries(WIRING)) {
    const target = out.channels[use]?.channel;
    if (!target) continue;
    await attempt(label, async () => {
      const current = read(await ctx.settings.get(g), key);
      if (current && guild.channels.cache.has(current)) return;
      await ctx.settings.set(g, key, target.id, actorId);
      if (toggle) await ctx.settings.set(g, toggle, value, actorId);
      out.wired.push(`${label} → ${use === 'ticketCategory' ? target.name : `<#${target.id}>`}`);
    });
  }

  // 4. Contenu, uniquement dans les salons que l'on vient de créer
  const post = async (use, label, payload) => {
    const t = out.channels[use];
    if (t?.isNew) await attempt(label, async () => { await t.channel.send(await payload()); });
  };
  await post('rules', 'Règlement', async () => ({ embeds: [embeds.info('📜 Règlement', RULES_TEXT)] }));
  await post('ticketPanel', 'Panneau des tickets', () => panelPayload(ctx, guild));
  return out;
}

function reportEmbed(out) {
  const lines = [`**${out.created}** salon(s) et catégorie(s) créés, **${out.kept}** déjà là, **${out.roles}** rôle(s) créé(s).`];
  if (out.wired.length) lines.push('', '**Branchés :**', ...out.wired.map((w) => `• ${w}`));
  if (out.errors.length) lines.push('', '**Pas réussi :**', ...out.errors.slice(0, 10).map((x) => `• ${x}`), 'Corrige, puis relance `/setup` : je complète ce qui manque.');
  lines.push('', '**À toi :** donne les rôles 🔨 Modérateur et 🎧 Support à ton équipe, et ajuste le reste avec `/panel`.');
  const text = lines.join('\n').slice(0, 4000);
  return out.errors.length ? embeds.warn('Serveur installé en partie', text) : embeds.success('Serveur prêt', text);
}

module.exports = { plan, apply, previewEmbed, reportEmbed, assertPermissions, findChannel, hint };
