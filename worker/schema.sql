CREATE TABLE IF NOT EXISTS players (
  pid TEXT PRIMARY KEY,
  secret_hash TEXT NOT NULL,
  name TEXT NOT NULL
);

-- one row per player per day, holding their best run
CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  pid TEXT NOT NULL REFERENCES players(pid),
  frames INTEGER NOT NULL,
  inputs TEXT NOT NULL,
  created INTEGER NOT NULL,
  UNIQUE (date, pid)
);

CREATE INDEX IF NOT EXISTS runs_date_frames ON runs (date, frames);
