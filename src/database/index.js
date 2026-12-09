'use strict';
const { AsyncLocalStorage } = require('node:async_hooks');
const { Mutex } = require('../utils/mutex');
const { SqliteDriver } = require('./drivers/sqlite');

/**
 * Couche d'accès aux données.
 *  - Toutes les opérations sont sérialisées (une connexion SQLite = un seul writer).
 *  - `transaction(fn)` est atomique : tout ou rien. Les appels db.* faits dans `fn`
 *    rejoignent automatiquement la transaction (AsyncLocalStorage), et une
 *    transaction imbriquée est simplement absorbée par la transaction parente.
 *  - L'API est asynchrone pour permettre un pilote PostgreSQL sans réécrire les services.
 */
class Database {
  constructor(driver) {
    this.driver = driver;
    this.dialect = driver.dialect;
    this.lock = new Mutex();
    this.als = new AsyncLocalStorage();
  }

  static open(file) {
    return new Database(new SqliteDriver(file).open());
  }

  /** Vrai si l'appel s'exécute à l'intérieur d'une transaction ouverte. */
  get inTransaction() { return this._direct(); }

  _direct() {
    const store = this.als.getStore();
    return Boolean(store && store.active);
  }

  _op(name, ...args) {
    if (this._direct()) return Promise.resolve().then(() => this.driver[name](...args));
    return this.lock.runExclusive(() => this.driver[name](...args));
  }

  exec(sql) { return this._op('exec', sql); }
  run(sql, params) { return this._op('run', sql, params); }
  get(sql, params) { return this._op('get', sql, params); }
  all(sql, params) { return this._op('all', sql, params); }

  /** INSERT et retourne l'identifiant créé. */
  async insert(sql, params) { return (await this.run(sql, params)).lastInsertRowid; }

  transaction(fn) {
    if (this._direct()) return Promise.resolve().then(fn);
    return this.lock.runExclusive(async () => {
      this.driver.begin();
      const store = { active: true };
      try {
        const result = await this.als.run(store, fn);
        store.active = false;
        this.driver.commit();
        return result;
      } catch (err) {
        store.active = false;
        try { this.driver.rollback(); } catch { /* déjà annulée */ }
        throw err;
      }
    });
  }

  backupTo(file) { return this.lock.runExclusive(() => this.driver.backupTo(file)); }
  close() { return this.lock.runExclusive(() => this.driver.close()); }
}

module.exports = { Database };
