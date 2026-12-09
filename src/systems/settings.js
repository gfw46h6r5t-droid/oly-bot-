'use strict';
const defaults = require('../config/defaults');
const schema = require('../config/settingsSchema');
const { UserError } = require('../utils/errors');

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
function merge(base, extra) {
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const [k, v] of Object.entries(extra || {})) {
    out[k] = isObj(v) && isObj(base[k]) ? merge(base[k], v) : v;
  }
  return out;
}
function setPath(obj, path, value) {
  const keys = path.split('.');
  let cur = obj;
  for (const k of keys.slice(0, -1)) cur = cur[k] = isObj(cur[k]) ? cur[k] : {};
  cur[keys.at(-1)] = value;
}
const getPath = (obj, path) => path.split('.').reduce((o, k) => (o == null ? o : o[k]), obj);

/** Convertit et valide la valeur saisie selon le schéma du réglage. */
function coerce(key, raw) {
  const def = schema[key];
  if (!def) throw new UserError(`Réglage inconnu : \`${key}\`.`);
  const s = String(raw).trim();
  switch (def.type) {
    case 'bool': {
      if (['true', 'oui', 'on', '1', 'yes'].includes(s.toLowerCase())) return true;
      if (['false', 'non', 'off', '0', 'no'].includes(s.toLowerCase())) return false;
      throw new UserError('Valeur attendue : `oui` ou `non`.');
    }
    case 'int':
    case 'float': {
      const n = Number(s.replace(',', '.'));
      if (!Number.isFinite(n) || s === '') throw new UserError('Valeur numérique attendue.');
      if (def.type === 'int' && !Number.isInteger(n)) throw new UserError('Un nombre entier est attendu.');
      if (def.min != null && n < def.min) throw new UserError(`Minimum : ${def.min}.`);
      if (def.max != null && n > def.max) throw new UserError(`Maximum : ${def.max}.`);
      return n;
    }
    case 'url': {
      if (s.toLowerCase() === 'aucun') return null;
      let u;
      try { u = new URL(s); } catch { throw new UserError('Adresse invalide (https://…) ou « aucun ».'); }
      if (u.protocol !== 'https:' || s.length > 500) throw new UserError('Une adresse https:// de 500 caractères maximum est attendue.');
      return u.toString();
    }
    case 'snowflake':
      if (s.toLowerCase() === 'aucun') return null;
      if (!/^\d{17,20}$/.test(s)) throw new UserError('Identifiant Discord invalide.');
      return s;
    case 'snowflakes': {
      const ids = s.toLowerCase() === 'aucun' || s === '' ? [] : s.split(/[\s,;]+/).filter(Boolean);
      if (ids.some((id) => !/^\d{17,20}$/.test(id))) throw new UserError('Identifiants Discord invalides (séparés par des virgules, ou « aucun »).');
      if (ids.length > 50) throw new UserError('50 identifiants maximum.');
      return [...new Set(ids)];
    }
    case 'list': {
      const items = s.toLowerCase() === 'aucun' || s === '' ? [] : s.split(/[,;\n]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
      if (items.some((x) => x.length > 60)) throw new UserError('60 caractères maximum par élément.');
      if (items.length > 300) throw new UserError('300 éléments maximum.');
      return [...new Set(items)];
    }
    case 'enum':
      if (!def.values.includes(s)) throw new UserError(`Valeurs possibles : ${def.values.join(', ')}.`);
      return s;
    default:
      if ((!s && def.min !== 0) || s.length > (def.max ?? 100)) throw new UserError(`Texte de 1 à ${def.max ?? 100} caractères attendu.`);
      return s;
  }
}

module.exports = function createSettings(ctx) {
  const { db } = ctx;
  const cache = new Map();

  async function get(guildId) {
    if (cache.has(guildId)) return cache.get(guildId);
    const row = await db.get('SELECT data FROM guild_settings WHERE guild_id = ?', [guildId]);
    let stored = {};
    try { stored = row ? JSON.parse(row.data) : {}; } catch { stored = {}; }
    const merged = merge(defaults, stored);
    cache.set(guildId, merged);
    return merged;
  }

  /** Raccourci : réglages économiques du serveur. */
  async function eco(guildId) { return (await get(guildId)).economy; }

  async function set(guildId, key, rawValue, actorId = null) {
    const value = coerce(key, rawValue);
    await db.transaction(async () => {
      const row = await db.get('SELECT data FROM guild_settings WHERE guild_id = ?', [guildId]);
      const stored = row ? JSON.parse(row.data) : {};
      setPath(stored, key, value);
      await db.run(
        `INSERT INTO guild_settings(guild_id, data, updated_at) VALUES(?,?,?)
         ON CONFLICT(guild_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
        [guildId, JSON.stringify(stored), ctx.now()],
      );
      await db.run('INSERT INTO audit_log(guild_id, actor_id, action, details, created_at) VALUES(?,?,?,?,?)',
        [guildId, actorId, 'settings.set', JSON.stringify({ key, value }), ctx.now()]);
    });
    cache.delete(guildId);
    return value;
  }

  async function isModuleEnabled(guildId, module) {
    if (!module || module === 'general' || module === 'admin') return true;
    const cfg = await get(guildId);
    return cfg.modules[module] !== false;
  }

  return { get, eco, set, isModuleEnabled, invalidate: (g) => cache.delete(g), schema, getPath, coerce };
};
