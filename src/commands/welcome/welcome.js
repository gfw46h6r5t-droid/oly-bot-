'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const embeds = require('../../utils/embeds');
const { send, requireAdmin, ephemeral } = require('../../utils/discord');
const { UserError } = require('../../utils/errors');
const g = require('../../greetings/greetings');

const TYPE = (o) => o.setName('type').setDescription('Message concerné').setRequired(true).addChoices({ name: 'Bienvenue (arrivée)', value: 'welcome' }, { name: 'Départ', value: 'goodbye' });
const NAMES = { welcome: 'bienvenue', goodbye: 'départ' };

module.exports = {
  module: 'welcome',
  data: new SlashCommandBuilder().setName('welcome').setDescription('Messages de bienvenue et de départ des membres')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((s) => s.setName('status').setDescription('Configuration actuelle'))
    .addSubcommand((s) => s.setName('channel').setDescription('Choisit le salon du message').addStringOption(TYPE)
      .addChannelOption((o) => o.setName('channel').setDescription('Salon textuel').setRequired(true)))
    .addSubcommand((s) => s.setName('message').setDescription('Personnalise le texte (\\n = retour à la ligne)').addStringOption(TYPE)
      .addStringOption((o) => o.setName('text').setDescription('Variables : {user} {username} {server} {count} {date}…').setRequired(true).setMaxLength(1000)))
    .addSubcommand((s) => s.setName('toggle').setDescription('Active ou désactive le message').addStringOption(TYPE)
      .addBooleanOption((o) => o.setName('enabled').setDescription('Activé').setRequired(true)))
    .addSubcommand((s) => s.setName('style').setDescription('Apparence : cadre (embed), titre, image').addStringOption(TYPE)
      .addBooleanOption((o) => o.setName('embed').setDescription('Afficher dans un cadre').setRequired(false))
      .addStringOption((o) => o.setName('title').setDescription('Titre du cadre').setRequired(false).setMaxLength(100))
      .addStringOption((o) => o.setName('image').setDescription('Image https://… (ou « aucun »)').setRequired(false).setMaxLength(500)))
    .addSubcommand((s) => s.setName('dm').setDescription('Message privé envoyé en plus à l\'arrivée')
      .addBooleanOption((o) => o.setName('enabled').setDescription('Activé').setRequired(true))
      .addStringOption((o) => o.setName('text').setDescription('Texte du message privé').setRequired(false).setMaxLength(1000)))
    .addSubcommand((s) => s.setName('preview').setDescription('Aperçu avec ton profil').addStringOption(TYPE))
    .addSubcommand((s) => s.setName('variables').setDescription('Liste des variables utilisables')),

  async execute(interaction, ctx) {
    await requireAdmin(interaction, ctx);
    const guildId = interaction.guildId;
    const actor = interaction.user.id;
    const o = interaction.options;
    const sub = o.getSubcommand();
    const reply = (e) => send(interaction, ephemeral({ embeds: [e] }));
    const set = (key, v) => ctx.settings.set(guildId, key, v, actor);

    if (sub === 'variables') {
      const fmt = (k) => Object.entries(g.VARIABLES[k]).map(([v, d]) => `\`{${v}}\` — ${d}`).join('\n');
      return reply(embeds.info('Variables', `**Bienvenue**\n${fmt('welcome')}\n\n**Départ**\n${fmt('goodbye')}\n\nExemple : \`Bienvenue {user} ! Tu es le {count}ᵉ membre.\``));
    }
    if (sub === 'status') {
      const cfg = await ctx.settings.get(guildId);
      const line = (k) => `${cfg[k].enabled ? '✅ activé' : '❌ désactivé'} · salon : ${cfg[k].channelId ? `<#${cfg[k].channelId}>` : '⚠️ non défini'} · ${cfg[k].useEmbed ? 'cadre' : 'texte simple'}\n> ${cfg[k].message.slice(0, 200)}`;
      return reply(embeds.info('👋 Bienvenue et départ', `**Bienvenue**\n${line('welcome')}\nMessage privé : ${cfg.welcome.dmEnabled ? '✅' : '❌'}\n\n**Départ**\n${line('goodbye')}`)
        .setFooter({ text: interaction.client?.limited ? '⚠️ Server Members Intent manquant : aucun message ne sera envoyé tant qu\'il n\'est pas activé.' : 'Ultimate Economy' }));
    }
    if (sub === 'dm') {
      await set('welcome.dmEnabled', o.getBoolean('enabled', true) ? 'oui' : 'non');
      const text = o.getString('text');
      if (text) await set('welcome.dmMessage', text);
      return reply(embeds.success('Message privé', o.getBoolean('enabled', true) ? 'Un message privé sera envoyé aux nouveaux membres.' : 'Message privé désactivé.'));
    }

    const kind = o.getString('type', true);
    const name = NAMES[kind];
    if (sub === 'channel') {
      const ch = o.getChannel('channel', true);
      if (!ch.isTextBased?.()) throw new UserError('Choisis un salon textuel.');
      await set(`${kind}.channelId`, ch.id);
      return reply(embeds.success(`Salon de ${name}`, `Le message de ${name} sera publié dans <#${ch.id}>.${(await ctx.settings.get(guildId))[kind].enabled ? '' : `\nIl est encore désactivé : \`/welcome toggle type:${name} enabled:oui\`.`}`));
    }
    if (sub === 'message') {
      const text = o.getString('text', true);
      await set(`${kind}.message`, text);
      const unknown = g.unknownVariables(kind, text);
      return reply(embeds.success(`Message de ${name}`, `Enregistré.${unknown.length ? `\n⚠️ Variables inconnues (affichées telles quelles) : ${unknown.map((v) => `\`{${v}}\``).join(', ')}. Voir \`/welcome variables\`.` : ''}\nTeste-le avec \`/welcome preview\`.`));
    }
    if (sub === 'toggle') {
      const on = o.getBoolean('enabled', true);
      const cfg = (await ctx.settings.get(guildId))[kind];
      if (on && !cfg.channelId) throw new UserError(`Définis d'abord le salon : \`/welcome channel type:${name}\`.`);
      await set(`${kind}.enabled`, on ? 'oui' : 'non');
      return reply(embeds.success(`Message de ${name}`, on ? 'Activé.' : 'Désactivé.'));
    }
    if (sub === 'style') {
      const emb = o.getBoolean('embed'); const title = o.getString('title'); const image = o.getString('image');
      if (emb == null && !title && !image) throw new UserError('Indique `embed`, `title` et/ou `image`.');
      if (emb != null) await set(`${kind}.useEmbed`, emb ? 'oui' : 'non');
      if (title) await set(`${kind}.title`, title);
      if (image) await set(`${kind}.imageUrl`, image);
      return reply(embeds.success(`Apparence du message de ${name}`, 'Enregistré. Teste avec `/welcome preview`.'));
    }
    // preview
    const cfg = await ctx.settings.get(guildId);
    const payload = g.buildPayload(kind, cfg[kind], interaction.member, ctx.now());
    if (!payload) throw new UserError('Le message est vide.');
    return send(interaction, ephemeral({ ...payload, content: payload.content ?? `Aperçu du message de ${name} :` }));
  },
};
