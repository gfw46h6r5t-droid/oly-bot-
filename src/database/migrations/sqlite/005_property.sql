-- Immobilier et véhicules : catalogue par serveur, biens possédés, historique des valeurs.
ALTER TABLE guild_state ADD COLUMN property_seeded INTEGER NOT NULL DEFAULT 0;
ALTER TABLE guild_state ADD COLUMN property_updated_at INTEGER NOT NULL DEFAULT 0;

CREATE TABLE properties (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id       TEXT NOT NULL,
  kind           TEXT NOT NULL CHECK (kind IN ('house','apartment','shop','car')),
  name           TEXT NOT NULL COLLATE NOCASE,
  emoji          TEXT NOT NULL DEFAULT '🏠',
  description    TEXT NOT NULL DEFAULT '',
  base_price     INTEGER NOT NULL CHECK (base_price > 0),
  price          INTEGER NOT NULL CHECK (price > 0),
  rent_pct       REAL NOT NULL DEFAULT 0,
  upkeep_pct     REAL NOT NULL DEFAULT 0,
  drift_pct      REAL NOT NULL DEFAULT 0,
  volatility_pct REAL NOT NULL DEFAULT 0,
  floor_pct      REAL NOT NULL DEFAULT 20,
  stock          INTEGER CHECK (stock IS NULL OR stock >= 0),
  active         INTEGER NOT NULL DEFAULT 1,
  created_at     INTEGER NOT NULL,
  UNIQUE (guild_id, name)
);
CREATE INDEX idx_properties_guild ON properties (guild_id, kind, active);

CREATE TABLE property_prices (
  property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  ts          INTEGER NOT NULL,
  price       INTEGER NOT NULL,
  PRIMARY KEY (property_id, ts)
);

CREATE TABLE property_owned (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id        TEXT NOT NULL,
  user_id         TEXT NOT NULL,
  property_id     INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  bought_price    INTEGER NOT NULL,
  bought_at       INTEGER NOT NULL,
  last_collect_at INTEGER NOT NULL
);
CREATE INDEX idx_owned_user ON property_owned (guild_id, user_id);
CREATE INDEX idx_owned_property ON property_owned (property_id);
