CREATE TABLE sessions (
  session_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  host_name TEXT NOT NULL,
  city TEXT,
  country TEXT,
  region TEXT,
  started_at TEXT NOT NULL,
  ended_at TEXT NOT NULL,
  duration_seconds INTEGER NOT NULL,
  unique_joiners INTEGER NOT NULL,
  peak_joiners INTEGER NOT NULL,
  end_reason TEXT NOT NULL CHECK (end_reason IN ('ended', 'abandoned'))
);

CREATE INDEX sessions_started_at ON sessions (started_at);
