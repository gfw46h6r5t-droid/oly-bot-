'use strict';
const { env } = require('../config/env');

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const threshold = LEVELS[env.logLevel] ?? LEVELS.info;

/** Supprime le token Discord de tout texte journalisé. */
function redact(text) {
  let out = String(text);
  if (env.token) out = out.split(env.token).join('[REDACTED]');
  return out;
}

function write(level, args) {
  if (LEVELS[level] < threshold) return;
  const line = args.map((a) => (a instanceof Error ? a.stack || a.message : typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
  const out = `${new Date().toISOString()} [${level.toUpperCase()}] ${redact(line)}`;
  (level === 'error' || level === 'warn' ? console.error : console.log)(out);
}

module.exports = {
  debug: (...a) => write('debug', a),
  info: (...a) => write('info', a),
  warn: (...a) => write('warn', a),
  error: (...a) => write('error', a),
  redact,
};
