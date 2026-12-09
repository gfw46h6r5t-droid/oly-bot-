-- Tickets de support et signalements.
CREATE TABLE ticket_categories (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id        TEXT NOT NULL,
  name            TEXT NOT NULL,
  emoji           TEXT,
  description     TEXT NOT NULL DEFAULT '',
  role_id         TEXT,
  welcome_message TEXT,
  created_at      INTEGER NOT NULL,
  UNIQUE (guild_id, name)
);

CREATE TABLE tickets (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id     TEXT NOT NULL,
  number       INTEGER NOT NULL,
  channel_id   TEXT,
  user_id      TEXT NOT NULL,
  category_id  INTEGER,
  subject      TEXT NOT NULL DEFAULT '',
  details      TEXT NOT NULL DEFAULT '',
  status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed','deleted')),
  claimed_by   TEXT,
  created_at   INTEGER NOT NULL,
  closed_at    INTEGER,
  closed_by    TEXT,
  close_reason TEXT,
  UNIQUE (guild_id, number)
);
CREATE INDEX idx_tickets_user ON tickets (guild_id, user_id, status);
CREATE INDEX idx_tickets_channel ON tickets (channel_id);

CREATE TABLE reports (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id       TEXT NOT NULL,
  reporter_id    TEXT NOT NULL,
  target_user_id TEXT NOT NULL,
  message_link   TEXT,
  reason         TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','dismissed')),
  handled_by     TEXT,
  channel_id     TEXT,
  message_id     TEXT,
  created_at     INTEGER NOT NULL,
  handled_at     INTEGER
);
CREATE INDEX idx_reports_guild ON reports (guild_id, status);
CREATE INDEX idx_reports_reporter ON reports (guild_id, reporter_id, created_at);
