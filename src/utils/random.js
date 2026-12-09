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

/** Flottant aléatoire sécurisé dans [0, 1). */
function float() {
  return crypto.randomInt(0, 2 ** 47) / 2 ** 47;
}

/** Loi normale centrée réduite (Box-Muller) à partir de l'aléatoire sécurisé. */
function gaussian() {
  let u = 0;
  while (u === 0) u = float();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * float());
}

/** Indice tiré selon des poids positifs. */
function weighted(weights) {
  const total = weights.reduce((s, w) => s + w, 0);
  let r = float() * total;
  for (let i = 0; i < weights.length; i += 1) {
    r -= weights[i];
    if (r < 0) return i;
  }
  return weights.length - 1;
}

/** Mélange de Fisher-Yates (copie) avec aléatoire sécurisé. */
function shuffle(array) {
  const a = [...array];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

Object.assign(module.exports, { float, gaussian, weighted, shuffle });
