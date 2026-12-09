'use strict';
const path = require('node:path');

// Charge .env s'il existe (Node >= 20.12). Sur Railway, les variables sont déjà injectées.
try {
  process.loadEnvFile(path.resolve(process.cwd(), '.env'));
} catch (err) {
  if (err.code !== 'ENOENT') throw err;
}

const int = (v, d) => {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : d;
};
const list = (v) => (v || '').split(',').map((s) => s.trim()).filter(Boolean);

// Sur Railway, un volume monté expose RAILWAY_VOLUME_MOUNT_PATH : on y stocke tout.
const dataDir = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.resolve(process.cwd(), 'data');

const env = {
  token: process.env.DISCORD_TOKEN || '',
  clientId: process.env.DISCORD_CLIENT_ID || '',
  devGuildId: process.env.DISCORD_DEV_GUILD_ID || '',
  dataDir,
  databasePath: process.env.DATABASE_PATH || path.join(dataDir, 'bot.sqlite'),
  backupDir: process.env.BACKUP_DIR || path.join(dataDir, 'backups'),
  backupIntervalHours: int(process.env.BACKUP_INTERVAL_HOURS, 6),
  backupKeep: int(process.env.BACKUP_KEEP, 28),
  autoDeployCommands: process.env.AUTO_DEPLOY_COMMANDS !== 'false',
  anthropicKey: process.env.ANTHROPIC_API_KEY || '',
  anthropicModel: process.env.ANTHROPIC_MODEL || 'claude-haiku-5-5',
  logLevel: process.env.LOG_LEVEL || 'info',
  ownerIds: list(process.env.BOT_OWNER_IDS),
  onRailway: Boolean(process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_VOLUME_MOUNT_PATH),
};

/** Vérifie les variables indispensables au démarrage du bot. */
function requireDiscordEnv({ clientIdOnly = false } = {}) {
  const missing = [];
  if (!clientIdOnly && !env.token) missing.push('DISCORD_TOKEN');
  if (!env.clientId) missing.push('DISCORD_CLIENT_ID');
  if (clientIdOnly && !env.token) missing.push('DISCORD_TOKEN');
  if (missing.length) {
    throw new Error(`Variables d'environnement manquantes : ${missing.join(', ')} (voir .env.example)`);
  }
}

module.exports = { env, requireDiscordEnv };
