-- Modération : dossier des sanctions (avertissements, sourdines, expulsions, bannissements).
CREATE TABLE mod_cases (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id     TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  moderator_id TEXT,
  action       TEXT NOT NULL CHECK (action IN ('warn','timeout','untimeout','kick','ban','unban','note')),
  reason       TEXT NOT NULL DEFAULT '',
  duration_ms  INTEGER,
  expires_at   INTEGER,
  active       INTEGER NOT NULL DEFAULT 1,
  auto         INTEGER NOT NULL DEFAULT 0,
  rule         TEXT,
  created_at   INTEGER NOT NULL
);
CREATE INDEX idx_cases_user ON mod_cases (guild_id, user_id, action, active);
CREATE INDEX idx_cases_expiry ON mod_cases (action, active, expires_at);
