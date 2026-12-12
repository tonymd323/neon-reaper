-- NEON REAPER (霓虹收割者) Cloudflare D1 Schema
-- 0001_init.sql: users, user_saves, game_runs, leaderboard_scores

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS user_saves (
  user_id TEXT PRIMARY KEY,
  save_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS game_runs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('stage', 'endless')),
  stage_seed TEXT NOT NULL,
  tier INTEGER NOT NULL,
  started_at INTEGER NOT NULL,
  submitted_at INTEGER,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_game_runs_user_started
  ON game_runs (user_id, started_at DESC);

CREATE TABLE IF NOT EXISTS leaderboard_scores (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  run_id TEXT UNIQUE,
  mode TEXT NOT NULL CHECK (mode IN ('stage', 'endless')),
  score INTEGER NOT NULL,
  kills INTEGER NOT NULL,
  duration_sec INTEGER NOT NULL,
  max_combo INTEGER NOT NULL,
  level_reached INTEGER NOT NULL,
  character_id TEXT NOT NULL,
  biome TEXT NOT NULL,
  stage_seed TEXT NOT NULL,
  tier INTEGER NOT NULL,
  mutators_json TEXT NOT NULL,
  weapons_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_leaderboard_mode_score
  ON leaderboard_scores (mode, score DESC, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_leaderboard_mode_user_score
  ON leaderboard_scores (mode, user_id, score DESC, created_at ASC);
