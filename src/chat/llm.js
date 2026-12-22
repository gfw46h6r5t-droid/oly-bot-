'use strict';
const { env } = require('../config/env');
const log = require('../utils/logger');

let warnedNoKey = false;

/** Appel à l'API Anthropic (Messages). Retourne le texte, ou null si indisponible (aucune clé, erreur réseau, quota…). */
function createLlm({ fetchImpl = globalThis.fetch, apiKey = env.anthropicKey, model = env.anthropicModel } = {}) {
  async function call(body) {
    if (!apiKey) {
      if (!warnedNoKey) { warnedNoKey = true; log.warn('Chat « Oly » : ANTHROPIC_API_KEY absente, le bot ne répondra pas dans le chat.'); }
      return null;
    }
    try {
      const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model, ...body }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) { log.warn(`Chat « Oly » : l'API a répondu ${res.status}`); return null; }
      return await res.json();
    } catch (err) {
      log.warn(`Chat « Oly » : appel impossible (${err.message})`);
      return null;
    }
  }
  const textOf = (data) => data?.content?.filter((b) => b.type === 'text').map((b) => b.text).join('').trim() || null;

  return {
    available: () => !!apiKey,
    model,
    /** Réponse simple. */
    async complete({ system, prompt, maxTokens = 300 }) {
      return textOf(await call({ max_tokens: maxTokens, system, messages: [{ role: 'user', content: prompt }] }));
    },
    /** Réponse avec outils : { text, calls: [{ id, input }], content } ou null en cas de panne. */
    async run({ system, messages, tools, maxTokens = 800 }) {
      const data = await call({ max_tokens: maxTokens, system, messages, tools });
      if (!data?.content) return null;
      if (data.stop_reason === 'max_tokens') return { text: textOf(data), calls: [], content: data.content }; // appel d'outil peut-être tronqué
      return { text: textOf(data), calls: data.content.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, name: b.name, input: b.input })), content: data.content };
    },
  };
}

module.exports = { createLlm };
