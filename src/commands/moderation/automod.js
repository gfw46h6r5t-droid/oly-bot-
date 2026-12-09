'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const embeds = require('../../utils/embeds');
const { send, requireAdmin, ephemeral } = require('../../utils/discord');
const { UserError } = require('../../utils/errors');
const { RULES, RULE_LABELS } = require('../../moderation/automod');

const ACTIONS = [['Signaler seulement', 'report'], ['Supprimer', 'delete'], ['Supprimer + avertir', 'warn'], ['Supprimer + sourdine', 'timeout'], ['Supprimer + bannir', 'ban']];

module.exports = {
  data: new SlashCommandBuilder().setName('automod').setDescription('Configure la modération automatique')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((s) => s.setName('status').setDescription('État des règles et des protections'))
    .addSubcommand((s) => s.setName('toggle').setDescription('Active ou désactive tout l\'AutoMod')
      .addBooleanOption((o) => o.setName('enabled').setDescription('Activé').setRequired(true)))
    .addSubcommand((s) => s.setName('rule').setDescription('Règle une règle (activation, action)')
      .addStringOption((o) => o.setName('rule').setDescription('Règle').setRequired(true).addChoices(...RULES.map((r) => ({ name: RULE_LABELS[r], value: r }))))
      .addBooleanOption((o) => o.setName('enabled').setDescription('Activée').setRequired(false))
      .addStringOption((o) => o.setName('action').setDescription('Action en cas d\'infraction').setRequired(false).addChoices(...ACTIONS.map(([name, value]) => ({ name, value })))))
    .addSubcommand((s) => s.setName('word-add').setDescription('Ajoute un mot interdit')
      .addStringOption((o) => o.setName('word').setDescription('Mot ou expression').setRequired(true).setMaxLength(60)))
    .addSubcommand((s) => s.setName('word-remove').setDescription('Retire un mot interdit')
      .addStringOption((o) => o.setName('word').setDescription('Mot ou expression').setRequired(true).setMaxLength(60)))
    .addSubcommand((s) => s.setName('word-list').setDescription('Liste les mots interdits'))
    .addSubcommand((s) => s.setName('domain').setDescription('Autorise ou retire un domaine (liens)')
      .addStringOption((o) => o.setName('action').setDescription('Action').setRequired(true).addChoices({ name: 'Autoriser', value: 'add' }, { name: 'Retirer', value: 'remove' }))
      .addStringOption((o) => o.setName('domain').setDescription('Ex. youtube.com').setRequired(true).setMaxLength(60)))
    .addSubcommand((s) => s.setName('exempt-role').setDescription('Exempte un rôle de l\'AutoMod')
      .addStringOption((o) => o.setName('action').setDescription('Action').setRequired(true).addChoices({ name: 'Exempter', value: 'add' }, { name: 'Retirer', value: 'remove' }))
      .addRoleOption((o) => o.setName('role').setDescription('Rôle').setRequired(true)))
    .addSubcommand((s) => s.setName('exempt-channel').setDescription('Exempte un salon de l\'AutoMod')
      .addStringOption((o) => o.setName('action').setDescription('Action').setRequired(true).addChoices({ name: 'Exempter', value: 'add' }, { name: 'Retirer', value: 'remove' }))
      .addChannelOption((o) => o.setName('channel').setDescription('Salon').setRequired(true)))
    .addSubcommand((s) => s.setName('log-channel').setDescription('Salon des logs de modération')
      .addChannelOption((o) => o.setName('channel').setDescription('Salon textuel').setRequired(true))),

  async execute(interaction, ctx) {
    await requireAdmin(interaction, ctx);
    const g = interaction.guildId;
    const actor = interaction.user.id;
    const sub = interaction.options.getSubcommand();
    const cfg = await ctx.settings.get(g);
    const a = cfg.automod;
    const ok = (t, d) => send(interaction, ephemeral({ embeds: [embeds.success(t, d)] }));
    const edit = async (key, list, fn) => { const next = fn([...list]); await ctx.settings.set(g, key, next.length ? next.join(',') : 'aucun', actor); return next; };

    if (sub === 'status') {
      const actionName = Object.fromEntries(ACTIONS.map(([n, v]) => [v, n]));
      const e = embeds.info('🛡️ Modération automatique', a.enabled ? 'AutoMod **activé**.' : '⚠️ AutoMod **désactivé** (aucune règle ne s\'applique).')
        .addFields({ name: 'Règles', value: RULES.map((r) => `${a.rules[r].enabled ? '✅' : '❌'} **${RULE_LABELS[r]}** — ${actionName[a.rules[r].action]}`).join('\n') },
          { name: 'Protections', value: `${cfg.moderation.antiraidEnabled ? '✅' : '❌'} Anti-raid (${cfg.moderation.raidJoinThreshold} arrivées / ${cfg.moderation.raidWindowSec} s)\n${cfg.moderation.antinukeEnabled ? '✅' : '❌'} Anti-suppression de salons/rôles (${cfg.moderation.nukeLimit} / ${cfg.moderation.nukeWindowSec} s)\n${cfg.moderation.minAccountAgeDays > 0 ? '✅' : '❌'} Comptes récents (< ${cfg.moderation.minAccountAgeDays} j)` },
          { name: 'Avertissements', value: `Validité ${cfg.moderation.warnExpireDays} j · sourdine à ${cfg.moderation.warnTimeoutAt || '—'} · expulsion à ${cfg.moderation.warnKickAt || '—'} · ban à ${cfg.moderation.warnBanAt || '—'}` },
          { name: 'Réglages', value: `Mots interdits : ${a.bannedWords.length} · domaines autorisés : ${a.allowedDomains.length} · rôles exemptés : ${a.exemptRoleIds.length} · salons exemptés : ${a.exemptChannelIds.length}\nLogs : ${cfg.channels.modLogChannelId ?? cfg.channels.logChannelId ? `<#${cfg.channels.modLogChannelId ?? cfg.channels.logChannelId}>` : '⚠️ aucun salon défini (`/automod log-channel`)'}` });
      if (interaction.client?.limited) e.addFields({ name: '⚠️ Intents privilégiés manquants', value: 'Active **Server Members Intent** et **Message Content Intent** dans le portail développeur Discord (onglet Bot), puis redémarre le bot : sans eux, l\'AutoMod ne lit pas les messages et l\'anti-raid ne voit pas les arrivées.' });
      return send(interaction, ephemeral({ embeds: [e] }));
    }
    if (sub === 'toggle') {
      const on = interaction.options.getBoolean('enabled', true);
      await ctx.settings.set(g, 'automod.enabled', on ? 'oui' : 'non', actor);
      return ok('AutoMod', on ? 'AutoMod activé.' : 'AutoMod désactivé.');
    }
    if (sub === 'rule') {
      const rule = interaction.options.getString('rule', true);
      const en = interaction.options.getBoolean('enabled');
      const act = interaction.options.getString('action');
      if (en == null && !act) throw new UserError('Indique `enabled` et/ou `action`.');
      if (en != null) await ctx.settings.set(g, `automod.rules.${rule}.enabled`, en ? 'oui' : 'non', actor);
      if (act) await ctx.settings.set(g, `automod.rules.${rule}.action`, act, actor);
      const now = (await ctx.settings.get(g)).automod.rules[rule];
      return ok(RULE_LABELS[rule], `${now.enabled ? '✅ activée' : '❌ désactivée'} · action : **${ACTIONS.find(([, v]) => v === now.action)[0]}**.`);
    }
    if (sub === 'word-add' || sub === 'word-remove') {
      const w = interaction.options.getString('word', true).trim().toLowerCase();
      if (/[,;\n]/.test(w)) throw new UserError('Un seul mot ou expression à la fois (sans virgule).');
      const next = await edit('automod.bannedWords', a.bannedWords, (l) => (sub === 'word-add' ? [...new Set([...l, w])] : l.filter((x) => x !== w)));
      return ok('Mots interdits', `${sub === 'word-add' ? 'Ajouté' : 'Retiré'} : « ${w} ». ${next.length} mot(s) au total.`);
    }
    if (sub === 'word-list') {
      return send(interaction, ephemeral({ embeds: [embeds.info('Mots interdits', a.bannedWords.length ? a.bannedWords.map((w) => `\`${w}\``).join(', ') : 'Aucun mot personnalisé. (Les insultes courantes sont gérées par la règle « Insultes ».)')] }));
    }
    if (sub === 'domain') {
      const d = interaction.options.getString('domain', true).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '');
      if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(d)) throw new UserError('Domaine invalide (ex. youtube.com).');
      const add = interaction.options.getString('action', true) === 'add';
      const next = await edit('automod.allowedDomains', a.allowedDomains, (l) => (add ? [...new Set([...l, d])] : l.filter((x) => x !== d)));
      return ok('Domaines autorisés', `${add ? 'Autorisé' : 'Retiré'} : ${d}. ${next.length} domaine(s).`);
    }
    if (sub === 'exempt-role' || sub === 'exempt-channel') {
      const role = sub === 'exempt-role';
      const id = (role ? interaction.options.getRole('role', true) : interaction.options.getChannel('channel', true)).id;
      const add = interaction.options.getString('action', true) === 'add';
      const key = role ? 'automod.exemptRoleIds' : 'automod.exemptChannelIds';
      const next = await edit(key, role ? a.exemptRoleIds : a.exemptChannelIds, (l) => (add ? [...new Set([...l, id])] : l.filter((x) => x !== id)));
      return ok('Exemptions', `${add ? 'Exempté' : 'Exemption retirée'} : ${role ? `<@&${id}>` : `<#${id}>`}. ${next.length} au total.`);
    }
    const ch = interaction.options.getChannel('channel', true);
    if (!ch.isTextBased?.()) throw new UserError('Choisis un salon textuel.');
    await ctx.settings.set(g, 'channels.modLogChannelId', ch.id, actor);
    return ok('Logs de modération', `Les sanctions seront publiées dans <#${ch.id}>.`);
  },
};
