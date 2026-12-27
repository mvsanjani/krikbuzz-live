ALTER TABLE deliveries
  ADD COLUMN IF NOT EXISTS commentary_source TEXT
  CHECK (commentary_source IS NULL OR commentary_source IN ('llm', 'template'));

CREATE TABLE IF NOT EXISTS predictions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id),
  match_id TEXT NOT NULL REFERENCES matches(id),
  cycle INTEGER NOT NULL CHECK (cycle >= 1),
  innings INTEGER NOT NULL CHECK (innings IN (1, 2)),
  over INTEGER NOT NULL CHECK (over BETWEEN 1 AND 20),
  bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  points INTEGER CHECK (points IS NULL OR points IN (0, 3, 10)),
  scored_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, match_id, cycle, innings, over),
  CHECK (
    (points IS NULL AND scored_at IS NULL)
    OR
    (points IS NOT NULL AND scored_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS predictions_scoring_index
  ON predictions (match_id, cycle, innings, over)
  WHERE scored_at IS NULL;

CREATE TABLE IF NOT EXISTS chat_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL REFERENCES matches(id),
  user_id UUID NOT NULL REFERENCES users(id),
  attempted_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS chat_attempts_window_index
  ON chat_attempts (match_id, user_id, attempted_at);

CREATE TABLE IF NOT EXISTS chat_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL REFERENCES matches(id),
  user_id UUID NOT NULL REFERENCES users(id),
  text TEXT NOT NULL CHECK (char_length(text) BETWEEN 1 AND 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS chat_messages_match_created_index
  ON chat_messages (match_id, created_at);

CREATE TABLE IF NOT EXISTS commentary_cache (
  ball_hash TEXT PRIMARY KEY,
  commentary TEXT NOT NULL,
  commentary_source TEXT NOT NULL
    CHECK (commentary_source IN ('llm', 'template')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
