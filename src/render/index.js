'use strict';
const log = require('../utils/logger');
const D = require('./draw');
const scenes = require('./scenes');

/** Images générées : true si la bibliothèque de dessin est disponible sur cette machine. */
const available = () => process.env.DISABLE_IMAGES !== '1' && !!D.canvasLib();

const avatarUrl = (user) => {
  try { return user?.displayAvatarURL?.({ extension: 'png', size: 128, forceStatic: true }) ?? null; } catch { return null; }
};

/** Signature affichée en bas des images : « NOM DU SERVEUR CASINO ». */
const brandOf = (guild, suffix = 'casino') => `${String(guild?.name ?? 'Ultimate Economy').slice(0, 28)} ${suffix}`.trim();

/**
 * Dessine une scène et retourne un PNG (Buffer), ou null en cas d'indisponibilité ou d'erreur
 * (l'appelant garde alors l'affichage texte habituel).
 */
async function render(scene, params, { user = null, w = D.W, h = D.H } = {}) {
  const L = available() ? D.canvasLib() : null;
  if (!L || !scenes[scene]) return null;
  try {
    const [avatarImg] = await Promise.all([user ? D.loadAvatar(avatarUrl(user)) : null, D.preloadEmoji()]);
    const canvas = L.createCanvas(w, h);
    const x = canvas.getContext('2d');
    scenes[scene](x, { username: user?.displayName ?? user?.globalName ?? user?.username ?? 'Joueur', ...params, avatarImg });
    return await canvas.encode('png');
  } catch (err) {
    log.warn(`Image « ${scene} » non générée : ${err.message}`);
    return null;
  }
}

/** Pièce jointe Discord prête à envoyer (ou null). */
async function attachment(scene, params, opts = {}) {
  const buf = await render(scene, params, opts);
  if (!buf) return null;
  const { AttachmentBuilder } = require('discord.js');
  return new AttachmentBuilder(buf, { name: `${scene}.png` });
}

module.exports = { available, render, attachment, brandOf, avatarUrl };
