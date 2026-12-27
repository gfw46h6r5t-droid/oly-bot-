'use strict';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, StringSelectMenuBuilder } = require('discord.js');
const embeds = require('../utils/embeds');
const log = require('../utils/logger');
const { UserError } = require('../utils/errors');
const { EPHEMERAL } = require('../utils/discord');
const { bare } = require('../utils/names');
const { assertPermissions, hint } = require('../setup/setup');
const { RULES_TEXT } = require('../setup/templates');

/**
 * Principe : @everyone perd « Voir les salons », le rôle Membre l'obtient. Un arrivant ne voit donc que les
 * deux salons ouverts exprès (règlement et rôles), même si le bot est arrêté, et tout salon créé plus tard
 * est caché d'office. Les salons du staff gardent leurs propres interdictions.
 */
const MEMBER_ROLE = { name: '✅ Membre', color: 0x3ba55d };
const DEFAULT_CHOICES = [['🎮 Gaming', 0x5865f2], ['💬 Discussion', 0xeb459e], ['🎰 Casino', 0xf0b232]];
const RULES_NAMES = ['📜・règlement', 'règles', 'rules'];
const ROLES_NAMES = ['🎭・rôles', 'choisis-ton-rôle', 'choix-des-rôles'];
/** Droits qu'un rôle en libre-service ne doit jamais donner. */
const POWERS = ['Administrator', 'ManageGuild', 'ManageRoles', 'ManageChannels', 'ManageMessages', 'ManageWebhooks', 'ManageNicknames',
  'KickMembers', 'BanMembers', 'ModerateMembers', 'MentionEveryone', 'ViewAuditLog'];
const READ = ['ViewChannel', 'ReadMessageHistory'];
/** Interdits dans les deux salons d'arrivée (les boutons et menus restent utilisables). */
const MUTED = ['SendMessages', 'SendMessagesInThreads', 'CreatePublicThreads', 'CreatePrivateThreads', 'AddReactions', 'UseApplicationCommands'];
const BOT_ACCESS = ['ViewChannel', 'ReadMessageHistory', 'SendMessages', 'EmbedLinks'];
const GONE = new Set([10007, 10013]); // membre parti entre-temps
const running = new Set();

const all = (collection) => [...collection.values()];
const flags = (list, value) => Object.fromEntries(list.map((f) => [f, value]));
const isGated = (guild) => !guild.roles.everyone.permissions.has('ViewChannel');
const powersOf = (role) => POWERS.filter((f) => role.permissions?.has?.(f));
const reachable = (guild, role) => (guild.members.me?.roles?.highest?.position ?? Infinity) > role.position;

/** Refuse un rôle que n'importe quel arrivant ne devrait pas pouvoir prendre, ou que le bot ne peut pas donner. */
function assertChoice(guild, role, cfg, memberRoleId = null) {
  if (role.id === guild.id) throw new UserError('Le rôle @everyone ne peut pas être proposé.');
  if (role.id === memberRoleId) throw new UserError('Ce rôle est celui qui donne l\'accès : il est attribué automatiquement.');
  if (role.managed) throw new UserError(`**${role.name}** est géré par une intégration : je ne peux pas l'attribuer.`);
  const staff = [...cfg.roles.adminRoleIds, ...cfg.roles.modRoleIds, ...cfg.roles.supportRoleIds];
  if (staff.includes(role.id) || powersOf(role).length) throw new UserError(`**${role.name}** donne des droits de staff : n'importe quel nouveau pourrait le prendre. Choisis un autre rôle.`);
  if (!reachable(guild, role)) throw new UserError(`**${role.name}** est au-dessus de mon rôle : monte mon rôle dans Paramètres du serveur → Rôles.`);
}

/** Rôles encore proposables : un rôle supprimé, ou devenu sensible depuis, disparaît du choix. */
async function available(ctx, guild) {
  const [cfg, ids, state] = [await ctx.settings.get(guild.id), await ctx.access.choices(guild.id), await ctx.access.get(guild.id)];
  return ids.map((id) => guild.roles.cache.get(id)).filter((role) => {
    if (!role) return false;
    try { assertChoice(guild, role, cfg, state.member_role_id); return true; } catch { return false; }
  });
}

// ── Messages ──────────────────────────────────────────────────────────────

function rulesPayload(withText) {
  const e = withText
    ? embeds.info('📜 Règlement', `${RULES_TEXT}\n\n**Appuie sur le bouton pour accepter le règlement.**`)
    : embeds.info('✅ Accepte le règlement', 'Lis le règlement de ce salon, puis appuie sur le bouton pour continuer.');
  return { embeds: [e], components: [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('access:accept').setLabel('J\'accepte le règlement').setEmoji('✅').setStyle(ButtonStyle.Success),
  )] };
}

const menuRow = (roles) => new ActionRowBuilder().addComponents(
  new StringSelectMenuBuilder().setCustomId('access:pick').setPlaceholder('Choisis ton rôle').setMinValues(1).setMaxValues(1)
    .addOptions(...roles.map((r) => ({ label: r.name.slice(0, 100), value: r.id }))),
);

function rolesPayload(roles, rulesChannelId) {
  const list = roles.map((r) => `• <@&${r.id}>`).join('\n') || '_Aucun rôle à choisir pour le moment._';
  return {
    embeds: [embeds.info('🎭 Choisis ton rôle', `1. Accepte le règlement dans <#${rulesChannelId}>\n2. Choisis ton rôle ici\n\nLes autres salons s'ouvrent aussitôt.\n\n${list}`)
      .setFooter({ text: 'Tu peux changer de rôle quand tu veux.' })],
    components: roles.length ? [menuRow(roles)] : [],
    allowedMentions: { parse: [] },
  };
}

const fetchMessage = (channel, id) => (id ? channel.messages.fetch(id).catch(() => null) : null);

/** Met à jour le menu publié, ou le republie s'il a été supprimé. */
async function refreshMenu(ctx, guild) {
  const state = await ctx.access.get(guild.id);
  const channel = guild.channels.cache.get(state.roles_channel_id);
  if (!channel) return false;
  const payload = rolesPayload(await available(ctx, guild), state.rules_channel_id);
  const old = await fetchMessage(channel, state.roles_message_id);
  if (old) await old.edit(payload);
  else await ctx.access.save(guild.id, { roles_message_id: (await channel.send(payload)).id });
  return true;
}

// ── Installation ──────────────────────────────────────────────────────────

const overwriteOf = (channel, id) => channel.permissionOverwrites?.cache?.get(id);

/** Salon textuel portant l'un de ces noms, sauf s'il est privé : on n'ouvre jamais un salon du staff. */
function findOpen(guild, names) {
  const wanted = names.map(bare);
  return all(guild.channels.cache).find((c) => c.type === ChannelType.GuildText && wanted.includes(bare(c.name))
    && !overwriteOf(c, guild.id)?.deny?.has?.('ViewChannel')) ?? null;
}

async function ensureMemberRole(ctx, guild, state, offered, reason) {
  const usable = (r) => r && !r.managed && r.id !== guild.id && !offered.has(r.id) && !powersOf(r).length && reachable(guild, r);
  let role = guild.roles.cache.get(state.member_role_id);
  if (!usable(role)) role = all(guild.roles.cache).find((r) => usable(r) && bare(r.name) === bare(MEMBER_ROLE.name));
  if (!role) role = await guild.roles.create({ ...MEMBER_ROLE, permissions: ['ViewChannel'], reason });
  else if (!role.permissions.has('ViewChannel')) await role.setPermissions(role.permissions.add('ViewChannel'), reason);
  await ctx.access.save(guild.id, { member_role_id: role.id });
  return role;
}

async function ensureChannel(guild, { given, savedId, names, topic, parentId, reason }) {
  const me = guild.members.me;
  const mine = (list) => list.filter((f) => me.permissions.has(f)); // Discord refuse de régler un droit que le bot n'a pas
  const found = given ?? guild.channels.cache.get(savedId) ?? findOpen(guild, names);
  if (found) {
    // Le bot d'abord : il doit garder l'accès quoi qu'il arrive ensuite.
    await found.permissionOverwrites.edit(me, flags(mine(BOT_ACCESS), true), { reason });
    await found.permissionOverwrites.edit(guild.roles.everyone, { ...flags(mine(READ), true), ...flags(mine(MUTED), false) }, { reason });
    return { channel: found, isNew: false };
  }
  const channel = await guild.channels.create({
    name: names[0], type: ChannelType.GuildText, topic, reason, ...(parentId ? { parent: parentId } : { position: 0 }),
    permissionOverwrites: [{ id: guild.id, allow: mine(READ), deny: mine(MUTED) }, { id: me.id, allow: mine(BOT_ACCESS) }],
  });
  return { channel, isNew: true };
}

/** Donne le rôle Membre à tous ceux qui voient les salons aujourd'hui : personne ne perd l'accès à l'activation. */
async function keepCurrentMembers(guild, role, reason, onProgress) {
  let members;
  try { members = await guild.members.fetch(); } catch (err) { throw new UserError(`Je n'arrive pas à lire la liste des membres (${err.message}). Aucun salon n'a été caché. Réessaie dans une minute.`); }
  // Un arrivant en attente ne voit pas les salons : relancer la commande ne le fait donc pas entrer.
  const todo = all(members).filter((m) => !m.roles.cache.has(role.id) && m.permissions.has('ViewChannel'));
  let done = 0;
  for (const m of todo) {
    try { await m.roles.add(role.id, reason); done += 1; } catch (err) {
      if (GONE.has(err?.code)) continue;
      throw new UserError(`Impossible de donner **${role.name}** à <@${m.id}> (${hint(err)}). Aucun salon n'a été caché : corrige, puis relance la commande.`);
    }
    if (done % 10 === 0) await onProgress(done, todo.length);
  }
  return done;
}

async function build(ctx, guild, { rulesChannel, rolesChannel, roles, onProgress }) {
  assertPermissions(guild);
  const g = guild.id;
  const reason = '/access setup';
  const cfg = await ctx.settings.get(g);
  let state = await ctx.access.get(g);
  for (const r of roles) assertChoice(guild, r, cfg, state.member_role_id); // avant toute modification

  // 1. Rôles
  const offered = new Set([...roles.map((r) => r.id), ...(await ctx.access.choices(g))]); // un rôle au choix n'ouvre jamais les salons à lui seul
  const memberRole = await ensureMemberRole(ctx, guild, state, offered, reason);
  for (const r of roles) await ctx.access.addChoice(g, r.id);
  if (!(await available(ctx, guild)).length) {
    for (const [name, color] of DEFAULT_CHOICES) {
      const role = await guild.roles.create({ name, color, permissions: [], reason });
      await ctx.access.addChoice(g, role.id);
    }
  }

  // 2. Les deux salons visibles à l'arrivée
  const info = all(guild.channels.cache).find((c) => c.type === ChannelType.GuildCategory && bare(c.name) === 'informations');
  const rules = await ensureChannel(guild, { given: rulesChannel, savedId: state.rules_channel_id, names: RULES_NAMES, topic: 'À lire et à accepter pour entrer.', parentId: info?.id, reason });
  const picker = await ensureChannel(guild, { given: rolesChannel, savedId: state.roles_channel_id, names: ROLES_NAMES, topic: 'Choisis ton rôle pour voir les autres salons.', parentId: rules.channel.parentId ?? info?.id, reason });

  // 3. Le bouton et le menu
  const moved = (id, channel) => id !== channel.id;
  state = await ctx.access.save(g, {
    rules_channel_id: rules.channel.id, roles_channel_id: picker.channel.id,
    ...(moved(state.rules_channel_id, rules.channel) ? { rules_message_id: null } : {}),
    ...(moved(state.roles_channel_id, picker.channel) ? { roles_message_id: null } : {}),
  });
  if (!(await fetchMessage(rules.channel, state.rules_message_id))) {
    const empty = rules.isNew || !(await rules.channel.messages.fetch({ limit: 1 })).size; // un règlement déjà écrit est conservé
    await ctx.access.save(g, { rules_message_id: (await rules.channel.send(rulesPayload(empty))).id });
  }
  await refreshMenu(ctx, guild);

  // 4. Les membres actuels, puis seulement ensuite la fermeture
  const kept = await keepCurrentMembers(guild, memberRole, reason, onProgress);
  if (!isGated(guild)) {
    const { everyone } = guild.roles;
    try { await everyone.setPermissions(everyone.permissions.remove('ViewChannel'), reason); } catch (err) {
      throw new UserError(`Tout est prêt, mais Discord refuse de cacher les salons (${hint(err)}). Si l'« Accueil des nouveaux membres » (Onboarding) de Discord est activé, coupe-le, puis relance la commande.`);
    }
  }
  // Un salon ouvert explicitement à @everyone resterait visible des arrivants.
  const errors = [];
  for (const c of all(guild.channels.cache)) {
    if (c.id === rules.channel.id || c.id === picker.channel.id || !overwriteOf(c, g)?.allow?.has?.('ViewChannel')) continue;
    try { await c.permissionOverwrites.edit(guild.roles.everyone, { ViewChannel: null }, { reason }); } catch (err) { errors.push(`${c.name} reste visible des nouveaux : ${hint(err)}`); }
  }
  return { memberRole, rules: rules.channel, picker: picker.channel, choices: await available(ctx, guild), kept, errors };
}

/** Met tout en place. Relancer la commande complète ou répare, sans doublon. */
async function setup(ctx, guild, { rulesChannel = null, rolesChannel = null, roles = [], onProgress = async () => {} } = {}) {
  if (running.has(guild.id)) throw new UserError('Une installation est déjà en cours sur ce serveur.');
  running.add(guild.id);
  try { return await build(ctx, guild, { rulesChannel, rolesChannel, roles, onProgress }); } catch (err) {
    if (err instanceof UserError) throw err;
    throw new UserError(`Installation interrompue : ${hint(err)}. Corrige, puis relance la commande.`);
  } finally { running.delete(guild.id); }
}

/** Rouvre le serveur à tout le monde (salons et rôles sont conservés). */
async function open(guild) {
  assertPermissions(guild);
  const { everyone } = guild.roles;
  try { await everyone.setPermissions(everyone.permissions.add('ViewChannel'), '/access off'); } catch (err) { throw new UserError(`Impossible de rouvrir les salons : ${hint(err)}.`); }
}

// ── Clics des membres ─────────────────────────────────────────────────────

const isAccessComponent = (i) => typeof i.customId === 'string' && i.customId.startsWith('access:');

async function give(member, roleId, reason) {
  try { await member.roles.add(roleId, reason); } catch (err) {
    log.warn(`Accès : rôle ${roleId} non attribué à ${member.id} (${err.message})`);
    throw new UserError('Je n\'arrive pas à te donner le rôle. Préviens un administrateur : mon rôle doit être au-dessus des rôles à donner.');
  }
}

async function onAccept(ctx, interaction, state) {
  const { guild, member } = interaction;
  await ctx.access.accept(guild.id, member.id);
  if (!isGated(guild) || member.roles.cache.has(state.member_role_id)) return { embeds: [embeds.success('Règlement accepté', 'Merci ! Tu as déjà accès aux salons.')] };
  const choices = await available(ctx, guild);
  // Plus aucun rôle à proposer, ou rôle déjà obtenu : on ne laisse pas le membre bloqué dehors.
  if (!choices.length || choices.some((r) => member.roles.cache.has(r.id))) {
    await give(member, state.member_role_id, 'Règlement accepté');
    return { embeds: [embeds.success('Bienvenue !', 'Les salons sont ouverts.')] };
  }
  return { embeds: [embeds.success('Règlement accepté', `Dernière étape : choisis ton rôle ci-dessous ou dans <#${state.roles_channel_id}>.`)], components: [menuRow(choices)] };
}

async function onPick(ctx, interaction, state) {
  const { guild, member } = interaction;
  const choices = await available(ctx, guild);
  const role = choices.find((r) => r.id === interaction.values?.[0]);
  if (!role) throw new UserError('Ce rôle n\'est plus proposé. Choisis-en un autre.');
  const entering = isGated(guild) && !member.roles.cache.has(state.member_role_id);
  if (entering && !(await ctx.access.hasAccepted(guild.id, member.id, member.joinedTimestamp))) {
    throw new UserError(`Accepte d'abord le règlement dans <#${state.rules_channel_id}>, puis choisis ton rôle.`);
  }
  await give(member, role.id, 'Rôle choisi');
  for (const r of choices) if (r.id !== role.id && member.roles.cache.has(r.id)) await member.roles.remove(r.id, 'Rôle remplacé').catch((err) => log.warn(`Accès : ancien rôle non retiré (${err.message})`));
  if (!entering) return { embeds: [embeds.success('Rôle modifié', `Tu as maintenant le rôle <@&${role.id}>.`)] };
  await give(member, state.member_role_id, 'Règlement accepté et rôle choisi');
  return { embeds: [embeds.success('Bienvenue !', `Tu as le rôle <@&${role.id}> et les salons sont ouverts.`)] };
}

async function handle(interaction, ctx) {
  if (!interaction.inGuild()) throw new UserError('Uniquement sur un serveur.');
  await interaction.deferReply({ flags: EPHEMERAL });
  const state = await ctx.access.get(interaction.guild.id);
  if (isGated(interaction.guild) && !interaction.guild.roles.cache.has(state.member_role_id)) throw new UserError('Le rôle qui ouvre les salons a été supprimé. Demande à un administrateur de relancer `/access setup`.');
  const payload = await (interaction.customId === 'access:accept' ? onAccept : onPick)(ctx, interaction, state);
  return interaction.editReply(payload);
}

/** Un bot ajouté plus tard ne peut pas cliquer : il reçoit l'accès directement, comme avant l'activation. */
async function onBotJoin(ctx, member) {
  if (!member.user?.bot || !isGated(member.guild)) return false;
  const { member_role_id: id } = await ctx.access.get(member.guild.id);
  if (!id || !member.guild.roles.cache.has(id)) return false;
  await member.roles.add(id, 'Bot ajouté au serveur');
  return true;
}

module.exports = { setup, open, handle, isAccessComponent, isGated, available, assertChoice, refreshMenu, onBotJoin, MEMBER_ROLE, DEFAULT_CHOICES };
