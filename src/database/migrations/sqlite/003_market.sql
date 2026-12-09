-- Marché : actions et cryptomonnaies (actifs), positions, ordres, transactions, historique, événements.
ALTER TABLE guild_state ADD COLUMN market_seeded INTEGER NOT NULL DEFAULT 0;

CREATE TABLE assets (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id            TEXT NOT NULL,
  type                TEXT NOT NULL CHECK (type IN ('stock','crypto')),
  symbol              TEXT NOT NULL COLLATE NOCASE,
  name                TEXT NOT NULL,
  description         TEXT NOT NULL DEFAULT '',
  logo_url            TEXT,
  sector              TEXT NOT NULL DEFAULT '',
  decimals            INTEGER NOT NULL DEFAULT 0,
  price               REAL NOT NULL CHECK (price > 0),
  anchor              REAL NOT NULL CHECK (anchor > 0),
  day_open            REAL NOT NULL,
  day_open_at         INTEGER NOT NULL,
  ath                 REAL NOT NULL,
  total_units         INTEGER NOT NULL CHECK (total_units > 0),
  float_units         INTEGER NOT NULL DEFAULT 0 CHECK (float_units >= 0),
  capital             INTEGER NOT NULL DEFAULT 0,
  treasury            INTEGER NOT NULL DEFAULT 0 CHECK (treasury >= 0),
  volatility_pct      REAL NOT NULL DEFAULT 2,
  drift_pct           REAL NOT NULL DEFAULT 0,
  liquidity           INTEGER NOT NULL DEFAULT 100000 CHECK (liquidity > 0),
  dividend_yield_pct  REAL NOT NULL DEFAULT 0,
  dividend_interval_h INTEGER NOT NULL DEFAULT 24,
  last_dividend_at    INTEGER NOT NULL DEFAULT 0,
  profit_margin_pct   REAL NOT NULL DEFAULT 0,
  status              TEXT NOT NULL DEFAULT 'private' CHECK (status IN ('private','listed','halted','bankrupt')),
  created_at          INTEGER NOT NULL,
  UNIQUE (guild_id, symbol)
);
CREATE INDEX idx_assets_guild ON assets (guild_id, type, status);

CREATE TABLE holdings (
  guild_id TEXT NOT NULL,
  user_id  TEXT NOT NULL,
  asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  units    INTEGER NOT NULL CHECK (units > 0),
  cost     INTEGER NOT NULL DEFAULT 0 CHECK (cost >= 0),
  PRIMARY KEY (guild_id, user_id, asset_id)
);
CREATE INDEX idx_holdings_asset ON holdings (asset_id);

CREATE TABLE orders (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id    TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  asset_id    INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  side        TEXT NOT NULL CHECK (side IN ('buy','sell')),
  units       INTEGER NOT NULL CHECK (units > 0),
  limit_price REAL NOT NULL CHECK (limit_price > 0),
  reserved    INTEGER NOT NULL DEFAULT 0,
  cost        INTEGER NOT NULL DEFAULT 0,
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','filled','cancelled')),
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  closed_at   INTEGER
);
CREATE INDEX idx_orders_open ON orders (guild_id, status, asset_id);
CREATE INDEX idx_orders_user ON orders (guild_id, user_id, status);

CREATE TABLE trades (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  asset_id   INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  side       TEXT NOT NULL,
  units      INTEGER NOT NULL,
  price      REAL NOT NULL,
  value      INTEGER NOT NULL,
  fee        INTEGER NOT NULL DEFAULT 0,
  pnl        INTEGER NOT NULL DEFAULT 0,
  via        TEXT NOT NULL DEFAULT 'market',
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_trades_user ON trades (guild_id, user_id, id DESC);
CREATE INDEX idx_trades_asset ON trades (asset_id, created_at);

CREATE TABLE price_history (
  asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  ts       INTEGER NOT NULL,
  price    REAL NOT NULL
);
CREATE INDEX idx_history_asset ON price_history (asset_id, ts);

CREATE TABLE market_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  name       TEXT NOT NULL,
  kind       TEXT NOT NULL,
  scope      TEXT NOT NULL DEFAULT 'all' CHECK (scope IN ('all','stock','crypto','asset')),
  asset_id   INTEGER REFERENCES assets(id) ON DELETE CASCADE,
  total_pct  REAL NOT NULL,
  starts_at  INTEGER NOT NULL,
  ends_at    INTEGER NOT NULL,
  created_by TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_events_active ON market_events (guild_id, ends_at);
