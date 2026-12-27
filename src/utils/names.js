'use strict';
/** Nom sans emojis, accents, séparateurs ni majuscules : « 💬・Général » → « general ». */
const bare = (s) => String(s ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

module.exports = { bare };
