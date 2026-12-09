'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { Client, GatewayIntentBits, Partials } = require('discord.js');
const { env, requireDiscordEnv } = require('./config/env');
const log = require('./utils/logger');
const { Database } = require('./database');
const { migrate } = require('./database/migrator');
const { createBackup } = require('./systems/backup');
const { createContext } = require('./context');
const { loadCommands } = require('./systems/commandLoader');
const { createScheduler } = require('./systems/scheduler');
const { createNotifier } = require('./systems/notifier');

async function main() {
  requireDiscordEnv();
  log.info(`Base de données : ${env.databasePath}${env.onRailway ? ' (Railway)' : ''}`);

  const db = Database.open(env.databasePath);
  await migrate(db, {
    beforeApply: async (ids) => {
      const file = await createBackup(db, env.backupDir, env.backupKeep, 'pre-migration');
      log.info(`Sauvegarde avant migration (${ids.join(', ')}) : ${file}`);
    },
  });

  const ctx = createContext({ db });
  const refunded = await ctx.casino.recoverSessions();
  if (refunded) log.warn(`${refunded} partie(s) de casino interrompue(s) remboursée(s).`);
  const client = new Client({
    // Intents non privilégiés uniquement pour le moment. Les modules Modération / Niveaux
    // ajouteront GuildMembers et MessageContent (à activer sur le portail développeur).
    intents: [GatewayIntentBits.Guilds],
    partials: [Partials.Channel],
    allowedMentions: { parse: [] },
  });
  client.ctx = ctx;
  client.commands = loadCommands();
  client.scheduler = createScheduler(ctx, {
    onEvent: createNotifier(client, ctx),
    backup: { dir: env.backupDir, keep: env.backupKeep, intervalMs: env.backupIntervalHours * 3_600_000 },
  });

  for (const file of fs.readdirSync(path.join(__dirname, 'events')).filter((f) => f.endsWith('.js'))) {
    const event = require(path.join(__dirname, 'events', file));
    client[event.once ? 'once' : 'on'](event.name, (...args) => event.execute(...args, client));
  }

  client.on('error', (err) => log.error('Erreur client Discord', err));
  client.on('warn', (m) => log.warn(m));
  process.on('unhandledRejection', (err) => log.error('unhandledRejection', err));
  process.on('uncaughtException', (err) => log.error('uncaughtException', err));

  let stopping = false;
  const shutdown = async (signal) => {
    if (stopping) return;
    stopping = true;
    log.info(`${signal} reçu : arrêt propre…`);
    client.scheduler.stop();
    try { await createBackup(db, env.backupDir, env.backupKeep, 'shutdown'); } catch (e) { log.warn('Sauvegarde d\'arrêt impossible', e.message); }
    await client.destroy();
    await db.close();
    process.exit(0);
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  await client.login(env.token);
}

main().catch((err) => {
  log.error('Démarrage impossible', err);
  process.exit(1);
});
