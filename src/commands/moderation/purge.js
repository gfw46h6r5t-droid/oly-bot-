'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const embeds = require('../../utils/embeds');
const { send, ephemeral } = require('../../utils/discord');
const { UserError } = require('../../utils/errors');
const { requireMod } = require('../../moderation/actions');
const { discord, logAction } = require('./_helpers');

const FILTERS = {
  bots: (m) => m.author?.bot,
  links: (m) => /https?:\/\/|discord\.gg\//i.test(m.content ?? ''),
  attachments: (m) => (m.attachments?.size ?? 0) > 0,
  embeds: (m) => (m.embeds?.length ?? 0) > 0,
};

module.exports = {
  data: new SlashCommandBuilder().setName('purge').setDescription('Supprime des messages ciblés (membre, bots, liens, texte…)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addIntegerOption((o) => o.setName('amount').setDescription('Nombre de messages à analyser (1-100)').setRequired(true).setMinValue(1).setMaxValue(100))
    .addUserOption((o) => o.setName('user').setDescription('Seulement les messages de ce membre').setRequired(false))
    .addStringOption((o) => o.setName('filter').setDescription('Seulement ce type de messages').setRequired(false)
      .addChoices({ name: 'Bots', value: 'bots' }, { name: 'Contenant un lien', value: 'links' }, { name: 'Avec pièce jointe', value: 'attachments' }, { name: 'Avec embed', value: 'embeds' }))
    .addStringOption((o) => o.setName('text').setDescription('Seulement les messages contenant ce texte').setRequired(false).setMaxLength(100)),
  async execute(interaction, ctx) {
    await requireMod(interaction, ctx, PermissionFlagsBits.ManageMessages);
    const amount = interaction.options.getInteger('amount', true);
    const user = interaction.options.getUser('user');
    const filter = interaction.options.getString('filter');
    const text = interaction.options.getString('text')?.toLowerCase();
    if (!user && !filter && !text) throw new UserError('Choisis au moins un critère (membre, type ou texte). Pour tout supprimer, utilise `/clear`.');
    await interaction.deferReply?.({ flags: ephemeral({}).flags });
    const fetched = await discord(() => interaction.channel.messages.fetch({ limit: amount }));
    const targets = [...fetched.values()].filter((m) => (!user || m.author?.id === user.id) && (!filter || FILTERS[filter](m)) && (!text || (m.content ?? '').toLowerCase().includes(text)));
    const deleted = targets.length ? await discord(() => interaction.channel.bulkDelete(targets, true)) : { size: 0 };
    await logAction(interaction, ctx, '🧹 Purge ciblée', `${deleted.size} message(s) supprimé(s) dans <#${interaction.channelId ?? interaction.channel.id}> (${[user && `<@${user.id}>`, filter, text && `« ${text} »`].filter(Boolean).join(', ')}).`);
    await send(interaction, { embeds: [embeds.success('Purge terminée', `${deleted.size} message(s) supprimé(s) sur ${fetched.size} analysé(s).`)] });
  },
};
