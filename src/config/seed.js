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
  // Actions fictives (cotées dès la création du serveur ; supprimables par un admin).
  stocks: [
    { symbol: 'NVT', name: 'Nova Technologies', sector: 'Technologie', price: 120, shares: 100000, vol: 2.2, yield: 0.15, margin: 0.12, description: 'Logiciels et intelligence artificielle.' },
    { symbol: 'AGR', name: 'AgriPlus', sector: 'Agriculture', price: 45, shares: 100000, vol: 1.2, yield: 0.3, margin: 0.2, description: 'Production agricole et agroalimentaire.' },
    { symbol: 'ENX', name: 'Énergix', sector: 'Énergie', price: 80, shares: 100000, vol: 1.8, yield: 0.25, margin: 0.18, description: 'Énergies renouvelables et réseaux électriques.' },
    { symbol: 'BNK', name: 'Banque Aurore', sector: 'Finance', price: 200, shares: 100000, vol: 1.0, yield: 0.2, margin: 0.15, description: 'Banque de détail et d\'investissement.' },
    { symbol: 'MDX', name: 'MediCore', sector: 'Santé', price: 95, shares: 100000, vol: 1.5, yield: 0.15, margin: 0.12, description: 'Laboratoires pharmaceutiques et matériel médical.' },
    { symbol: 'LUX', name: 'LuxVoyage', sector: 'Luxe', price: 310, shares: 100000, vol: 2.8, yield: 0.1, margin: 0.1, description: 'Hôtellerie et voyages de luxe.' },
  ],
  // Cryptomonnaies fictives (aucun lien avec de vrais cours).
  cryptos: [
    { symbol: 'BTC', name: 'Bitcoin virtuel', price: 45000, supply: 21000000, vol: 4.5, liquidity: 2000000, description: 'La référence du marché virtuel.' },
    { symbol: 'ETH', name: 'Ethereum virtuel', price: 2400, supply: 120000000, vol: 5.5, liquidity: 1500000, description: 'Plateforme de contrats intelligents fictive.' },
    { symbol: 'NOVA', name: 'Nova Coin', price: 12.5, supply: 500000000, vol: 8, liquidity: 500000, description: 'Altcoin à croissance rapide.' },
    { symbol: 'MEME', name: 'MemeCoin', price: 0.042, supply: 5000000000, vol: 14, liquidity: 200000, description: 'Très volatile : à manier avec prudence.' },
  ],
};
