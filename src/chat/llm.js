'use strict';
const { env } = require('../config/env');
const log = require('../utils/logger');

let warnedNoKey = false;

/** Appel à l'API Anthropic (Messages). Retourne le texte, ou null si indisponible (aucune clé, erreur réseau, quota…). */
function createLlm({ fetchImpl = globalThis.fetch, apiKey = env.anthropicKey, model = env.anthropicModel } = {}) {
  return {
    available: () => !!apiKey,
    model,
    async complete({ system, prompt, maxTokens = 300 }) {
      if (!apiKey) {
        if (!warnedNoKey) { warnedNoKey = true; log.warn('Chat « Oly » : ANTHROPIC_API_KEY absente, le bot ne répondra pas dans le chat.'); }
        return null;
      }
      try {
        const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
          body: JSON.stringify({ model, max_tokens: maxTokens, system, messages: [{ role: 'user', content: prompt }] }),
          signal: AbortSignal.timeout(20_000),
        });
        if (!res.ok) { log.warn(`Chat « Oly » : l'API a répondu ${res.status}`); return null; }
        const data = await res.json();
        return data.content?.filter((b) => b.type === 'text').map((b) => b.text).join('').trim() || null;
      } catch (err) {
        log.warn(`Chat « Oly » : appel impossible (${err.message})`);
        return null;
      }
    },
  };
}

module.exports = { createLlm };
