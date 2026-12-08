-- Schéma complet (généré par `npm run schema`). La source de vérité reste src/database/migrations/.

-- ── 001_core ──
-- Fondations : réglages par serveur, état global, journal d'audit.
CREATE TABLE guild_settings (
  guild_id   TEXT PRIMARY KEY,
  data       TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL
);

CREATE TABLE guild_state (
  guild_id          TEXT PRIMARY KEY,
  treasury          INTEGER NOT NULL DEFAULT 0 CHECK (treasury >= 0),
  inflation_index   REAL    NOT NULL DEFAULT 1.0 CHECK (inflation_index > 0),
  last_inflation_at INTEGER NOT NULL DEFAULT 0,
  last_interest_at  INTEGER NOT NULL DEFAULT 0,
  seeded            INTEGER NOT NULL DEFAULT 0,
  created_at        INTEGER NOT NULL
);

CREATE TABLE audit_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  actor_id   TEXT,
  action     TEXT NOT NULL,
  details    TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_audit_guild ON audit_log (guild_id, id DESC);

-- ── 002_economy ──
-- Économie : métiers, comptes, transactions, entreprises, prêts, boutique, inventaire.
CREATE TABLE jobs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id    TEXT NOT NULL,
  name        TEXT NOT NULL COLLATE NOCASE,
  emoji       TEXT NOT NULL DEFAULT '💼',
  description TEXT NOT NULL DEFAULT '',
  pay_min     INTEGER NOT NULL CHECK (pay_min >= 0),
  pay_max     INTEGER NOT NULL CHECK (pay_max >= pay_min),
  min_works   INTEGER NOT NULL DEFAULT 0 CHECK (min_works >= 0),
  UNIQUE (guild_id, name)
);

CREATE TABLE users (
  guild_id         TEXT NOT NULL,
  user_id          TEXT NOT NULL,
  wallet           INTEGER NOT NULL DEFAULT 0 CHECK (wallet >= 0),
  bank             INTEGER NOT NULL DEFAULT 0 CHECK (bank >= 0),
  job_id           INTEGER REFERENCES jobs(id) ON DELETE SET NULL,
  works_count      INTEGER NOT NULL DEFAULT 0,
  last_work_at     INTEGER NOT NULL DEFAULT 0,
  last_daily_at    INTEGER NOT NULL DEFAULT 0,
  last_weekly_at   INTEGER NOT NULL DEFAULT 0,
  last_monthly_at  INTEGER NOT NULL DEFAULT 0,
  daily_streak     INTEGER NOT NULL DEFAULT 0,
  bankrupt_until   INTEGER NOT NULL DEFAULT 0,
  created_at       INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id)
);
CREATE INDEX idx_users_wealth ON users (guild_id, (wallet + bank) DESC);

CREATE TABLE transactions (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id        TEXT NOT NULL,
  user_id         TEXT NOT NULL,
  type            TEXT NOT NULL,
  wallet_delta    INTEGER NOT NULL DEFAULT 0,
  bank_delta      INTEGER NOT NULL DEFAULT 0,
  wallet_after    INTEGER NOT NULL,
  bank_after      INTEGER NOT NULL,
  counterparty_id TEXT,
  note            TEXT,
  created_at      INTEGER NOT NULL
);
CREATE INDEX idx_tx_user ON transactions (guild_id, user_id, id DESC);
CREATE INDEX idx_tx_type ON transactions (guild_id, type, created_at);

CREATE TABLE companies (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id        TEXT NOT NULL,
  owner_id        TEXT NOT NULL,
  name            TEXT NOT NULL COLLATE NOCASE,
  description     TEXT NOT NULL DEFAULT '',
  logo_url        TEXT,
  treasury        INTEGER NOT NULL DEFAULT 0 CHECK (treasury >= 0),
  status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','bankrupt')),
  missed_payrolls INTEGER NOT NULL DEFAULT 0,
  last_payroll_at INTEGER NOT NULL,
  created_at      INTEGER NOT NULL,
  UNIQUE (guild_id, name)
);
CREATE INDEX idx_companies_owner ON companies (guild_id, owner_id, status);

CREATE TABLE company_employees (
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  salary     INTEGER NOT NULL CHECK (salary >= 0),
  hired_at   INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id)
);
CREATE INDEX idx_employees_company ON company_employees (company_id);

CREATE TABLE loans (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id     TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  principal    INTEGER NOT NULL CHECK (principal > 0),
  balance      INTEGER NOT NULL CHECK (balance >= 0),
  interest_pct REAL NOT NULL,
  due_at       INTEGER NOT NULL,
  status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','repaid','defaulted','bankrupt')),
  created_at   INTEGER NOT NULL,
  closed_at    INTEGER
);
CREATE INDEX idx_loans_user ON loans (guild_id, user_id, status);
CREATE INDEX idx_loans_due ON loans (status, due_at);

CREATE TABLE shop_items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id    TEXT NOT NULL,
  name        TEXT NOT NULL COLLATE NOCASE,
  emoji       TEXT NOT NULL DEFAULT '📦',
  description TEXT NOT NULL DEFAULT '',
  price       INTEGER NOT NULL CHECK (price >= 0),
  stock       INTEGER CHECK (stock IS NULL OR stock >= 0),
  role_id     TEXT,
  active      INTEGER NOT NULL DEFAULT 1,
  UNIQUE (guild_id, name)
);

CREATE TABLE inventory (
  guild_id TEXT NOT NULL,
  user_id  TEXT NOT NULL,
  item_id  INTEGER NOT NULL REFERENCES shop_items(id) ON DELETE CASCADE,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (guild_id, user_id, item_id)
);
