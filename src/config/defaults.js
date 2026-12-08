'use strict';
// Valeurs par défaut de la configuration d'un serveur (fusionnées avec les réglages enregistrés).
module.exports = {
  modules: {
    economy: true, stocks: true, crypto: true, casino: true,
    moderation: true, tickets: true, levels: true,
  },
  roles: { adminRoleIds: [], modRoleIds: [], supportRoleIds: [] },
  channels: { logChannelId: null, transactionLogChannelId: null },
  economy: {
    currencySymbol: '🪙',
    currencyName: 'pièces',
    startingWallet: 1000,
    startingBank: 0,
    // Récompenses
    dailyAmount: 250,
    dailyStreakBonusPct: 5,
    dailyStreakMax: 10,
    weeklyAmount: 1500,
    monthlyAmount: 6000,
    // Travail
    workCooldownMin: 60,
    // Taxes
    incomeTaxPct: 0,
    transferTaxPct: 2,
    // Transferts
    transferMin: 1,
    transferMax: 1000000,
    transferDailyLimit: 500000,
    confirmAbove: 10000,
    // Banque
    bankInterestDailyPct: 0.1,
    bankInterestDailyCap: 1000,
    // Prêts
    loanEnabled: true,
    loanBaseLimit: 1000,
    loanMaxAmount: 50000,
    loanMaxNetWorthRatio: 3,
    loanInterestDailyPct: 1,
    loanTermDays: 7,
    loanSeizeItemPct: 50,
    // Entreprises
    companyCreationCost: 25000,
    companyMaxPerUser: 1,
    companyMaxEmployees: 10,
    companyMaxSalary: 5000,
    companyRevenuePct: 10,
    companyPayrollIntervalH: 24,
    companyBankruptAfterMissed: 3,
    // Faillite / boutique
    bankruptcyCooldownDays: 7,
    shopSellbackPct: 50,
    // Inflation
    inflationMode: 'manual',
    inflationTargetPerMember: 20000,
    inflationMaxDailyChangePct: 2,
  },
};
