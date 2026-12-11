PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS giveaways (
  id TEXT PRIMARY KEY,
  creator_id INTEGER NOT NULL,
  target_chat_id TEXT NOT NULL,
  target_chat_title TEXT,
  message_id INTEGER,
  prize TEXT NOT NULL,
  description TEXT,
  winner_count INTEGER NOT NULL CHECK (winner_count BETWEEN 1 AND 100),
  ends_at INTEGER NOT NULL,
  required_channel TEXT,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'finished', 'cancelled', 'failed')),
  created_at INTEGER NOT NULL,
  finished_at INTEGER
);

CREATE TABLE IF NOT EXISTS entries (
  giveaway_id TEXT NOT NULL REFERENCES giveaways(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL,
  username TEXT,
  first_name TEXT,
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (giveaway_id, user_id)
);

CREATE TABLE IF NOT EXISTS draws (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  giveaway_id TEXT NOT NULL REFERENCES giveaways(id) ON DELETE CASCADE,
  round_number INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  username TEXT,
  first_name TEXT,
  drawn_at INTEGER NOT NULL,
  UNIQUE (giveaway_id, round_number, user_id)
);

CREATE TABLE IF NOT EXISTS wizard_state (
  user_id INTEGER PRIMARY KEY,
  step TEXT NOT NULL,
  payload TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_giveaways_status_ends ON giveaways(status, ends_at);
CREATE INDEX IF NOT EXISTS idx_giveaways_creator ON giveaways(creator_id, created_at);
CREATE INDEX IF NOT EXISTS idx_entries_giveaway ON entries(giveaway_id);
CREATE INDEX IF NOT EXISTS idx_draws_giveaway ON draws(giveaway_id, round_number);
