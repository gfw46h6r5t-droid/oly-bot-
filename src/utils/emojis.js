'use strict';
/** Émoji standard complet (drapeaux, teintes de peau et séquences composées compris). */
const UNICODE_EMOJI = /(?:[\u{1F1E6}-\u{1F1FF}]{2})|(?:\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?)*)/gu;

/** Émojis distincts présents dans des noms (salons, membres, serveur), sans sélecteur de variante. */
const emojisIn = (...names) => [...new Set(names.flatMap((n) => String(n ?? '').match(UNICODE_EMOJI) ?? []).map((e) => e.replace(/\uFE0F/g, '')))];

/** Image de l'émoji (Twemoji). */
const emojiUrl = (e) => `https://cdn.jsdelivr.net/gh/jdecked/twemoji@15.1.0/assets/72x72/${[...e].map((c) => c.codePointAt(0).toString(16)).join('-')}.png`;

module.exports = { UNICODE_EMOJI, emojisIn, emojiUrl };
