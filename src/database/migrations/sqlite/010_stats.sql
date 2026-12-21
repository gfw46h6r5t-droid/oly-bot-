-- Statistiques d'activité (jour civil, fuseau Europe/Paris).
-- Détail par membre et par salon : messages et secondes passées en vocal.
CREATE TABLE activity_uc (
  guild_id   TEXT NOT NULL,
  day        TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  messages   INTEGER NOT NULL DEFAULT 0,
  voice_sec  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (guild_id, day, user_id, channel_id)
);
CREATE INDEX idx_activity_uc_user ON activity_uc (guild_id, user_id, day);
CREATE INDEX idx_activity_uc_channel ON activity_uc (guild_id, channel_id, day);

-- Arrivées et départs par jour.
CREATE TABLE activity_daily (
  guild_id TEXT NOT NULL,
  day      TEXT NOT NULL,
  joins    INTEGER NOT NULL DEFAULT 0,
  leaves   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (guild_id, day)
);

-- Émojis utilisés dans les messages.
CREATE TABLE activity_emoji (
  guild_id TEXT NOT NULL,
  day      TEXT NOT NULL,
  user_id  TEXT NOT NULL,
  emoji    TEXT NOT NULL,
  uses     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (guild_id, day, user_id, emoji)
);
CREATE INDEX idx_activity_emoji_day ON activity_emoji (guild_id, day);

CREATE INDEX IF NOT EXISTS idx_tx_guild_time ON transactions (guild_id, created_at);
CREATE INDEX IF NOT EXISTS idx_trades_guild_time ON trades (guild_id, created_at);
CREATE INDEX IF NOT EXISTS idx_cases_guild_time ON mod_cases (guild_id, created_at);
