-- Accès des nouveaux : règlement à accepter puis rôle à choisir avant de voir les autres salons.
CREATE TABLE access_gate (
  guild_id         TEXT PRIMARY KEY,
  member_role_id   TEXT,
  rules_channel_id TEXT,
  rules_message_id TEXT,
  roles_channel_id TEXT,
  roles_message_id TEXT
);

CREATE TABLE access_choices (
  guild_id TEXT NOT NULL,
  role_id  TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (guild_id, role_id)
);

CREATE TABLE access_accepted (
  guild_id    TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  accepted_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id)
);
