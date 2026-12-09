'use strict';
const log = require('../utils/logger');
const { createBackup } = require('./backup');

const DAY = 86_400_000;
const TICK_MS = 5 * 60_000;

/**
 * Tâches périodiques : intérêts, prêts, saisies, salaires, inflation, sauvegardes.
 * `runGuild` isole les erreurs par serveur ; `tick` est appelable directement en test.
 */
function createScheduler(ctx, { onEvent = () => {}, backup = null } = {}) {
  let timer = null;
  let lastBackup = ctx.now();
  let running = false;

  async function runGuild(guildId) {
    const state = await ctx.db.get('SELECT last_interest_at AS t FROM guild_state WHERE guild_id = ?', [guildId]);
    if (!state) return;
    const events = [];

    if (ctx.now() - state.t >= DAY) {
      await ctx.db.transaction(async () => {
        await ctx.banking.applyBankInterest(guildId);
        await ctx.loans.applyInterest(guildId);
        await ctx.db.run('UPDATE guild_state SET last_interest_at = ? WHERE guild_id = ?', [ctx.now(), guildId]);
      });
    }
    const inflation = await ctx.inflation.runAuto(guildId);
    if (inflation) events.push({ type: 'inflation', ...inflation });
    for (const s of await ctx.loans.processOverdue(guildId)) events.push({ type: 'seizure', ...s });
    for (const p of await ctx.companies.runPayroll(guildId)) {
      if (p.failed) events.push({ type: 'payroll_failed', ...p });
      if (p.bankruptcy) events.push({ type: 'company_bankrupt', ...p.bankruptcy });
    }
    for (const e of await ctx.market.tick(guildId)) events.push(e);
    for (const e of await ctx.property.tick(guildId)) events.push(e);
    for (const c of await ctx.moderation.dueUnbans(guildId)) {
      await ctx.moderation.close(guildId, c.user_id, 'ban');
      await ctx.moderation.record(guildId, { userId: c.user_id, action: 'unban', reason: 'Fin du bannissement temporaire', auto: true });
      events.push({ type: 'unban_due', userId: c.user_id, caseId: c.id });
    }
    const draw = await ctx.casino.lotteryDraw(guildId);
    if (draw) events.push(draw);
    if (events.length) await onEvent(guildId, events);
  }

  async function tick() {
    if (running) return;
    running = true;
    try {
      const guilds = await ctx.db.all('SELECT guild_id FROM guild_state');
      for (const g of guilds) {
        try { await runGuild(g.guild_id); } catch (err) { log.error(`Tâches planifiées en erreur (serveur ${g.guild_id})`, err); }
      }
      if (backup && ctx.now() - lastBackup >= backup.intervalMs) {
        lastBackup = ctx.now();
        const file = await createBackup(ctx.db, backup.dir, backup.keep);
        log.info(`Sauvegarde créée : ${file}`);
      }
    } catch (err) {
      log.error('Planificateur en erreur', err);
    } finally {
      running = false;
    }
  }

  return {
    tick, runGuild,
    start() { timer = setInterval(tick, TICK_MS); timer.unref?.(); setTimeout(tick, 15_000).unref?.(); },
    stop() { if (timer) clearInterval(timer); timer = null; },
  };
}

module.exports = { createScheduler };
