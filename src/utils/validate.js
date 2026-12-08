'use strict';
const { UserError } = require('./errors');

const NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N} '&._-]*$/u;

function cleanName(input, { min = 3, max = 32, label = 'Le nom' } = {}) {
  const name = String(input ?? '').trim().replace(/\s+/g, ' ');
  if (name.length < min || name.length > max) throw new UserError(`${label} doit faire entre ${min} et ${max} caractères.`);
  if (!NAME_RE.test(name)) throw new UserError(`${label} contient des caractères non autorisés.`);
  if (/^\d+$/.test(name)) throw new UserError(`${label} ne peut pas être uniquement composé de chiffres.`);
  return name;
}

function cleanText(input, { max = 200 } = {}) {
  return String(input ?? '').trim().slice(0, max);
}

function cleanUrl(input) {
  if (!input) return null;
  try {
    const u = new URL(String(input).trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.toString().slice(0, 500);
  } catch {
    return null;
  }
}

module.exports = { cleanName, cleanText, cleanUrl };
