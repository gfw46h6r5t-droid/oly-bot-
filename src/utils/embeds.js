'use strict';
const { EmbedBuilder } = require('discord.js');
const { colors, icons, brand } = require('../config/theme');

function base(color, title, description) {
  const e = new EmbedBuilder().setColor(color).setFooter({ text: brand }).setTimestamp();
  if (title) e.setTitle(title);
  if (description) e.setDescription(description);
  return e;
}

module.exports = {
  info: (title, description) => base(colors.primary, title, description),
  success: (title, description) => base(colors.success, `${icons.ok} ${title}`, description),
  error: (description, title = 'Action impossible') => base(colors.danger, `${icons.no} ${title}`, description),
  warn: (title, description) => base(colors.warning, `${icons.warn} ${title}`, description),
  gold: (title, description) => base(colors.gold, title, description),
};
