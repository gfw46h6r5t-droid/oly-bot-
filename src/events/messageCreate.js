'use strict';
const log = require('../utils/logger');
const { handleMessage } = require('../moderation/handlers');
const levels = require('../levels/handler');

module.exports = {
  name: 'messageCreate',
  async execute(message, client) {
    let violation = null;
    try { violation = await handleMessage(client.ctx, message); } catch (err) { log.error('AutoMod : erreur de traitement', err); }
    if (violation && violation.action !== 'report') return; // message supprimé / sanctionné : ni XP ni réponse d'Oly
    try { await levels.handleMessage(client.ctx, message); } catch (err) { log.error('Niveaux : erreur de traitement', err); }
    try { await client.ctx.chat.handle(message); } catch (err) { log.error('Chat Oly : erreur de traitement', err); }
  },
};
