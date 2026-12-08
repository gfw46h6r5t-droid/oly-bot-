'use strict';
const { UserError } = require('./errors');

const MAX_AMOUNT = 1e12; // plafond d'une opération (et marge de sécurité sur les entiers JS)
const MAX_BALANCE = 1e15;

/**
 * Interprète une saisie de montant : "1500", "1 500", "1,5k", "2m", "50%", "all"/"tout".
 * Retourne un entier >= 1. `all` (solde disponible) est requis pour "tout" et "%".
 */
function parseAmount(input, { all = null } = {}) {
  const raw = String(input ?? '').trim().toLowerCase().replace(/\s+/g, '').replace(/_/g, '');
  if (!raw) throw new UserError('Indique un montant.');
  if (['all', 'tout', 'max'].includes(raw)) {
    if (all == null) throw new UserError('« tout » n\'est pas accepté ici.');
    if (all < 1) throw new UserError('Tu n\'as rien à utiliser.');
    return all;
  }
  const pct = raw.match(/^(\d+(?:[.,]\d+)?)%$/);
  if (pct) {
    if (all == null) throw new UserError('Les pourcentages ne sont pas acceptés ici.');
    const p = Number(pct[1].replace(',', '.'));
    if (p <= 0 || p > 100) throw new UserError('Le pourcentage doit être entre 0 et 100.');
    const v = Math.floor((all * p) / 100);
    if (v < 1) throw new UserError('Ce pourcentage représente moins d\'une unité.');
    return v;
  }
  const m = raw.match(/^(\d+(?:[.,]\d+)?)([kmb])?$/);
  if (!m) throw new UserError('Montant invalide. Exemples : `500`, `1,5k`, `2m`, `50%`, `tout`.');
  const mult = { k: 1e3, m: 1e6, b: 1e9 }[m[2]] || 1;
  const value = Math.round(Number(m[1].replace(',', '.')) * mult);
  if (!Number.isSafeInteger(value) || value < 1) throw new UserError('Le montant doit être supérieur à zéro.');
  if (value > MAX_AMOUNT) throw new UserError('Montant trop élevé.');
  return value;
}

/** Valide un entier de montant venant du code (jamais de la saisie brute). */
function assertAmount(n, { min = 1, max = MAX_AMOUNT, label = 'Le montant' } = {}) {
  if (!Number.isSafeInteger(n)) throw new UserError(`${label} doit être un nombre entier.`);
  if (n < min) throw new UserError(`${label} doit être d'au moins ${min}.`);
  if (n > max) throw new UserError(`${label} ne peut pas dépasser ${max}.`);
  return n;
}

module.exports = { parseAmount, assertAmount, MAX_AMOUNT, MAX_BALANCE };
