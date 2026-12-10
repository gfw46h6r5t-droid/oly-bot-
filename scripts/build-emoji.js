'use strict';
/**
 * Outil de développement : pré-rend les émojis utilisés dans les images en PNG (assets/emoji),
 * pour que le serveur n'ait besoin d'aucune police d'émojis.
 * Usage : node scripts/build-emoji.js /chemin/NotoColorEmoji.ttf
 */
const fs = require('node:fs');
const path = require('node:path');
const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');
const { EMOJI, fileOf } = require('../src/render/emoji');

const font = process.argv[2] || '/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf';
GlobalFonts.registerFromPath(font, 'EmojiBuild');
const out = path.join(__dirname, '..', 'assets', 'emoji');
fs.mkdirSync(out, { recursive: true });
for (const e of EMOJI) {
  const c = createCanvas(160, 160);
  const x = c.getContext('2d');
  x.font = '128px EmojiBuild';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.fillText(e, 80, 86);
  fs.writeFileSync(path.join(out, fileOf(e)), c.toBuffer('image/png'));
}
console.log(`${EMOJI.length} émojis générés dans ${out}`);
