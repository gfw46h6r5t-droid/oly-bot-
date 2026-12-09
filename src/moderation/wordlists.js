'use strict';
/**
 * Listes de départ de l'AutoMod. Les administrateurs ajoutent leurs propres mots avec `/automod word-add`.
 * La détection normalise le texte (accents, majuscules, « l33t », séparateurs) et exige des limites de mot,
 * pour ne pas sanctionner « concert » à cause de « con ».
 */
const INSULTS = [
  'connard', 'connasse', 'conard', 'salope', 'salaud', 'pute', 'putain', 'enculé', 'encule', 'enfoiré', 'enfoire', 'batard', 'bâtard', 'ordure',
  'merdeux', 'trou du cul', 'fils de pute', 'ta gueule', 'ferme ta gueule', 'nique ta mère', 'nique ta mere', 'ntm', 'fdp', 'va te faire foutre',
  'bitch', 'asshole', 'bastard', 'dickhead', 'fuck you', 'kys',
];

// Phrases typiques de publicité / arnaques (regex, appliquées sur le texte normalisé).
const ADVERTISING = [
  /free\s*nitro/, /nitro\s*gratuit/, /airdrop/, /gift\s*card/, /carte\s*cadeau/, /\bonlyfans\b/, /\bt\.me\//, /telegram\.me\//, /abonne[- ]?toi/, /follow\s*(me|back)/,
  /rejoins?\s*(mon|notre)\s*(serveur|discord)/, /join\s*(my|our)\s*(server|discord)/, /\b(vends?|vendre|achete)\s*(compte|accounts?)/, /dm\s*me\s*for/, /mp\s*moi\s*pour/,
  /crypto\s*(giveaway|gratuit)/, /gagne[rz]?\s*\d+\s*(€|euros?|\$)/, /earn\s*\$?\d+/, /click\s*(the\s*)?link\s*in\s*bio/,
];

const SHORTENERS = ['bit.ly', 'tinyurl.com', 'cutt.ly', 'is.gd', 'shorturl.at', 'rb.gy', 'ow.ly', 'buff.ly', 't.ly', 'grabify.link', 'iplogger.org', 'iplogger.com', 'ipgrabber.ru', 'blasze.com', 'leancoding.co', 'yip.su', '2no.co'];
const OFFICIAL_DISCORD = ['discord.com', 'discordapp.com', 'discord.gg', 'discord.media', 'discordstatus.com', 'discordapp.net', 'discord.new', 'discord.gift', 'discord.co', 'dis.gd'];

module.exports = { INSULTS, ADVERTISING, SHORTENERS, OFFICIAL_DISCORD };
