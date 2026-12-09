'use strict';
const r = require('../utils/random');

/** Source d'aléa du casino (sécurisée, crypto.randomInt). Les tests injectent une version déterministe via ctx.rng. */
module.exports = { int: r.randomInt, float: r.float, weighted: r.weighted, shuffle: r.shuffle };
