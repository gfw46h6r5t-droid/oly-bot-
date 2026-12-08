'use strict';

/** Exclusion mutuelle FIFO pour du code asynchrone. */
class Mutex {
  constructor() { this._tail = Promise.resolve(); }
  runExclusive(fn) {
    const run = this._tail.then(fn, fn);
    this._tail = run.then(() => undefined, () => undefined);
    return run;
  }
}

/** Un mutex par clé (ex. `${guildId}:${userId}`), nettoyé automatiquement. */
class KeyedLock {
  constructor() { this._tails = new Map(); }
  async run(key, fn) {
    const prev = this._tails.get(key) || Promise.resolve();
    const run = prev.then(fn, fn);
    const tail = run.then(() => undefined, () => undefined);
    this._tails.set(key, tail);
    try {
      return await run;
    } finally {
      if (this._tails.get(key) === tail) this._tails.delete(key);
    }
  }
}

module.exports = { Mutex, KeyedLock };
