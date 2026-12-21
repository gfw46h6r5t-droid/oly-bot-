-- Croissance : suivi des invitations, récompenses, rappels de bump.
CREATE TABLE invite_joins (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  inviter_id TEXT,
  code       TEXT,
  joined_at  INTEGER NOT NULL,
  left_at    INTEGER,
  fake       INTEGER NOT NULL DEFAULT 0,
  rejoin     INTEGER NOT NULL DEFAULT 0,
  rewarded   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_invite_joins_inviter ON invite_joins (guild_id, inviter_id);
CREATE INDEX idx_invite_joins_user ON invite_joins (guild_id, user_id, id DESC);
CREATE INDEX idx_invite_joins_pending ON invite_joins (rewarded, fake, rejoin, left_at, joined_at);

CREATE TABLE invite_bonus (
  guild_id TEXT NOT NULL,
  user_id  TEXT NOT NULL,
  bonus    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (guild_id, user_id)
);

CREATE TABLE invite_rewards (
  guild_id TEXT NOT NULL,
  count    INTEGER NOT NULL,
  role_id  TEXT NOT NULL,
  PRIMARY KEY (guild_id, count)
);

CREATE TABLE bump_state (
  guild_id     TEXT PRIMARY KEY,
  next_at      INTEGER NOT NULL DEFAULT 0,
  channel_id   TEXT,
  last_user_id TEXT,
  reminded     INTEGER NOT NULL DEFAULT 1,
  total        INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE bump_users (
  guild_id TEXT NOT NULL,
  user_id  TEXT NOT NULL,
  bumps    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (guild_id, user_id)
);
