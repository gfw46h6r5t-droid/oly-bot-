'use strict';
/**
 * Si discord.js n'est pas installé (sandbox sans réseau), on injecte un faux module qui
 * enregistre la structure des commandes pour valider les contraintes de l'API Discord.
 * Si discord.js est installé, le vrai module est utilisé et ce stub ne fait rien.
 */
const Module = require('node:module');

// Les tests existants vérifient les réponses texte : les images sont activées explicitement dans tests/render.test.js.
if (process.env.DISABLE_IMAGES === undefined) process.env.DISABLE_IMAGES = '1';

let real = true;
try { require.resolve('discord.js'); } catch { real = false; }
if (!real) {
  const T = { sub: 1, group: 2, string: 3, integer: 4, boolean: 5, user: 6, channel: 7, role: 8, mentionable: 9, number: 10 };
  class Builder {
    constructor(type) { this.json = { type, name: '', description: '', required: false }; }
    get name() { return this.json.name; }
    setName(n) { this.json.name = n; return this; }
    setDescription(d) { this.json.description = d; return this; }
    setRequired(r) { this.json.required = r; return this; }
    addChoices(...c) { this.json.choices = [...(this.json.choices || []), ...c.flat()]; return this; }
    setAutocomplete(a) { this.json.autocomplete = a; return this; }
    setMinValue(v) { this.json.min_value = v; return this; }
    setMaxValue(v) { this.json.max_value = v; return this; }
    setMinLength(v) { this.json.min_length = v; return this; }
    setMaxLength(v) { this.json.max_length = v; return this; }
    addChannelTypes(...t) { this.json.channel_types = t.flat(); return this; }
    setDefaultMemberPermissions(p) { this.json.default_member_permissions = String(p); return this; }
    setDMPermission() { return this; }
    _add(type, fn) { const b = new Builder(type); fn(b); (this.json.options ||= []).push(b.json); return this; }
    addSubcommand(fn) { return this._add(T.sub, fn); }
    addSubcommandGroup(fn) { return this._add(T.group, fn); }
    addStringOption(fn) { return this._add(T.string, fn); }
    addIntegerOption(fn) { return this._add(T.integer, fn); }
    addNumberOption(fn) { return this._add(T.number, fn); }
    addBooleanOption(fn) { return this._add(T.boolean, fn); }
    addUserOption(fn) { return this._add(T.user, fn); }
    addChannelOption(fn) { return this._add(T.channel, fn); }
    addRoleOption(fn) { return this._add(T.role, fn); }
    toJSON() { const { type, required, ...rest } = this.json; return rest; }
  }
  class Chain { constructor() { this.data = {}; } }
  const fluent = (extra = {}) => class {
    constructor() { this.data = { ...extra }; this.components = []; }
    setColor(c) { this.data.color = c; return this; } setFooter(f) { this.data.footer = f; return this; }
    setTimestamp() { return this; } setTitle(t) { this.data.title = t; return this; } setDescription(d) { this.data.description = d; return this; }
    setThumbnail(u) { this.data.thumbnail = u; return this; } setImage() { return this; }
    addFields(...f) { (this.data.fields ||= []).push(...f.flat()); return this; }
    addComponents(...c) { this.components.push(...c.flat()); return this; }
    setCustomId(i) { this.data.customId = i; return this; } setLabel(l) { this.data.label = l; return this; }
    setStyle(s) { this.data.style = s; return this; } setDisabled(d) { this.data.disabled = d; return this; }
    setMinLength(v) { this.data.minLength = v; return this; } setMaxLength(v) { this.data.maxLength = v; return this; }
    setRequired(v) { this.data.required = v; return this; } setPlaceholder(v) { this.data.placeholder = v; return this; }
    setMinValues(v) { this.data.minValues = v; return this; } setMaxValues(v) { this.data.maxValues = v; return this; }
    setChannelTypes(...t) { this.data.channelTypes = t.flat(); return this; } setValue(v) { this.data.value = v; return this; }
    setDefaultChannels(...c) { this.data.defaults = c.flat(); return this; } setDefaultRoles(...r) { this.data.defaults = r.flat(); return this; }
    setEmoji(e) { this.data.emoji = e; return this; } addOptions(...o) { (this.data.options ||= []).push(...o.flat()); return this; }
    toJSON() { return this.data; }
  };
  const stub = {
    SlashCommandBuilder: class extends Builder { constructor() { super(1); } },
    AttachmentBuilder: class { constructor(buf, o) { this.buf = buf; this.name = o?.name; } },
    EmbedBuilder: fluent(), ActionRowBuilder: fluent(), ButtonBuilder: fluent(),
    ModalBuilder: fluent(), TextInputBuilder: fluent(), StringSelectMenuBuilder: fluent(), ChannelSelectMenuBuilder: fluent(), RoleSelectMenuBuilder: fluent(),
    TextInputStyle: { Short: 1, Paragraph: 2 }, ChannelType: { GuildText: 0, GuildVoice: 2, GuildCategory: 4, GuildAnnouncement: 5 },
    ButtonStyle: { Primary: 1, Secondary: 2, Success: 3, Danger: 4 },
    PermissionFlagsBits: { Administrator: 8n, KickMembers: 2n, BanMembers: 4n, ManageChannels: 16n, ManageMessages: 8192n, ManageNicknames: 134217728n, ManageRoles: 268435456n, ModerateMembers: 1099511627776n },
    MessageFlags: { Ephemeral: 64 },
    GatewayIntentBits: { Guilds: 1, GuildMembers: 2, GuildMessages: 512, MessageContent: 32768 }, Partials: { Channel: 0 },
    Client: class {}, REST: class {}, Routes: {}, Chain,
  };
  const orig = Module._load;
  Module._load = function load(request, ...rest) {
    if (request === 'discord.js') return stub;
    return orig.call(this, request, ...rest);
  };
}
module.exports = { usingStub: !real };
