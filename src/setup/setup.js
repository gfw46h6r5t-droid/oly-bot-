'use strict';
const { ChannelType } = require('discord.js');
const embeds = require('../utils/embeds');
const { UserError } = require('../utils/errors');
const { bare } = require('../utils/names');
const { panelPayload } = require('../tickets/actions');
const { THEMES, mergeThemes, keyOf, LEVEL_ROLES, RULES_TEXT } = require('./templates');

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

/**
 * Ce que /setup va faire, sans rien modifier. `off` = éléments retirés par l'admin (clés de salon, « r:mod », « r:support », « r:levels »).
 * Chaque élément porte `on` ; une catégorie est retenue si au moins un de ses salons l'est.
 */
async function plan(ctx, guild, themes, off = new Set()) {
  if (!themes.length || themes.some((t) => !THEMES[t])) throw new UserError('Choisis au moins un thème.');
  const cfg = await ctx.settings.get(guild.id);
  const active = (x) => !x.module || cfg.modules[x.module] !== false;
  const categories = mergeThemes(themes).filter(active).map((cat) => {
    const channels = cat.channels.filter(active).map((c) => ({ ...c, key: keyOf(c), on: !off.has(keyOf(c)), staff: !!cat.staff, existing: findChannel(guild, c.name, typeOf(c), { staff: cat.staff }) }));
    return { ...cat, key: bare(cat.name), channels, on: channels.some((c) => c.on), existing: findChannel(guild, cat.name, ChannelType.GuildCategory, { staff: cat.staff }) };
  }).filter((c) => c.channels.length);
  const roles = STAFF_ROLES.map((r) => ({ ...r, key: `r:${r.key}`, on: !off.has(`r:${r.key}`), existing: findRole(guild, r.name) }))
    .filter((r) => !cfg.roles[r.setting].some((id) => guild.roles.cache.has(id))); // déjà configuré : rien à faire
  if (cfg.modules.levels !== false && !(await ctx.levels.listRewards(guild.id)).length) {
    roles.push({ key: 'r:levels', name: `⭐ Niveaux ${LEVEL_ROLES.map(([n]) => n).reverse().join(', ')}`, on: !off.has('r:levels'), existing: null });
  }
  return { themes, categories, roles };
}

/**
 * Applique le plan. Chaque élément est indépendant : une erreur est notée et le reste continue,
 * et relancer la commande complète ce qui manque sans créer de doublon.
 */
async function apply(ctx, guild, { themes, off = new Set() }, { actorId = 'system', onProgress = async () => {} } = {}) {
  if (running.has(guild.id)) throw new UserError('Une installation est déjà en cours sur ce serveur.');
  running.add(guild.id);
  try { return await build(ctx, guild, themes, off, actorId, onProgress); } finally { running.delete(guild.id); }
}

async function build(ctx, guild, themes, off, actorId, onProgress) {
  assertPermissions(guild);
  const p = await plan(ctx, guild, themes, off);
  const categories = p.categories.filter((c) => c.on);
  const g = guild.id;
  const reason = `/setup ${themes.join(' + ')}`;
  const me = guild.members.me;
  const mine = (list) => list.filter((f) => me.permissions.has(f)); // Discord refuse d'accorder un droit que le bot n'a pas
  const out = { created: 0, kept: 0, roles: 0, wired: [], errors: [], channels: {} };
  const attempt = async (label, fn) => { try { return await fn(); } catch (err) { out.errors.push(`${label} : ${hint(err)}`); return null; } };

  // 1. Rôles (l'équipe d'abord : ils se retrouvent au-dessus des rôles de niveau)
  for (const r of p.roles.filter((x) => x.on && x.setting)) {
    await attempt(r.name, async () => {
      let role = r.existing;
      if (!role) { role = await guild.roles.create({ name: r.name, color: r.color, hoist: true, permissions: mine(r.permissions), reason }); out.roles += 1; }
      await ctx.settings.set(g, `roles.${r.setting}`, role.id, actorId);
    });
  }
  if (p.roles.some((r) => r.on && r.key === 'r:levels')) {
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
  for (const [n, cat] of categories.entries()) {
    await onProgress(n, categories.length, cat.name);
    let parent = cat.existing;
    if (parent) out.kept += 1;
    else {
      parent = await attempt(cat.name, () => guild.channels.create({ name: cat.name, type: ChannelType.GuildCategory, permissionOverwrites: overwrites(cat), reason }));
      if (parent) out.created += 1;
    }
    if (parent && cat.use) out.channels[cat.use] = { channel: parent, isNew: !cat.existing };
    for (const c of cat.channels.filter((x) => x.on)) {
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
  lines.push('', '**À toi :** donne les rôles du staff à ton équipe, et ajuste le reste avec `/panel`.');
  const text = lines.join('\n').slice(0, 4000);
  return out.errors.length ? embeds.warn('Serveur installé en partie', text) : embeds.success('Serveur prêt', text);
}

module.exports = { plan, apply, reportEmbed, assertPermissions, findChannel, hint };
