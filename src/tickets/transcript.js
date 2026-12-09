'use strict';

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fmtDate = (ms) => new Date(ms).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' });

/** Page HTML autonome (aucune ressource externe) avec l'historique d'un ticket. */
function renderTranscript({ ticket, guildName, categoryName, messages }) {
  const rows = messages.map((m) => {
    const files = [...(m.attachments?.values?.() ?? [])].map((a) => `<div class="att">📎 <a href="${esc(a.url)}">${esc(a.name ?? 'fichier')}</a></div>`).join('');
    const embeds = (m.embeds ?? []).map((e) => `<div class="emb">${esc(e.title ?? e.data?.title ?? '')} ${esc(e.description ?? e.data?.description ?? '')}</div>`).join('');
    return `<div class="msg${m.author?.bot ? ' bot' : ''}"><div class="meta"><b>${esc(m.author?.username ?? 'inconnu')}</b>${m.author?.bot ? ' <span class="tag">BOT</span>' : ''} <span class="date">${esc(fmtDate(m.createdTimestamp ?? 0))}</span></div>`
      + `<div class="txt">${esc(m.content ?? '').replace(/\n/g, '<br>')}</div>${embeds}${files}</div>`;
  }).join('\n');
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>Ticket #${ticket.number}</title><style>
body{font-family:system-ui,sans-serif;background:#1e2230;color:#e6e9f2;max-width:900px;margin:0 auto;padding:24px}
h1{font-size:20px}.info{color:#9aa3b8;font-size:14px;margin-bottom:20px}.msg{padding:8px 0;border-bottom:1px solid #2f3547}
.date{color:#7e879c;font-size:12px}.tag{background:#2b6cff;border-radius:3px;font-size:10px;padding:1px 4px}.emb{border-left:3px solid #2b6cff;padding:4px 8px;margin:4px 0;color:#c4cadb}
a{color:#7aa7ff}</style></head><body><h1>Ticket #${ticket.number} — ${esc(ticket.subject)}</h1>
<div class="info">Serveur : ${esc(guildName)} · Catégorie : ${esc(categoryName ?? '—')} · Membre : ${esc(ticket.user_id)} · Ouvert le ${esc(fmtDate(ticket.created_at))}${ticket.closed_at ? ` · Fermé le ${esc(fmtDate(ticket.closed_at))}` : ''} · ${messages.length} message(s)</div>
${rows || '<p>Aucun message.</p>'}</body></html>`;
}

/** Récupère l'historique d'un salon (du plus ancien au plus récent), 1000 messages maximum. */
async function fetchHistory(channel, { max = 1000 } = {}) {
  const all = [];
  let before;
  while (all.length < max) {
    const batch = await channel.messages.fetch({ limit: 100, ...(before ? { before } : {}) });
    const arr = [...batch.values()];
    if (!arr.length) break;
    all.push(...arr);
    before = arr.at(-1).id;
    if (arr.length < 100) break;
  }
  return all.slice(0, max).reverse();
}

module.exports = { renderTranscript, fetchHistory, esc };
