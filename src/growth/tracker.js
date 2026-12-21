'use strict';
const log = require('../utils/logger');
const embeds = require('../utils/embeds');
const { KeyedLock } = require('../utils/mutex');

const DISBOARD_ID = '302050872383242240';
const BUMP_OK = /bump (done|effectué|effectue)|:thumbsup:|👍/i;

/** Cache des invitations par serveur : code → { uses, inviterId }. */
const cache = new Map();
const vanity = new Map();
const noAccess = new Set();
const locks = new KeyedLock();
const PARIS = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', weekday: 'short', hour: '2-digit', hour12: false });
const { dayKey } = require('../stats/stats');

/** Dimanche à partir de 18 h (heure de Paris) → clé de la semaine, sinon null. */
function weeklySlot(now) {
  const parts = Object.fromEntries(PARIS.formatToParts(new Date(now)).map((p) => [p.type, p.value]));
  return parts.weekday === 'Sun' && Number(parts.hour) >= 18 ? dayKey(now) : null;
}

/** Publie le classement hebdomadaire des inviteurs et récompense le premier. */
async function postWeekly(ctx, guild, cfg) {
  const ch = await guild.channels.fetch(cfg.promo.weeklyChannelId).catch(() => null);
  if (!ch) return false;
  const rows = await ctx.growth.weeklyTop(guild.id, 5);
  const medals = ['🥇', '🥈', '🥉', '4.', '5.'];
  const sym = cfg.economy.currencySymbol;
  let prize = '';
  if (rows.length && cfg.promo.weeklyPrize > 0) {
    await ctx.accounts.adjust(guild.id, rows[0].id, { wallet: cfg.promo.weeklyPrize }, { type: 'weekly_invites_prize', note: 'Meilleur inviteur de la semaine' });
    prize = `\n\n🏆 <@${rows[0].id}> remporte **${cfg.promo.weeklyPrize} ${sym}** !`;
  }
  const link = cfg.promo.inviteCode ? `\n\n👉 Ton lien perso : clic droit sur le serveur → **Inviter des amis**. Lien du serveur : https://discord.gg/${cfg.promo.inviteCode}` : '';
  const body = rows.length
    ? `${rows.map((r, i) => `${medals[i]} <@${r.id}> — **${r.n}** invitation${r.n > 1 ? 's' : ''}`).join('\n')}${prize}`
    : 'Personne n\'a invité de nouveau membre cette semaine… La place de numéro 1 est libre ! 👀';
  await ch.send({ embeds: [embeds.gold('📣 Meilleurs inviteurs de la semaine', `${body}${link}\n\nChaque ami qui reste 24 h te rapporte **${cfg.invites.rewardCoins} ${sym}**. Score : \`/invites info\``)], allowedMentions: { users: rows.slice(0, 1).map((r) => r.id) } });
  return true;
}


async function snapshot(guild) {
  const invites = await guild.invites.fetch();
  const map = new Map();
  for (const inv of invites.values()) map.set(inv.code, { uses: inv.uses ?? 0, inviterId: inv.inviter?.id ?? inv.inviterId ?? null });
  return map;
}

/** Charge les invitations d'un serveur (permission « Gérer le serveur » nécessaire). */
async function loadGuild(guild) {
  try {
    cache.set(guild.id, await snapshot(guild));
    noAccess.delete(guild.id);
    if (guild.vanityURLCode) {
      const v = await guild.fetchVanityData().catch(() => null);
      if (v) vanity.set(guild.id, v.uses ?? 0);
    }
    return true;
  } catch (err) {
    if (!noAccess.has(guild.id)) log.warn(`Invitations : lecture impossible sur « ${guild.name} » (permission « Gérer le serveur » manquante ?) — ${err.message}`);
    noAccess.add(guild.id);
    return false;
  }
}

async function loadAll(client) {
  let ok = 0;
  for (const g of client.guilds.cache.values()) if (await loadGuild(g)) ok += 1;
  return ok;
}

function onInviteCreate(invite) {
  const m = cache.get(invite.guild?.id);
  if (m) m.set(invite.code, { uses: invite.uses ?? 0, inviterId: invite.inviter?.id ?? invite.inviterId ?? null });
}
function onInviteDelete(invite) {
  // On garde l'entrée : une invitation à usage unique disparaît justement quand elle est utilisée.
  const m = cache.get(invite.guild?.id);
  const e = m?.get(invite.code);
  if (e) e.deleted = true;
}

/** Retrouve l'invitation utilisée en comparant les compteurs avant / après l'arrivée. */
async function resolveInviter(guild) {
  return locks.run(`inv:${guild.id}`, async () => {
    const before = cache.get(guild.id);
    let after;
    try { after = await snapshot(guild); } catch { return { inviterId: null, code: null, reason: 'access' }; }
    cache.set(guild.id, after);
    if (!before) return { inviterId: null, code: null, reason: 'nocache' };
    const used = [...after.entries()].filter(([code, a]) => a.uses > (before.get(code)?.uses ?? 0));
    if (used.length === 1) return { inviterId: used[0][1].inviterId, code: used[0][0] };
    if (!used.length) {
      // Invitation à usage limité supprimée juste après son utilisation.
      const gone = [...before.entries()].filter(([code, b]) => !after.has(code) && b.deleted);
      if (gone.length === 1) return { inviterId: gone[0][1].inviterId, code: gone[0][0] };
      if (guild.vanityURLCode) {
        const v = await guild.fetchVanityData().catch(() => null);
        if (v && v.uses > (vanity.get(guild.id) ?? 0)) { vanity.set(guild.id, v.uses); return { inviterId: null, code: 'vanity' }; }
      }
    }
    return { inviterId: null, code: null, reason: used.length ? 'ambiguous' : 'unknown' };
  });
}

/** Arrivée d'un membre : enregistre l'inviteur et l'annonce. Retourne les variables pour le message de bienvenue. */
async function onJoin(ctx, member) {
  const guild = member.guild;
  const cfg = await ctx.settings.get(guild.id);
  if (member.user?.bot || cfg.modules.invites === false) return null;
  const found = await resolveInviter(guild);
  const rec = await ctx.growth.recordJoin(guild.id, { userId: member.id, inviterId: found.inviterId, code: found.code, accountCreatedAt: member.user?.createdTimestamp ?? 0 });
  const counts = rec.inviterId ? await ctx.growth.counts(guild.id, rec.inviterId) : null;
  const inviterText = rec.inviterId ? `<@${rec.inviterId}>` : found.code === 'vanity' ? 'le lien personnalisé' : 'un lien inconnu';
  if (cfg.invites.logChannelId) {
    const ch = await guild.channels.fetch(cfg.invites.logChannelId).catch(() => null);
    const flag = rec.fake ? ' ⚠️ compte récent (non comptée)' : rec.rejoin ? ' ↩️ retour (non comptée)' : '';
    await ch?.send({ content: `📥 <@${member.id}> a rejoint, invité par ${inviterText}${counts ? ` (**${counts.total}** invitation${counts.total > 1 ? 's' : ''})` : ''}.${flag}`, allowedMentions: { parse: [] } }).catch(() => {});
  }
  return { inviter: inviterText, invites: counts?.total ?? 0, ...rec };
}

async function onLeave(ctx, member) {
  const cfg = await ctx.settings.get(member.guild.id);
  if (member.user?.bot || cfg.modules.invites === false) return null;
  const r = await ctx.growth.recordLeave(member.guild.id, member.id);
  if (r?.inviterId && cfg.invites.logChannelId) {
    const ch = await member.guild.channels.fetch(cfg.invites.logChannelId).catch(() => null);
    await ch?.send({ content: `📤 ${member.user?.username ?? member.id} est parti (invité par <@${r.inviterId}>).`, allowedMentions: { parse: [] } }).catch(() => {});
  }
  return r;
}

/** Message de Disboard confirmant un bump : enregistre, récompense, programme le rappel. */
async function onMessage(ctx, message) {
  if (!message.guild || message.author?.id !== DISBOARD_ID) return null;
  const text = `${message.content ?? ''} ${(message.embeds ?? []).map((e) => `${e.title ?? e.data?.title ?? ''} ${e.description ?? e.data?.description ?? ''}`).join(' ')}`;
  if (!BUMP_OK.test(text)) return null;
  const cfg = await ctx.settings.get(message.guild.id);
  if (cfg.modules.invites === false || !cfg.bump.enabled) return null;
  const userId = message.interactionMetadata?.user?.id ?? message.interaction?.user?.id ?? null;
  const r = await ctx.growth.recordBump(message.guild.id, userId, message.channelId);
  const thanks = `${userId ? `Merci <@${userId}> pour le bump ! ` : 'Merci pour le bump ! '}${r.coins ? `+${r.coins} ${cfg.economy.currencySymbol} ` : ''}Prochain bump <t:${Math.ceil(r.nextAt / 1000)}:R>.`;
  await message.channel.send({ embeds: [embeds.success('⏫ Bump enregistré', thanks)], allowedMentions: { parse: [] } }).catch(() => {});
  return r;
}

/** Tâche de fond (chaque minute) : récompenses d'invitations validées, rappels de bump. */
async function tick(ctx, client) {
  for (const guild of client.guilds.cache.values()) {
    try {
      const cfg = await ctx.settings.get(guild.id);
      if (cfg.modules.invites === false) continue;
      const week = weeklySlot(ctx.now());
      if (week && cfg.promo.weeklyEnabled && cfg.promo.weeklyChannelId && await ctx.growth.claimWeek(guild.id, week)) {
        await postWeekly(ctx, guild, cfg).catch((e) => log.warn(`Classement hebdomadaire : ${e.message}`));
      }
      const paid = await ctx.growth.payDue(guild.id);
      for (const p of paid) {
        const counts = await ctx.growth.counts(guild.id, p.inviterId);
        const roles = await ctx.growth.rolesFor(guild.id, counts.total);
        const member = await guild.members.fetch(p.inviterId).catch(() => null);
        const added = [];
        for (const r of roles) {
          if (member && !member.roles.cache.has(r)) { try { await member.roles.add(r, `${counts.total} invitations`); added.push(r); } catch (e) { log.warn(`Invitations : rôle ${r} non attribué (${e.message})`); } }
        }
        if (member && cfg.invites.dmInviter) {
          await member.send({ embeds: [embeds.success(`📣 Invitation validée sur ${guild.name}`, `<@${p.userId}> est resté sur le serveur : ${p.coins ? `+${p.coins} ${cfg.economy.currencySymbol}. ` : ''}Tu as maintenant **${counts.total}** invitation${counts.total > 1 ? 's' : ''}.${added.length ? `\nNouveau rôle : ${added.map((id) => guild.roles.cache.get(id)?.name ?? 'rôle').join(', ')}` : ''}`)] }).catch(() => {});
        }
      }
    } catch (err) { log.warn(`Invitations : récompenses en erreur (${err.message})`); }
  }
  try {
    for (const b of await ctx.growth.dueBumps()) {
      const guild = client.guilds.cache.get(b.guild_id);
      if (!guild) continue;
      const cfg = await ctx.settings.get(guild.id);
      if (cfg.modules.invites === false || !cfg.bump.enabled) continue;
      const ch = await guild.channels.fetch(b.channel_id).catch(() => null);
      const role = cfg.bump.reminderRoleId;
      await ch?.send({ content: `${role ? `<@&${role}> ` : ''}${cfg.bump.reminderMessage}`, allowedMentions: { roles: role ? [role] : [] } }).catch(() => {});
    }
  } catch (err) { log.warn(`Bump : rappel en erreur (${err.message})`); }
}

module.exports = { weeklySlot, postWeekly, loadGuild, loadAll, onInviteCreate, onInviteDelete, resolveInviter, onJoin, onLeave, onMessage, tick, DISBOARD_ID, _cache: cache };
