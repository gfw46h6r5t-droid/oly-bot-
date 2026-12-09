'use strict';
const DAY = 86_400_000;

/**
 * Protections serveur à état en mémoire : anti-raid (vague d'arrivées), comptes trop récents,
 * et protection contre la suppression en masse de salons / rôles (« nuke »).
 * Ne fait aucune action : retourne ce qu'il faut faire ; les événements Discord l'exécutent.
 */
function createProtection() {
  const joins = new Map(); // guilde → [{ t, userId }]
  const raidUntil = new Map(); // guilde → fin du mode protection
  const nukes = new Map(); // `${guilde}:${auteur}` → [t]

  function onJoin(guildId, { userId, createdAt }, cfg, now = Date.now()) {
    const out = { raid: null, affected: [], action: cfg.raidAction, young: false, youngAction: cfg.youngAccountAction, ageDays: null };
    if (cfg.minAccountAgeDays > 0 && createdAt) {
      const age = now - createdAt;
      if (age < cfg.minAccountAgeDays * DAY) { out.young = true; out.ageDays = Math.floor(age / DAY); }
    }
    if (!cfg.antiraidEnabled) return out;
    const list = (joins.get(guildId) ?? []).filter((j) => now - j.t <= cfg.raidWindowSec * 1000);
    list.push({ t: now, userId });
    joins.set(guildId, list);
    if ((raidUntil.get(guildId) ?? 0) > now) { out.raid = 'active'; out.affected = [userId]; return out; }
    if (list.length >= cfg.raidJoinThreshold) {
      raidUntil.set(guildId, now + cfg.raidLockdownMinutes * 60_000);
      out.raid = 'started';
      out.affected = list.map((j) => j.userId);
    }
    return out;
  }

  const raidActive = (guildId, now = Date.now()) => (raidUntil.get(guildId) ?? 0) > now;
  const endRaid = (guildId) => raidUntil.delete(guildId);

  /** Une suppression de salon/rôle par `executorId`. `triggered` dès que la limite est atteinte dans la fenêtre. */
  function onDestructive(guildId, executorId, cfg, now = Date.now()) {
    if (!cfg.antinukeEnabled) return { triggered: false, count: 0 };
    const key = `${guildId}:${executorId}`;
    const list = (nukes.get(key) ?? []).filter((t) => now - t <= cfg.nukeWindowSec * 1000);
    list.push(now);
    nukes.set(key, list);
    return { triggered: list.length >= cfg.nukeLimit, count: list.length };
  }

  const resetNuke = (guildId, executorId) => nukes.delete(`${guildId}:${executorId}`);

  function sweep(now = Date.now()) {
    for (const [k, v] of joins) { const kept = v.filter((j) => now - j.t <= 600_000); if (kept.length) joins.set(k, kept); else joins.delete(k); }
    for (const [k, v] of nukes) { const kept = v.filter((t) => now - t <= 3_600_000); if (kept.length) nukes.set(k, kept); else nukes.delete(k); }
    for (const [k, t] of raidUntil) if (t <= now) raidUntil.delete(k);
  }

  return { onJoin, raidActive, endRaid, onDestructive, resetNuke, sweep };
}

module.exports = { createProtection };
