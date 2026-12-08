'use strict';
const nf = new Intl.NumberFormat('fr-FR');

const num = (n) => nf.format(Math.round(n)).replace(/\u202f|\u00a0/g, ' ');

/** Formate un montant avec le symbole de la monnaie du serveur. */
function money(eco, n) {
  return `${eco.currencySymbol} **${num(n)}**`;
}
const moneyPlain = (eco, n) => `${num(n)} ${eco.currencySymbol}`;

/** Horodatage Discord relatif/absolu à partir de millisecondes. */
function ts(ms, style = 'R') {
  return `<t:${Math.floor(ms / 1000)}:${style}>`;
}

function duration(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const parts = [];
  if (d) parts.push(`${d} j`);
  if (h) parts.push(`${h} h`);
  if (m && !d) parts.push(`${m} min`);
  if (!parts.length) parts.push(`${s} s`);
  return parts.join(' ');
}

const truncate = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const pct = (n) => `${(Math.round(n * 100) / 100).toString().replace('.', ',')} %`;

module.exports = { num, money, moneyPlain, ts, duration, truncate, pct };
