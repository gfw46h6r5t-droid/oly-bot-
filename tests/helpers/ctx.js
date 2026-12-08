'use strict';
const { Database } = require('../../src/database');
const { migrate } = require('../../src/database/migrator');
const { createContext } = require('../../src/context');

/** Contexte de test : base en mémoire + horloge contrôlable. */
async function makeCtx(start = Date.UTC(2026, 0, 1)) {
  const clock = { t: start };
  const db = Database.open(':memory:');
  await migrate(db);
  const ctx = createContext({ db, now: () => clock.t });
  ctx.scheduler = require('../../src/systems/scheduler').createScheduler(ctx);
  ctx.clock = clock;
  ctx.advance = (ms) => { clock.t += ms; };
  return ctx;
}
const G = 'guild1';
const [A, B, C] = ['userA', 'userB', 'userC'];
const H = 3_600_000;
const DAY = 24 * H;
module.exports = { makeCtx, G, A, B, C, H, DAY };
