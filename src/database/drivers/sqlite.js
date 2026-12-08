'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

/**
 * Pilote SQLite (module natif `node:sqlite`, aucune dépendance native à compiler).
 * Interface minimale : un futur pilote PostgreSQL devra exposer les mêmes méthodes
 * (open, exec, run, get, all, begin, commit, rollback, backupTo, close).
 */
class SqliteDriver {
  constructor(file) {
    this.file = file;
    this.dialect = 'sqlite';
    this.stmts = new Map();
  }

  open() {
    if (this.file !== ':memory:') fs.mkdirSync(path.dirname(this.file), { recursive: true });
    this.db = new DatabaseSync(this.file);
    this.db.exec('PRAGMA journal_mode = WAL');
    this.db.exec('PRAGMA synchronous = NORMAL');
    this.db.exec('PRAGMA foreign_keys = ON');
    this.db.exec('PRAGMA busy_timeout = 5000');
    return this;
  }

  _stmt(sql) {
    let s = this.stmts.get(sql);
    if (!s) {
      s = this.db.prepare(sql);
      if (this.stmts.size > 500) this.stmts.clear();
      this.stmts.set(sql, s);
    }
    return s;
  }

  static _params(params) {
    return params.map((p) => (p === undefined ? null : typeof p === 'boolean' ? Number(p) : p));
  }

  exec(sql) { this.db.exec(sql); }
  run(sql, params = []) {
    const r = this._stmt(sql).run(...SqliteDriver._params(params));
    return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
  }
  get(sql, params = []) { return this._stmt(sql).get(...SqliteDriver._params(params)); }
  all(sql, params = []) { return this._stmt(sql).all(...SqliteDriver._params(params)); }

  begin() { this.db.exec('BEGIN IMMEDIATE'); }
  commit() { this.db.exec('COMMIT'); }
  rollback() { this.db.exec('ROLLBACK'); }

  /** Copie cohérente de la base (utilisable à chaud). */
  backupTo(file) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (fs.existsSync(file)) fs.unlinkSync(file);
    this.db.prepare('VACUUM INTO ?').run(file);
  }

  close() {
    this.stmts.clear();
    if (this.db?.isOpen) this.db.close();
  }
}

module.exports = { SqliteDriver };
