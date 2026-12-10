'use strict';
/** Émojis disponibles en image (assets/emoji) : machine à sous, monnaies, coffres, courses, crash… */
const EMOJI = ['🍒', '🍋', '🍊', '🍇', '🔔', '⭐', '7️⃣', '💎', '🪙', '💰', '💵', '💶', '💴', '💷', '🏦', '⚡', '🎁', '🏇', '🐎', '🚀', '💥', '🏆',
  '🔥', '🎟️', '🧰', '👑', '🎰', '🃏', '🎲', '🏠', '⭐', '✨', '🍀', '🌟', '💸', '🥇', '🥈', '🥉', '📈'];
const strip = (e) => [...String(e)].filter((ch) => ch !== '️').map((ch) => ch.codePointAt(0).toString(16)).join('-');
const fileOf = (e) => `${strip(e)}.png`;
module.exports = { EMOJI: [...new Set(EMOJI)], fileOf };
