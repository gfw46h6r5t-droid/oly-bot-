'use strict';
const embeds = require('../utils/embeds');
const log = require('../utils/logger');
const { duration } = require('../utils/format');

const VARIABLES = {
  welcome: { user: 'Mention du membre', username: 'Pseudo', server: 'Nom du serveur', count: 'Nombre de membres', date: 'Date du jour', accountAge: 'Âge du compte (jours)', inviter: 'Qui l\'a invité', invites: 'Nombre d\'invitations de l\'inviteur' },
  goodbye: { user: 'Mention du membre', username: 'Pseudo', server: 'Nom du serveur', count: 'Nombre de membres', date: 'Date du jour', joined: 'Durée passée sur le serveur' },
};

/** Remplace {variable} (les inconnues restent telles quelles), gère `\n`, neutralise @everyone / @here. */
function render(template, vars) {
  return String(template ?? '')
    .replace(/\\n/g, '\n')
    .replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m))
    .replace(/@(everyone|here)/g, '@​$1')
    .slice(0, 4000);
}

function unknownVariables(kind, template) {
  return [...new Set([...String(template).matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].filter((k) => !(k in VARIABLES[kind]));
}

function variablesOf(kind, member, now = Date.now(), extra = {}) {
  const u = member.user;
  const vars = {
    user: `<@${u.id}>`,
    username: member.displayName ?? u.displayName ?? u.username,
    server: member.guild.name,
    count: member.guild.memberCount ?? member.guild.members?.cache?.size ?? '?',
    date: new Date(now).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }),
  };
  if (kind === 'welcome') vars.accountAge = u.createdTimestamp ? Math.max(0, Math.floor((now - u.createdTimestamp) / 86_400_000)) : '?';
  else vars.joined = member.joinedTimestamp ? duration(Math.max(0, now - member.joinedTimestamp)) : 'un moment';
  if (kind === 'welcome') { vars.inviter = extra.inviter ?? 'un lien inconnu'; vars.invites = extra.invites ?? 0; }
  return vars;
}

/** Message prêt à envoyer (texte simple ou cadre), ou null si rien n'est configuré. */
function buildPayload(kind, cfgBlock, member, now, extra = {}) {
  const text = render(cfgBlock.message, variablesOf(kind, member, now, extra));
  if (!text.trim()) return null;
  if (!cfgBlock.useEmbed) return { content: text.slice(0, 2000), allowedMentions: { users: kind === 'welcome' ? [member.id] : [] } };
  const e = embeds.gold(render(cfgBlock.title, variablesOf(kind, member, now, extra)).slice(0, 256) || undefined, text);
  const avatar = member.user.displayAvatarURL?.({ size: 256 });
  if (avatar) e.setThumbnail(avatar);
  if (cfgBlock.imageUrl) e.setImage(cfgBlock.imageUrl);
  return { embeds: [e], allowedMentions: { users: kind === 'welcome' ? [member.id] : [] } };
}

/** Envoie le message d'arrivée (kind = 'welcome') ou de départ (kind = 'goodbye'). */
async function sendGreeting(ctx, kind, member, extra = {}) {
  const guild = member.guild;
  if (member.user?.bot) return { sent: false, reason: 'bot' };
  const cfg = await ctx.settings.get(guild.id);
  if (cfg.modules.welcome === false) return { sent: false, reason: 'module' };
  const block = cfg[kind];
  if (!block.enabled || !block.channelId) return { sent: false, reason: 'disabled' };
  const result = { sent: false, dm: false };
  const payload = buildPayload(kind, block, member, ctx.now(), extra);
  if (payload) {
    try {
      const channel = await guild.channels.fetch(block.channelId);
      if (!channel?.isTextBased?.()) return { sent: false, reason: 'channel' };
      await channel.send(payload);
      result.sent = true;
    } catch (err) {
      log.warn(`Message de ${kind === 'welcome' ? 'bienvenue' : 'départ'} impossible (salon ${block.channelId}) : ${err.message}`);
      result.reason = 'send-failed';
    }
  }
  if (kind === 'welcome' && block.dmEnabled && block.dmMessage) {
    try { await member.user.send({ content: render(block.dmMessage, variablesOf('welcome', member, ctx.now(), extra)).slice(0, 2000) }); result.dm = true; } catch { /* MP fermés */ }
  }
  return result;
}

module.exports = { VARIABLES, render, unknownVariables, variablesOf, buildPayload, sendGreeting };
