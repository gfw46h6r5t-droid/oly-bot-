-- Casino : parties, sessions interactives, jackpot communautaire, loterie.
CREATE TABLE casino_games (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  game       TEXT NOT NULL,
  bet        INTEGER NOT NULL,
  payout     INTEGER NOT NULL,
  details    TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_casino_user ON casino_games (guild_id, user_id, id DESC);
CREATE INDEX idx_casino_time ON casino_games (guild_id, created_at);

CREATE TABLE casino_sessions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  game       TEXT NOT NULL,
  bet        INTEGER NOT NULL,
  state      TEXT NOT NULL DEFAULT '{}',
  status     TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  created_at INTEGER NOT NULL
);
-- Une seule partie interactive ouverte par membre (anti-abus).
CREATE UNIQUE INDEX uq_casino_open_session ON casino_sessions (guild_id, user_id) WHERE status = 'open';

CREATE TABLE casino_jackpot (
  guild_id        TEXT PRIMARY KEY,
  pool            INTEGER NOT NULL DEFAULT 0 CHECK (pool >= 0),
  last_winner_id  TEXT,
  last_win_amount INTEGER NOT NULL DEFAULT 0,
  last_win_at     INTEGER NOT NULL DEFAULT 0,
  total_won       INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE lottery_rounds (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id     TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','drawn')),
  ticket_price INTEGER NOT NULL,
  pool         INTEGER NOT NULL DEFAULT 0,
  ends_at      INTEGER NOT NULL,
  winner_id    TEXT,
  prize        INTEGER,
  drawn_at     INTEGER,
  created_at   INTEGER NOT NULL
);
CREATE INDEX idx_lottery_open ON lottery_rounds (guild_id, status);

CREATE TABLE lottery_tickets (
  round_id INTEGER NOT NULL REFERENCES lottery_rounds(id) ON DELETE CASCADE,
  user_id  TEXT NOT NULL,
  qty      INTEGER NOT NULL CHECK (qty > 0),
  PRIMARY KEY (round_id, user_id)
);
