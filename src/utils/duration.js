'use strict';
const { UserError } = require('./errors');

const UNITS = { s: 1000, sec: 1000, m: 60_000, min: 60_000, h: 3_600_000, j: 86_400_000, d: 86_400_000, w: 604_800_000, sem: 604_800_000 };

/** « 90s », « 10m », « 2h30 », « 1j », « 1d12h », « 2w » → millisecondes. Un nombre seul = minutes. */
function parseDuration(input, { min = 1000, max = 365 * 86_400_000 } = {}) {
  const raw = String(input ?? '').trim().toLowerCase().replace(/\s+/g, '');
  if (!raw) throw new UserError('Indique une durée (ex. 10m, 2h, 1j).');
  let total = 0;
  if (/^\d+$/.test(raw)) total = Number(raw) * 60_000;
  else {
    const re = /(\d+)(sem|sec|min|[smhjdw])?/g;
    let consumed = 0; let m;
    while ((m = re.exec(raw)) && m[0]) {
      consumed += m[0].length;
      total += Number(m[1]) * (UNITS[m[2] ?? 'm']);
    }
    if (consumed !== raw.length) throw new UserError('Durée invalide (exemples : 30s, 10m, 2h, 1j, 1j12h).');
  }
  if (total < min) throw new UserError('Durée trop courte.');
  if (total > max) throw new UserError('Durée trop longue.');
  return total;
}

module.exports = { parseDuration };
