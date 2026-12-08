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
