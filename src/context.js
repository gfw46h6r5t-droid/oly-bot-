'use strict';
const createSettings = require('./systems/settings');
const createAudit = require('./systems/audit');
const createAccounts = require('./economy/accounts');
const createInflation = require('./economy/inflation');
const createRewards = require('./economy/rewards');
const createJobs = require('./economy/jobs');
const createShop = require('./economy/shop');
const createLoans = require('./economy/loans');
const createCompanies = require('./economy/companies');
const createBankruptcy = require('./economy/bankruptcy');
const createLeaderboard = require('./economy/leaderboard');
const createBanking = require('./economy/banking');
const createEconomyAdmin = require('./economy/admin');
const createMarket = require('./market/market');
const createCasino = require('./casino/casino');
const createProperty = require('./property/property');
const createModeration = require('./moderation/moderation');
const createTickets = require('./tickets/tickets');
const createLevels = require('./levels/levels');
const createRob = require('./economy/rob');
const createStats = require('./stats/stats');
const createProfile = require('./profile/profile');
const createGrowth = require('./growth/growth');
const createAccess = require('./access/access');
const { createAutomod } = require('./moderation/automod');
const { createProtection } = require('./moderation/protection');
const { createChat } = require('./chat/chat');
const { createLlm } = require('./chat/llm');
const createLive = require('./casino/live');

/**
 * Construit le contexte applicatif : tous les services partagent la même base et la même horloge.
 * `now` est injectable pour les tests.
 */
function createContext({ db, now = () => Date.now(), llm = createLlm() }) {
  const ctx = { db, now };
  ctx.settings = createSettings(ctx);
  ctx.audit = createAudit(ctx);
  ctx.accounts = createAccounts(ctx);
  ctx.inflation = createInflation(ctx);
  ctx.rewards = createRewards(ctx);
  ctx.jobs = createJobs(ctx);
  ctx.shop = createShop(ctx);
  ctx.loans = createLoans(ctx);
  ctx.companies = createCompanies(ctx);
  ctx.bankruptcy = createBankruptcy(ctx);
  ctx.leaderboard = createLeaderboard(ctx);
  ctx.banking = createBanking(ctx);
  ctx.ecoAdmin = createEconomyAdmin(ctx);
  ctx.market = createMarket(ctx);
  ctx.casino = createCasino(ctx);
  ctx.property = createProperty(ctx);
  ctx.moderation = createModeration(ctx);
  ctx.tickets = createTickets(ctx);
  ctx.levels = createLevels(ctx);
  ctx.rob = createRob(ctx);
  ctx.stats = createStats(ctx);
  ctx.profile = createProfile(ctx);
  ctx.growth = createGrowth(ctx);
  ctx.access = createAccess(ctx);
  ctx.automod = createAutomod();
  ctx.protection = createProtection();
  ctx.chat = createChat(ctx, { llm });
  ctx.live = createLive(ctx);
  return ctx;
}

module.exports = { createContext };
