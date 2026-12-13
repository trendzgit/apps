-- Outback Haul: accounts, sessions and cloud saves (Cloudflare D1 / SQLite)
CREATE TABLE players (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT NOT NULL UNIQUE,          -- stored lower-case
  display_name  TEXT NOT NULL,
  email         TEXT UNIQUE,                   -- optional, stored lower-case, not yet verified
  pw_hash       TEXT NOT NULL,                 -- PBKDF2-SHA256, base64
  pw_salt       TEXT NOT NULL,
  created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
  last_login_at INTEGER
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,                 -- SHA-256 of the cookie value; the raw token is never stored
  player_id  INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX idx_sessions_player ON sessions(player_id);

CREATE TABLE saves (
  player_id  INTEGER PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  data       TEXT NOT NULL,                    -- the game's save JSON (cash, owned[], progress{}, lastMap, ...)
  rev        INTEGER NOT NULL DEFAULT 1,       -- bumped on every write; stale devices get a 409 instead of overwriting
  cash       INTEGER NOT NULL DEFAULT 0,       -- denormalised for leaderboards / analytics
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);
