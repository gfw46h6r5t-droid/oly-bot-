'use strict';
const { bare } = require('../utils/names');

/**
 * Modèles de serveur proposés par /setup. Ajouter un thème = ajouter une entrée dans THEMES.
 * Salon : { name, voice?, mode?, topic?, limit?, slowmode?, module?, use? }
 *   mode   : 'info' (lecture seule) ou absent (ouvert) ; une catégorie `staff: true` est privée ;
 *   module : le salon n'est créé que si ce module du bot est actif ;
 *   use    : rôle du salon dans les réglages du bot (voir WIRING dans setup.js).
 */
const INFO = { name: '📌 INFORMATIONS', channels: [
  { name: '👋・bienvenue', mode: 'info', topic: 'Les nouveaux membres arrivent ici.', use: 'welcome', module: 'welcome' },
  { name: '📜・règlement', mode: 'info', topic: 'À lire avant de participer.', use: 'rules' },
  { name: '📣・annonces', mode: 'info', topic: 'Les nouvelles du serveur.' },
  { name: '🚪・départs', mode: 'info', topic: 'Les membres qui nous quittent.', use: 'goodbye', module: 'welcome' },
] };
const community = (...extra) => ({ name: '💬 COMMUNAUTÉ', channels: [
  { name: '💬・général', topic: 'Discussion générale.' },
  ...extra,
  { name: '📸・médias', topic: 'Photos, vidéos et créations.' },
  { name: '😂・memes', topic: 'Le meilleur et surtout le pire.' },
  { name: '⭐・niveaux', mode: 'info', topic: 'Les passages de niveau.', use: 'levels', module: 'levels' },
] });
/** `fallback` : catégorie qui cède ses salons si un autre thème choisi les range déjà ailleurs. */
const BOT = { name: '🤖 BOT', fallback: true, channels: [
  { name: '🤖・commandes', topic: 'Les commandes du bot : /help pour la liste.' },
  { name: '💰・économie', topic: '/work, /daily, /shop, /profile…', module: 'economy' },
  { name: '🎰・casino', topic: '/casino : roulette, blackjack, machines à sous…', module: 'casino' },
] };
const SUPPORT = { name: '🎫 SUPPORT', use: 'ticketCategory', module: 'tickets', channels: [
  { name: '🎫・ouvrir-un-ticket', mode: 'info', topic: 'Appuie sur un bouton pour parler à l\'équipe en privé.', use: 'ticketPanel', module: 'tickets' },
] };
const voice = (...channels) => ({ name: '🔊 VOCAL', channels: channels.map(([name, limit]) => ({ name, voice: true, limit })) });
const STAFF = { name: '🔒 STAFF', staff: true, channels: [
  { name: '🔒・staff', topic: 'Discussion de l\'équipe.' },
  { name: '🧾・logs', topic: 'Journal général du bot.', use: 'log' },
  { name: '🔨・logs-modération', topic: 'Sanctions et AutoMod.', use: 'modLog', module: 'moderation' },
  { name: '🎫・logs-tickets', topic: 'Tickets et transcriptions.', use: 'ticketLog', module: 'tickets' },
  { name: '🚨・signalements', topic: 'Signalements envoyés avec /report.', use: 'report', module: 'tickets' },
  { name: '🔒 Réunion staff', voice: true },
] };

const THEMES = {
  communaute: { label: 'Communauté', categories: [
    INFO,
    community({ name: '🙋・présentations', topic: 'Présente-toi en quelques lignes.', slowmode: 60 }, { name: '💡・suggestions', topic: 'Tes idées pour le serveur.', slowmode: 30 }),
    BOT, SUPPORT, voice(['🔊 Général'], ['🎵 Musique'], ['☕ Chill'], ['👥 Duo', 2]), STAFF,
  ] },
  gaming: { label: 'Gaming', categories: [
    INFO, community(),
    { name: '🎮 GAMING', channels: [
      { name: '🎮・discussion-jeux', topic: 'Tous les jeux, toutes les plateformes.' },
      { name: '🔍・cherche-joueurs', topic: 'Trouve des coéquipiers : jeu, plateforme, niveau, horaires.', slowmode: 30 },
      { name: '🏆・clips', topic: 'Tes meilleurs moments.' },
    ] },
    BOT, SUPPORT, voice(['🔊 Général'], ['👥 Duo', 2], ['👥 Trio', 3], ['👥 Squad', 4], ['🎵 Musique']), STAFF,
  ] },
  economie: { label: 'Économie et casino', categories: [
    INFO, community(),
    { name: '💰 ÉCONOMIE', channels: [
      { name: '🤖・commandes', topic: 'Les commandes du bot : /help pour la liste.' },
      { name: '💰・économie', topic: '/work, /daily, /job, /bank, /profile…', module: 'economy' },
      { name: '🏢・entreprises', topic: 'Recrute, négocie, fais grandir ta boîte : /company.', module: 'economy' },
      { name: '📈・bourse-crypto', topic: '/stocks et /crypto.', module: 'stocks' },
      { name: '🏠・immobilier', topic: '/property : biens et voitures.', module: 'property' },
    ] },
    { name: '🎰 CASINO', module: 'casino', channels: [
      { name: '🎰・casino', topic: '/casino : tous les jeux.', module: 'casino' },
      { name: '🎲・casino-vip', topic: 'Une deuxième table quand la première est pleine.', module: 'casino' },
    ] },
    SUPPORT, voice(['🔊 Général'], ['🎰 Table de jeu'], ['🎵 Musique']), STAFF,
  ] },
  rp: { label: 'Jeu de rôle (RP)', categories: [
    INFO, community(),
    { name: '📖 UNIVERS', channels: [
      { name: '📖・histoire', mode: 'info', topic: 'Le contexte et l\'histoire du RP.' },
      { name: '📕・règles-rp', mode: 'info', topic: 'Les règles du jeu de rôle.' },
      { name: '📝・fiches-personnages', topic: 'Présente ton personnage : nom, âge, métier, histoire.', slowmode: 60 },
    ] },
    { name: '🎭 RP', channels: [
      { name: '🏛️・place-publique', topic: 'Le lieu de rencontre principal (en personnage).' },
      { name: '🍻・taverne', topic: 'En personnage.' },
      { name: '🌲・extérieur', topic: 'En personnage.' },
      { name: '📱・réseau-social', topic: 'Les messages publics des personnages.' },
    ] },
    BOT, SUPPORT, voice(['🔊 Général'], ['🎭 RP vocal 1'], ['🎭 RP vocal 2']), STAFF,
  ] },
};

/**
 * Réunit plusieurs thèmes : les catégories de même nom fusionnent et chaque salon n'apparaît qu'une fois.
 * Ordre : informations, communauté, catégories propres aux thèmes, puis bot, support, vocal et staff.
 */
function mergeThemes(ids) {
  const cats = new Map();
  for (const id of Object.keys(THEMES).filter((k) => ids.includes(k))) {
    for (const c of THEMES[id].categories) {
      const cur = cats.get(bare(c.name));
      if (cur) cur.channels.push(...c.channels); else cats.set(bare(c.name), { ...c, channels: [...c.channels] });
    }
  }
  const rank = (c) => ({ informations: 0, communaute: 1, bot: 3, support: 4, vocal: 5, staff: 6 }[bare(c.name)] ?? 2);
  const list = [...cats.values()].sort((a, b) => rank(a) - rank(b));
  const seen = new Set();
  for (const c of [...list].sort((a, b) => !!a.fallback - !!b.fallback)) {
    c.channels = c.channels.filter((x) => { const k = keyOf(x); return !seen.has(k) && seen.add(k); });
  }
  return list.filter((c) => c.channels.length);
}
/** Identifiant stable d'un salon dans la sélection : « t:memes », « v:duo ». */
const keyOf = (c) => `${c.voice ? 'v' : 't'}:${bare(c.name)}`;

const LEVEL_ROLES = [[50, 0xf0b232], [30, 0xeb459e], [20, 0x9b59b6], [10, 0x5865f2], [5, 0x3ba55d]]; // du plus haut au plus bas

const RULES_TEXT = [
  '**1. Respect** — pas d\'insultes, de harcèlement ni de discrimination.',
  '**2. Pas de spam** — ni flood, ni majuscules à outrance, ni mentions abusives.',
  '**3. Pas de publicité** — aucun lien d\'invitation ou promo sans accord du staff, même en message privé.',
  '**4. Contenu adapté** — rien de choquant, de sexuel ou d\'illégal.',
  '**5. Bon salon** — chaque sujet à sa place, les commandes dans les salons du bot.',
  '**6. Vie privée** — ne partage pas les infos personnelles des autres.',
  '**7. Le staff a le dernier mot** — en cas de problème, ouvre un ticket.',
  '\nLes [règles de Discord](https://discord.com/terms) s\'appliquent aussi ici.',
].join('\n');

module.exports = { THEMES, mergeThemes, keyOf, LEVEL_ROLES, RULES_TEXT };
