'use strict';
const log = require('../utils/logger');
const D = require('./draw');
const SS = require('./statsScenes');
const PS = require('./profileScenes');

const scenes = { ...require('./scenes'), statsUser: SS.statsUser, statsServer: SS.statsServer, statsTop: SS.statsTop, statsTiles: SS.statsTiles, profileCard: PS.profileCard, profileList: PS.profileList };
const SIZES = { statsUser: () => [1200, 860], statsServer: () => [1200, 860], statsTop: (p) => [1200, SS.topHeight(p)], statsTiles: (p) => [1200, SS.tilesHeight(p)], profileCard: () => [1200, 900], profileList: (p) => [1200, PS.listHeight(p)] };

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
async function render(scene, params, { user = null, imageUrl = null, images = {}, w, h } = {}) {
  const L = available() ? D.canvasLib() : null;
  if (!L || !scenes[scene]) return null;
  try {
    const keys = Object.keys(images);
    const [avatarImg, iconImg, ...loaded] = await Promise.all([user ? D.loadAvatar(avatarUrl(user)) : null, imageUrl ? D.loadAvatar(imageUrl) : null,
      ...keys.map((k) => D.loadAvatar(images[k])), D.preloadEmoji()]);
    const imgs = Object.fromEntries(keys.map((k, i) => [k, loaded[i]]));
    const [W0, H0] = SIZES[scene] ? SIZES[scene](params) : [D.W, D.H];
    const canvas = L.createCanvas(w ?? W0, h ?? H0);
    const x = canvas.getContext('2d');
    scenes[scene](x, { username: user?.displayName ?? user?.globalName ?? user?.username ?? 'Joueur', ...params, avatarImg: params.avatarImg ?? avatarImg, iconImg: params.iconImg ?? iconImg, imgs });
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
