-- Niveaux : expérience par membre, récompenses de rôles et bonus d'XP.
CREATE TABLE level_users (
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  xp         INTEGER NOT NULL DEFAULT 0 CHECK (xp >= 0),
  level      INTEGER NOT NULL DEFAULT 0,
  messages   INTEGER NOT NULL DEFAULT 0,
  last_xp_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (guild_id, user_id)
);
CREATE INDEX idx_level_rank ON level_users (guild_id, xp DESC);

CREATE TABLE level_rewards (
  guild_id TEXT NOT NULL,
  level    INTEGER NOT NULL,
  role_id  TEXT NOT NULL,
  PRIMARY KEY (guild_id, level)
);

CREATE TABLE level_boosts (
  guild_id    TEXT NOT NULL,
  target_type TEXT NOT NULL CHECK (target_type IN ('role','channel')),
  target_id   TEXT NOT NULL,
  multiplier  REAL NOT NULL CHECK (multiplier > 0),
  PRIMARY KEY (guild_id, target_type, target_id)
);
