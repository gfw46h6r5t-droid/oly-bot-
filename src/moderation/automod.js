'use strict';
const wl = require('./wordlists');

const ACTION_RANK = { report: 0, delete: 1, warn: 2, timeout: 3, ban: 4 };
const RULES = ['insults', 'words', 'spam', 'flood', 'links', 'invites', 'mentions', 'repeats', 'advertising', 'chars'];
const RULE_LABELS = {
  insults: 'Insultes', words: 'Mots interdits', spam: 'Spam', flood: 'Flood', links: 'Liens suspects', invites: 'Invitations Discord',
  mentions: 'Mentions excessives', repeats: 'Messages répétés', advertising: 'Publicité', chars: 'Caractères abusifs',
};

const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's' };

/** Minuscules, sans accents ni « l33t », séparateurs ramenés à des espaces, lettres répétées réduites à 2. */
function normalize(text) {
  return String(text ?? '').toLowerCase().normalize('NFD').replace(/\p{M}+/gu, '')
    .replace(/[0134579@$]/g, (c) => LEET[c] ?? c)
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ').replace(/(\p{L})\1{2,}/gu, '$1$1').replace(/\s+/g, ' ').trim();
}
const squash = (t) => t.replace(/(\p{L})\1+/gu, '$1');
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Retourne le premier mot de `list` présent dans `text` (avec limites de mot), sinon null. */
function findWord(text, list) {
  const t = normalize(text);
  const s = squash(t);
  for (const raw of list) {
    const w = normalize(raw);
    if (!w) continue;
    const ws = squash(w);
    const re = new RegExp(`(^|\\s)${escapeRe(w)}(?=\\s|$)`, 'u');
    const re2 = new RegExp(`(^|\\s)${escapeRe(ws)}(?=\\s|$)`, 'u');
    if (re.test(t) || re2.test(s)) return raw;
    // contournement « c o n n a r d » : lettres espacées
    if (w.length >= 5 && !w.includes(' ') && t.replace(/\s/g, '').includes(w) && /(?:^|\s)(?:\p{L}\s){4,}/u.test(`${t} `)) return raw;
  }
  return null;
}

const URL_RE = /(?:https?:\/\/|www\.)[^\s<>()]+|(?:[a-z0-9-]+\.)+(?:com|net|org|io|gg|me|fr|ru|xyz|tk|ml|ga|cf|gq|co|link|click|top|club|site|online|app|dev|zip|mov|cc|ly|to|su|ws)(?:\/[^\s<>()]*)?/giu;
const INVITE_RE = /(?:discord(?:app)?\.com\/invite|discord\.gg|discord\.me|discord\.io|invite\.gg|dsc\.gg)\/[a-z0-9-]+/iu;

function hostOf(url) {
  try {
    const u = new URL(/^https?:\/\//i.test(url) ? url : `http://${url}`);
    return { host: u.hostname.toLowerCase().replace(/^www\./, ''), user: u.username || u.password, raw: u };
  } catch { return null; }
}
const matchesDomain = (host, d) => host === d || host.endsWith(`.${d}`);

/** Analyse des liens : retourne la raison du blocage ou null. */
function suspiciousLink(content, cfg) {
  const allowed = (cfg.allowedDomains ?? []).map((d) => d.toLowerCase());
  for (const m of String(content ?? '').matchAll(URL_RE)) {
    const info = hostOf(m[0].replace(/[.,;:!?]+$/, ''));
    if (!info) continue;
    const { host } = info;
    if (allowed.some((d) => matchesDomain(host, d))) continue;
    if (INVITE_RE.test(m[0])) continue; // règle « invitations »
    if (wl.OFFICIAL_DISCORD.some((d) => matchesDomain(host, d))) continue;
    if (wl.SHORTENERS.some((d) => matchesDomain(host, d))) return `raccourcisseur de lien (${host})`;
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return 'lien vers une adresse IP';
    if (host.includes('xn--')) return 'domaine déguisé (punycode)';
    if (info.user) return 'lien trompeur (identifiants dans l\'adresse)';
    if (/discord|nitro|steam(?:community|powered)/.test(host) && !host.includes('steamcommunity.com') && !host.endsWith('steampowered.com')) return `faux site probable (${host})`;
    if (cfg.blockAllLinks) return `lien non autorisé (${host})`;
  }
  return null;
}

const lettersOf = (s) => [...s].filter((c) => /\p{L}/u.test(c));

/**
 * Moteur AutoMod : état en mémoire (fenêtres glissantes) + règles pures.
 * `check` ne fait aucune action : il retourne la violation la plus sévère (ou null).
 */
function createAutomod() {
  const history = new Map(); // `${guild}:${user}` → [{ t, text }]

  function remember(key, entry, keepMs) {
    const list = (history.get(key) ?? []).filter((e) => entry.t - e.t <= keepMs);
    list.push(entry);
    history.set(key, list);
    return list;
  }
  function sweep(now, keepMs = 3_600_000) {
    for (const [k, list] of history) {
      const kept = list.filter((e) => now - e.t <= keepMs);
      if (kept.length) history.set(k, kept); else history.delete(k);
    }
  }

  function check(msg, cfg, now = Date.now()) {
    if (!cfg.enabled) return null;
    const content = String(msg.content ?? '');
    const found = [];
    const on = (rule) => cfg.rules?.[rule]?.enabled;
    const add = (rule, reason) => found.push({ rule, reason, action: cfg.rules[rule].action });

    const key = `${msg.guildId}:${msg.userId}`;
    const keep = Math.max(cfg.spamWindowSec, cfg.repeatsWindowSec) * 1000;
    const norm = normalize(content);
    const list = remember(key, { t: now, text: norm }, keep);

    if (on('insults') && content) { const w = findWord(content, wl.INSULTS); if (w) add('insults', 'langage insultant'); }
    if (on('words') && content && cfg.bannedWords?.length) { const w = findWord(content, cfg.bannedWords); if (w) add('words', 'mot interdit'); }
    if (on('spam')) {
      const n = list.filter((e) => now - e.t <= cfg.spamWindowSec * 1000).length;
      if (n >= cfg.spamMessages) add('spam', `${n} messages en ${cfg.spamWindowSec} s`);
    }
    if (on('repeats') && norm) {
      const n = list.filter((e) => e.text === norm && now - e.t <= cfg.repeatsWindowSec * 1000).length;
      if (n >= cfg.repeatsCount) add('repeats', `message répété ${n} fois`);
    }
    if (on('flood') && (content.length > cfg.floodMaxChars || content.split('\n').length > cfg.floodMaxLines)) add('flood', 'message trop long (flood)');
    if (on('invites') && INVITE_RE.test(content)) add('invites', 'invitation Discord');
    if (on('links')) { const r = suspiciousLink(content, cfg); if (r) add('links', r); }
    if (on('mentions') && msg.mentionCount > cfg.mentionsMax) add('mentions', `${msg.mentionCount} mentions`);
    if (on('advertising')) {
      const t = normalize(content).replace(/\s+/g, ' ');
      const raw = content.toLowerCase();
      if (wl.ADVERTISING.some((re) => re.test(raw) || re.test(t))) add('advertising', 'publicité / arnaque probable');
    }
    if (on('chars')) {
      const letters = lettersOf(content);
      const upper = letters.filter((c) => c !== c.toLowerCase()).length;
      if (letters.length >= cfg.capsMinLength && (upper / letters.length) * 100 >= cfg.capsPct) add('chars', 'trop de majuscules');
      else if (new RegExp(`(.)\\1{${cfg.repeatedCharsMax - 1},}`, 'u').test(content.replace(/\s/g, ''))) add('chars', 'caractères répétés');
      else if ((content.match(/\p{M}/gu) ?? []).length > 8 && (content.normalize('NFD').match(/\p{M}/gu) ?? []).length > letters.length) add('chars', 'texte illisible (zalgo)');
    }
    if (!found.length) return null;
    found.sort((a, b) => ACTION_RANK[b.action] - ACTION_RANK[a.action]);
    return { ...found[0], all: found.map((f) => f.rule) };
  }

  const forget = (guildId, userId) => history.delete(`${guildId}:${userId}`);
  return { check, sweep, forget, clear: () => history.clear() };
}

module.exports = { createAutomod, normalize, findWord, suspiciousLink, RULES, RULE_LABELS, ACTION_RANK };
