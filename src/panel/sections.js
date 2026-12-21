'use strict';
const schema = require('../config/settingsSchema');

/** Sections de configuration (panneau /panel et /admin config-view). `module` = module activable lié. */
const SECTIONS = [
  { id: 'economy', name: 'Économie', emoji: '💰', module: 'economy', prefixes: ['economy.'] },
  { id: 'market', name: 'Bourse et crypto', emoji: '📈', module: null, prefixes: ['market.'] },
  { id: 'casino', name: 'Casino', emoji: '🎰', module: 'casino', prefixes: ['casino.'] },
  { id: 'property', name: 'Immobilier', emoji: '🏠', module: 'property', prefixes: ['property.'] },
  { id: 'moderation', name: 'Modération', emoji: '🛡️', module: 'moderation', prefixes: ['moderation.'] },
  { id: 'automod', name: 'AutoMod', emoji: '🤖', module: null, prefixes: ['automod.'] },
  { id: 'welcome', name: 'Bienvenue et départ', emoji: '👋', module: 'welcome', prefixes: ['welcome.', 'goodbye.'] },
  { id: 'tickets', name: 'Tickets', emoji: '🎫', module: 'tickets', prefixes: ['tickets.'] },
  { id: 'levels', name: 'Niveaux', emoji: '⭐', module: 'levels', prefixes: ['levels.'] },
  { id: 'chat', name: 'Chat Oly', emoji: '💬', module: 'chat', prefixes: ['chat.'] },
  { id: 'stats', name: 'Statistiques', emoji: '📊', module: 'stats', prefixes: ['stats.'] },
  { id: 'growth', name: 'Invitations et bump', emoji: '📣', module: 'invites', prefixes: ['invites.', 'promo.', 'bump.'] },
  { id: 'roles', name: 'Rôles et salons', emoji: '🔧', module: null, prefixes: ['roles.', 'channels.'] },
  { id: 'modules', name: 'Modules', emoji: '🧩', module: null, prefixes: ['modules.'] },
];

/** Modules activables (boutons du panneau). */
const MODULES = [
  ['economy', '💰', 'Économie'], ['stocks', '📈', 'Bourse'], ['crypto', '🪙', 'Crypto'], ['casino', '🎰', 'Casino'], ['property', '🏠', 'Immobilier'],
  ['moderation', '🛡️', 'Modération'], ['welcome', '👋', 'Bienvenue'], ['tickets', '🎫', 'Tickets'], ['levels', '⭐', 'Niveaux'], ['chat', '💬', 'Chat Oly'], ['stats', '📊', 'Stats'], ['invites', '📣', 'Invitations'],
];

const sectionById = (id) => SECTIONS.find((s) => s.id === id) ?? null;
const keysOf = (id) => {
  const s = sectionById(id);
  return s ? Object.keys(schema).filter((k) => s.prefixes.some((p) => k.startsWith(p))) : [];
};
const sectionOfKey = (key) => SECTIONS.find((s) => s.prefixes.some((p) => key.startsWith(p))) ?? null;

/** Type d'éditeur pour un réglage : bool, enum, channel, category, role, text. */
function editorOf(key) {
  const def = schema[key];
  if (!def) return null;
  if (def.type === 'bool') return 'bool';
  if (def.type === 'enum') return 'enum';
  if (def.type === 'snowflake' || def.type === 'snowflakes') {
    if (/role/i.test(key)) return 'role';
    if (/category/i.test(key)) return 'category';
    return 'channel';
  }
  return 'text';
}

module.exports = { SECTIONS, MODULES, sectionById, keysOf, sectionOfKey, editorOf };
