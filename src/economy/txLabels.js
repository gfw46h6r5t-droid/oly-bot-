'use strict';
/** Libellés lisibles des types de transactions (historiques, profil). */
const TX_LABELS = {
  start: '🎉 Ouverture du compte', deposit: '🏦 Dépôt', withdraw: '👛 Retrait', transfer_out: '📤 Virement envoyé', transfer_in: '📥 Virement reçu',
  daily: '🎁 Récompense quotidienne', weekly: '🎁 Récompense hebdo', monthly: '🎁 Récompense mensuelle', work: '💼 Travail', salary: '🏢 Salaire',
  interest: '📈 Intérêts', loan: '📜 Prêt', loan_repay: '📜 Remboursement de prêt', seizure: '⚖️ Saisie', refund: '↩️ Remboursement',
  purchase: '🛍️ Achat boutique', sale: '🛍️ Vente boutique', company_create: '🏢 Création d\'entreprise', company_deposit: '🏢 Dépôt en entreprise',
  company_withdraw: '🏢 Retrait d\'entreprise', company_bankrupt: '💥 Faillite d\'entreprise', payroll_failed: '🏢 Salaire impayé',
  bankruptcy: '💥 Faillite', admin_give: '🛠️ Ajout admin', admin_take: '🛠️ Retrait admin', inflation: '📉 Inflation',
  casino_bet: '🎰 Mise au casino', casino_win: '🎰 Gain au casino', casino_refund: '🎰 Mise remboursée', blackjack: '🃏 Blackjack', poker: '🃏 Vidéo poker',
  crash: '🚀 Crash', lottery: '🎟️ Loterie', lottery_ticket: '🎟️ Ticket de loterie', lottery_win: '🎟️ Gain à la loterie',
  invest_buy: '📈 Achat d\'actifs', invest_sell: '📈 Vente d\'actifs', stock: '📈 Bourse', crypto: '🪙 Crypto', dividend: '💸 Dividendes', earnings: '💸 Résultats',
  order_reserve: '📈 Ordre réservé', order_filled: '📈 Ordre exécuté', order_refund: '📈 Ordre remboursé', order_expired: '📈 Ordre expiré',
  delist_payout: '📈 Rachat d\'actions', market_bankrupt: '💥 Faillite d\'une société',
  property_buy: '🏠 Achat immobilier', property_sell: '🏠 Vente immobilière', property_rent: '🏠 Loyers',
  invite_reward: '📣 Récompense d\'invitation', bump_reward: '⏫ Récompense de bump', weekly_invites_prize: '🏆 Meilleur inviteur de la semaine',
  level_reward: '⭐ Récompense de niveau', rob_gain: '🦹 Vol réussi', rob_victim: '🦹 Volé', rob_fine: '🚓 Amende', rob_compensation: '🚓 Dédommagement',
};
const txLabel = (type) => TX_LABELS[type] ?? `• ${type}`;
module.exports = { TX_LABELS, txLabel };
