'use strict';
const { SlashCommandBuilder, PermissionFlagsBits, ChannelType } = require('discord.js');
const embeds = require('../../utils/embeds');
const { send, requireAdmin, ephemeral } = require('../../utils/discord');
const { UserError } = require('../../utils/errors');
const { confirm } = require('../../utils/confirm');
const promo = require('../../growth/promo');
const { postWeekly } = require('../../growth/tracker');

module.exports = {
  module: 'invites',
  data: new SlashCommandBuilder().setName('promo').setDescription('Promotion du serveur (administrateurs)')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((s) => s.setName('setup').setDescription('Met en place toute la promotion en une fois')
      .addChannelOption((o) => o.setName('channel').setDescription('Salon de l\'annonce (ex. #annonces)').setRequired(true).addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
      .addBooleanOption((o) => o.setName('ping').setDescription('Mentionner @everyone dans l\'annonce').setRequired(false)))
    .addSubcommand((s) => s.setName('link').setDescription('Affiche (ou crée) le lien d\'invitation permanent'))
    .addSubcommand((s) => s.setName('weekly').setDescription('Publie maintenant le classement des inviteurs de la semaine (sans prix)')),

  async execute(interaction, ctx) {
    await requireAdmin(interaction, ctx);
    const guild = interaction.guild;
    const sub = interaction.options.getSubcommand();
    if (sub === 'link') {
      const ch = interaction.channel;
      const r = await promo.ensureInvite(ctx, guild, ch).catch((err) => { throw new UserError(err?.code === 50013 ? 'Il me manque la permission « Créer une invitation ».' : err.message); });
      return send(interaction, ephemeral({ embeds: [embeds.success('🔗 Lien permanent', `https://discord.gg/${r.code}\nIl n'expire jamais et n'a pas de limite d'utilisations. Mets-le partout : annuaires, bio TikTok, Instagram…`)] }));
    }
    if (sub === 'weekly') {
      const cfg = await ctx.settings.get(interaction.guildId);
      if (!cfg.promo.weeklyChannelId) throw new UserError('Choisis d\'abord le salon : `/promo setup` ou `/panel` → Invitations et bump.');
      await postWeekly(ctx, guild, { ...cfg, promo: { ...cfg.promo, weeklyPrize: 0 } });
      return send(interaction, ephemeral({ embeds: [embeds.success('Classement publié', `Dans <#${cfg.promo.weeklyChannelId}>. Le prix n'est versé que lors de la publication automatique du dimanche.`)] }));
    }
    const channel = interaction.options.getChannel('channel', true);
    const ping = interaction.options.getBoolean('ping') === true;
    const ok = await confirm(interaction, embeds.warn('Mettre en place la promotion ?', [
      'Je vais :',
      '• créer un **lien d\'invitation permanent** (ou réutiliser le mien) ;',
      '• créer les rôles **Recruteur** (3 invitations), **Ambassadeur** (10) et **Légende du recrutement** (25), s\'il n\'y a pas encore de paliers ;',
      '• créer le rôle **Bumpeur**, mentionné par les rappels Disboard ;',
      '• ajouter « Invité par {inviter} » au message de bienvenue ;',
      `• publier chaque dimanche à 18 h le classement des inviteurs dans <#${channel.id}> ;`,
      `• poster et épingler l'annonce « invite tes potes » dans <#${channel.id}>${ping ? ' avec @everyone' : ''}.`,
    ].join('\n')), { label: 'Tout mettre en place' });
    if (!ok) return undefined;
    const { report } = await promo.setup(ctx, guild, channel, { ping, actorId: interaction.user.id });
    await ctx.audit.log(interaction.guildId, interaction.user.id, 'promo_setup', { channelId: channel.id });
    return send(interaction, { embeds: [embeds.info('📣 Promotion en place', report.join('\n').slice(0, 4000))], components: [] });
  },
};
