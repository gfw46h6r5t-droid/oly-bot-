'use strict';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType } = require('discord.js');
const embeds = require('../utils/embeds');
const { UserError } = require('../utils/errors');

const TIERS = [[3, '📣 Recruteur', 0x3ba55d], [10, '📣 Ambassadeur', 0x5865f2], [25, '📣 Légende du recrutement', 0xf0b232]];
const BUMPER = ['⏫ Bumpeur', 0xeb459e];

const findRole = (guild, name) => [...guild.roles.cache.values()].find((r) => r.name === name) ?? null;
async function ensureRole(guild, name, color, extra = {}) {
  const found = findRole(guild, name);
  if (found) return { role: found, created: false };
  const role = await guild.roles.create({ name, color, reason: 'Mise en place de la promotion (/promo setup)', ...extra });
  return { role, created: true };
}

/** Lien permanent : réutilise celui enregistré s'il existe encore, sinon en crée un. */
async function ensureInvite(ctx, guild, channel) {
  const cfg = await ctx.settings.get(guild.id);
  if (cfg.promo.inviteCode) {
    const all = await guild.invites.fetch().catch(() => null);
    if (all?.has?.(cfg.promo.inviteCode)) return { code: cfg.promo.inviteCode, created: false };
  }
  const inv = await guild.invites.create(channel, { maxAge: 0, maxUses: 0, unique: true, reason: 'Lien permanent du serveur (/promo setup)' });
  await ctx.settings.set(guild.id, 'promo.inviteCode', inv.code, 'system');
  return { code: inv.code, created: true };
}

function announcement(cfg, code, tiers, bumperId) {
  const sym = cfg.economy.currencySymbol;
  const e = embeds.gold('📣 Invite tes potes, gagne des récompenses !',
    `Chaque ami qui rejoint le serveur avec **ton lien** et reste **${cfg.invites.holdHours} h** te rapporte **${cfg.invites.rewardCoins} ${sym}**.`)
    .addFields(
      { name: '🎁 Rôles à débloquer', value: tiers.length ? tiers.map((t) => `**${t.count}** invitation${t.count > 1 ? 's' : ''} → <@&${t.role_id}>`).join('\n') : 'Bientôt !' },
      { name: '🏆 Chaque dimanche', value: `Le meilleur inviteur de la semaine gagne **${cfg.promo.weeklyPrize} ${sym}**.` },
      { name: '❓ Comment faire', value: 'Appui long (ou clic droit) sur le serveur → **Inviter des amis** → partage **ton** lien.\nTon score : `/invites info` · Classement : `/invites top`' },
    );
  if (code) e.addFields({ name: '🔗 Lien du serveur', value: `https://discord.gg/${code}` });
  e.setFooter({ text: 'Les comptes de moins de 7 jours et les départs rapides ne comptent pas.' });
  const row = new ActionRowBuilder();
  if (bumperId) row.addComponents(new ButtonBuilder().setCustomId('promo:bumper').setLabel('Être prévenu des bumps').setEmoji('🔔').setStyle(ButtonStyle.Secondary));
  return { embeds: [e], components: row.components.length ? [row] : [] };
}

/**
 * Met en place toute la promotion en une fois. Chaque étape est indépendante :
 * une permission manquante n'empêche pas les autres. Retourne le compte rendu.
 */
async function setup(ctx, guild, channel, { ping = false, actorId = 'system' } = {}) {
  const report = [];
  const step = async (label, fn) => {
    try { report.push(`✅ ${label}${(await fn()) ?? ''}`); } catch (err) { report.push(`⚠️ ${label} : ${err instanceof UserError ? err.message : permissionHint(err)}`); }
  };
  const g = guild.id;
  let code = null;
  let bumperId = null;
  await step('Lien d\'invitation permanent', async () => {
    const r = await ensureInvite(ctx, guild, channel);
    code = r.code;
    return ` : https://discord.gg/${r.code}${r.created ? ' (créé)' : ' (déjà existant)'}`;
  });
  await step('Rôles de récompense', async () => {
    const existing = await ctx.growth.listRewards(g);
    if (existing.length) return ` : ${existing.length} palier(s) déjà configuré(s), conservés`;
    const made = [];
    for (const [count, name, color] of TIERS) {
      const { role, created } = await ensureRole(guild, name, color);
      await ctx.growth.addReward(g, count, role.id);
      made.push(`${count} → ${name}${created ? '' : ' (existant)'}`);
    }
    return ` : ${made.join(', ')}`;
  });
  await step('Rôle « Bumpeur » pour les rappels Disboard', async () => {
    const { role, created } = await ensureRole(guild, BUMPER[0], BUMPER[1], { mentionable: true });
    bumperId = role.id;
    const cur = (await ctx.settings.get(g)).bump.reminderRoleId;
    if (!cur) await ctx.settings.set(g, 'bump.reminderRoleId', role.id, actorId);
    return created ? ' (créé)' : ' (déjà existant)';
  });
  await step('Message de bienvenue avec l\'inviteur', async () => {
    const w = (await ctx.settings.get(g)).welcome;
    if (w.message.includes('{inviter}')) return ' : déjà présent';
    await ctx.settings.set(g, 'welcome.message', `${w.message}\nInvité par {inviter}.`.slice(0, 1000), actorId);
    return w.enabled ? '' : ' (messages de bienvenue encore désactivés : `/welcome toggle`)';
  });
  await step('Classement des inviteurs chaque dimanche à 18 h', async () => {
    const cfg = await ctx.settings.get(g);
    if (!cfg.promo.weeklyChannelId) await ctx.settings.set(g, 'promo.weeklyChannelId', channel.id, actorId);
    if (!cfg.promo.weeklyEnabled) await ctx.settings.set(g, 'promo.weeklyEnabled', 'oui', actorId);
    return ` dans <#${cfg.promo.weeklyChannelId ?? channel.id}>`;
  });
  await step('Annonce « invite tes potes »', async () => {
    const cfg = await ctx.settings.get(g);
    const payload = announcement(cfg, code, await ctx.growth.listRewards(g), bumperId);
    const msg = await channel.send({ ...(ping ? { content: '@everyone' } : {}), ...payload, allowedMentions: { parse: ping ? ['everyone'] : [] } });
    await msg?.pin?.().catch(() => {});
    return ` publiée dans <#${channel.id}>`;
  });
  return { report, code };
}

function permissionHint(err) {
  const c = err?.code ?? err?.rawError?.code;
  if (c === 50013) return 'permission manquante (donne au rôle du bot « Créer une invitation », « Gérer les rôles » et place-le au-dessus des rôles à créer)';
  return err?.message ?? 'erreur inconnue';
}

/** Bouton « Être prévenu des bumps » : ajoute ou retire le rôle. */
async function toggleBumper(ctx, interaction) {
  const id = (await ctx.settings.get(interaction.guildId)).bump.reminderRoleId;
  if (!id) throw new UserError('Le rôle des rappels de bump n\'est pas configuré.');
  const has = interaction.member.roles.cache.has(id);
  try {
    if (has) await interaction.member.roles.remove(id, 'Rappels de bump désactivés');
    else await interaction.member.roles.add(id, 'Rappels de bump activés');
  } catch (err) { throw new UserError(permissionHint(err)); }
  return interaction.reply({ embeds: [embeds.success(has ? 'Rappels désactivés' : 'Rappels activés', has ? 'Tu ne seras plus mentionné pour les bumps.' : 'Tu seras mentionné quand le serveur peut être bumpé. Merci ! ⏫')], flags: 64 });
}

const isPromoComponent = (i) => i.customId === 'promo:bumper' && i.isButton?.();

module.exports = { setup, ensureInvite, announcement, toggleBumper, isPromoComponent, TIERS, BUMPER, ChannelType };
