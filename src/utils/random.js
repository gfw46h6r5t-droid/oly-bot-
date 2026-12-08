'use strict';
const crypto = require('node:crypto');

/** Entier aléatoire sécurisé dans [min, max] (bornes incluses). */
function randomInt(min, max) {
  if (max < min) [min, max] = [max, min];
  if (min === max) return min;
  return crypto.randomInt(min, max + 1);
}

/** Vrai avec une probabilité de `pct` pour cent. */
function chance(pct) {
  return crypto.randomInt(0, 1_000_000) < pct * 10_000;
}

function pick(array) {
  return array[crypto.randomInt(0, array.length)];
}

module.exports = { randomInt, chance, pick };
