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
  const FULL_INTENTS = [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent, GatewayIntentBits.GuildVoiceStates, GatewayIntentBits.GuildInvites];
  const BASE_INTENTS = [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.GuildVoiceStates, GatewayIntentBits.GuildInvites];
  const commands = loadCommands();
  const events = fs.readdirSync(path.join(__dirname, 'events')).filter((f) => f.endsWith('.js')).map((f) => require(path.join(__dirname, 'events', f)));

  /** Construit un client. `limited` = intents privilégiés indisponibles (modération réduite). */
  function buildClient(intents, limited) {
    const c = new Client({ intents, partials: [Partials.Channel], allowedMentions: { parse: [] } });
    c.ctx = ctx;
    c.limited = limited;
    c.commands = commands;
    c.scheduler = createScheduler(ctx, {
      onEvent: createNotifier(c, ctx),
      backup: { dir: env.backupDir, keep: env.backupKeep, intervalMs: env.backupIntervalHours * 3_600_000 },
    });
    for (const event of events) c[event.once ? 'once' : 'on'](event.name, (...args) => event.execute(...args, c));
    c.on('error', (err) => log.error('Erreur client Discord', err));
    c.on('warn', (m) => log.warn(m));
    return c;
  }
  let client = buildClient(FULL_INTENTS, false);
  setInterval(() => { ctx.automod.sweep(Date.now()); ctx.protection.sweep(Date.now()); }, 5 * 60_000).unref();
  setInterval(() => { ctx.stats.flush().catch((e) => log.warn(`Statistiques : écriture différée (${e.message})`)); }, 60_000).unref();
  setInterval(() => { ctx.stats.prune().catch(() => {}); }, 6 * 3_600_000).unref();

  process.on('unhandledRejection', (err) => log.error('unhandledRejection', err));
  process.on('uncaughtException', (err) => log.error('uncaughtException', err));

  let stopping = false;
  const shutdown = async (signal) => {
    if (stopping) return;
    stopping = true;
    log.info(`${signal} reçu : arrêt propre…`);
    client.scheduler.stop();
    try { await ctx.stats.flush(); } catch (e) { log.warn('Statistiques non enregistrées', e.message); }
    try { await createBackup(db, env.backupDir, env.backupKeep, 'shutdown'); } catch (e) { log.warn('Sauvegarde d\'arrêt impossible', e.message); }
    await client.destroy();
    await db.close();
    process.exit(0);
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  try {
    await client.login(env.token);
  } catch (err) {
    if (!/disallowed intents|DisallowedIntents/i.test(`${err?.code} ${err?.message}`)) throw err;
    // Intents privilégiés non activés sur le portail développeur : on démarre quand même (sans AutoMod/anti-raid complets).
    log.warn('Intents privilégiés non activés : démarrage en mode limité. Active « Server Members Intent » et « Message Content Intent » (portail développeur → Bot) puis redémarre.');
    await client.destroy().catch(() => {});
    client = buildClient(BASE_INTENTS, true);
    await client.login(env.token);
  }
}

main().catch((err) => {
  log.error('Démarrage impossible', err);
  process.exit(1);
});
