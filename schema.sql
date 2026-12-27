-- Schéma complet (généré par `npm run schema`). La source de vérité reste src/database/migrations/.

-- ── 001_core ──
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

-- ── 002_economy ──
-- Économie : métiers, comptes, transactions, entreprises, prêts, boutique, inventaire.
CREATE TABLE jobs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id    TEXT NOT NULL,
  name        TEXT NOT NULL COLLATE NOCASE,
  emoji       TEXT NOT NULL DEFAULT '💼',
  description TEXT NOT NULL DEFAULT '',
  pay_min     INTEGER NOT NULL CHECK (pay_min >= 0),
  pay_max     INTEGER NOT NULL CHECK (pay_max >= pay_min),
  min_works   INTEGER NOT NULL DEFAULT 0 CHECK (min_works >= 0),
  UNIQUE (guild_id, name)
);

CREATE TABLE users (
  guild_id         TEXT NOT NULL,
  user_id          TEXT NOT NULL,
  wallet           INTEGER NOT NULL DEFAULT 0 CHECK (wallet >= 0),
  bank             INTEGER NOT NULL DEFAULT 0 CHECK (bank >= 0),
  job_id           INTEGER REFERENCES jobs(id) ON DELETE SET NULL,
  works_count      INTEGER NOT NULL DEFAULT 0,
  last_work_at     INTEGER NOT NULL DEFAULT 0,
  last_daily_at    INTEGER NOT NULL DEFAULT 0,
  last_weekly_at   INTEGER NOT NULL DEFAULT 0,
  last_monthly_at  INTEGER NOT NULL DEFAULT 0,
  daily_streak     INTEGER NOT NULL DEFAULT 0,
  bankrupt_until   INTEGER NOT NULL DEFAULT 0,
  created_at       INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id)
);
CREATE INDEX idx_users_wealth ON users (guild_id, (wallet + bank) DESC);

CREATE TABLE transactions (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id        TEXT NOT NULL,
  user_id         TEXT NOT NULL,
  type            TEXT NOT NULL,
  wallet_delta    INTEGER NOT NULL DEFAULT 0,
  bank_delta      INTEGER NOT NULL DEFAULT 0,
  wallet_after    INTEGER NOT NULL,
  bank_after      INTEGER NOT NULL,
  counterparty_id TEXT,
  note            TEXT,
  created_at      INTEGER NOT NULL
);
CREATE INDEX idx_tx_user ON transactions (guild_id, user_id, id DESC);
CREATE INDEX idx_tx_type ON transactions (guild_id, type, created_at);

CREATE TABLE companies (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id        TEXT NOT NULL,
  owner_id        TEXT NOT NULL,
  name            TEXT NOT NULL COLLATE NOCASE,
  description     TEXT NOT NULL DEFAULT '',
  logo_url        TEXT,
  treasury        INTEGER NOT NULL DEFAULT 0 CHECK (treasury >= 0),
  status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','bankrupt')),
  missed_payrolls INTEGER NOT NULL DEFAULT 0,
  last_payroll_at INTEGER NOT NULL,
  created_at      INTEGER NOT NULL,
  UNIQUE (guild_id, name)
);
CREATE INDEX idx_companies_owner ON companies (guild_id, owner_id, status);

CREATE TABLE company_employees (
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  salary     INTEGER NOT NULL CHECK (salary >= 0),
  hired_at   INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id)
);
CREATE INDEX idx_employees_company ON company_employees (company_id);

CREATE TABLE loans (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id     TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  principal    INTEGER NOT NULL CHECK (principal > 0),
  balance      INTEGER NOT NULL CHECK (balance >= 0),
  interest_pct REAL NOT NULL,
  due_at       INTEGER NOT NULL,
  status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','repaid','defaulted','bankrupt')),
  created_at   INTEGER NOT NULL,
  closed_at    INTEGER
);
CREATE INDEX idx_loans_user ON loans (guild_id, user_id, status);
CREATE INDEX idx_loans_due ON loans (status, due_at);

CREATE TABLE shop_items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id    TEXT NOT NULL,
  name        TEXT NOT NULL COLLATE NOCASE,
  emoji       TEXT NOT NULL DEFAULT '📦',
  description TEXT NOT NULL DEFAULT '',
  price       INTEGER NOT NULL CHECK (price >= 0),
  stock       INTEGER CHECK (stock IS NULL OR stock >= 0),
  role_id     TEXT,
  active      INTEGER NOT NULL DEFAULT 1,
  UNIQUE (guild_id, name)
);

CREATE TABLE inventory (
  guild_id TEXT NOT NULL,
  user_id  TEXT NOT NULL,
  item_id  INTEGER NOT NULL REFERENCES shop_items(id) ON DELETE CASCADE,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (guild_id, user_id, item_id)
);

-- ── 003_market ──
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

-- ── 004_casino ──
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

-- ── 005_property ──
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

-- ── 006_moderation ──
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

-- ── 007_tickets ──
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

-- ── 008_levels ──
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

-- ── 009_rob ──
-- Vol (/rob) : délai du voleur et protection temporaire de la victime.
ALTER TABLE users ADD COLUMN last_rob_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN robbed_at INTEGER NOT NULL DEFAULT 0;

-- ── 010_stats ──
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

-- ── 011_growth ──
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

-- ── 012_promo ──
-- Promotion : dernier classement hebdomadaire publié.
CREATE TABLE promo_state (
  guild_id    TEXT PRIMARY KEY,
  last_weekly TEXT
);

-- ── 013_access ──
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
