'use strict';
// Données créées automatiquement la première fois qu'un serveur utilise le bot.
module.exports = {
  jobs: [
    { name: 'Livreur', emoji: '🛵', description: 'Livre des colis dans toute la ville.', payMin: 80, payMax: 160, minWorks: 0 },
    { name: 'Caissier', emoji: '🛒', description: 'Tient la caisse d\'un supermarché.', payMin: 120, payMax: 220, minWorks: 5 },
    { name: 'Développeur', emoji: '💻', description: 'Écrit du code pour des clients exigeants.', payMin: 250, payMax: 450, minWorks: 20 },
    { name: 'Ingénieur', emoji: '🛠️', description: 'Conçoit et supervise de grands projets.', payMin: 450, payMax: 800, minWorks: 50 },
    { name: 'Directeur', emoji: '🏛️', description: 'Dirige une grande organisation.', payMin: 800, payMax: 1400, minWorks: 120 },
  ],
  items: [
    { name: 'Café', emoji: '☕', description: 'Un petit plaisir du quotidien.', price: 25, stock: null },
    { name: 'Montre en or', emoji: '⌚', description: 'Un signe extérieur de richesse.', price: 5000, stock: null },
    { name: 'Smartphone', emoji: '📱', description: 'Dernier cri.', price: 1200, stock: null },
    { name: 'Trophée', emoji: '🏆', description: 'Réservé aux plus ambitieux.', price: 20000, stock: 50 },
  ],
};
