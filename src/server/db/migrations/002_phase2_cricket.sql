CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  team_a TEXT NOT NULL,
  team_b TEXT NOT NULL,
  format TEXT NOT NULL CHECK (format = 'T20'),
  status TEXT NOT NULL CHECK (status IN ('live', 'stopped', 'completed')),
  cycle INTEGER NOT NULL DEFAULT 1 CHECK (cycle >= 1),
  current_innings INTEGER NOT NULL DEFAULT 1 CHECK (current_innings IN (1, 2)),
  target INTEGER CHECK (target IS NULL OR target >= 1),
  innings1_complete BOOLEAN NOT NULL DEFAULT FALSE,
  innings2_complete BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS deliveries (
  match_id TEXT NOT NULL REFERENCES matches(id),
  seq BIGINT NOT NULL CHECK (seq > 0),
  cycle INTEGER NOT NULL CHECK (cycle >= 1),
  innings INTEGER NOT NULL CHECK (innings IN (1, 2)),
  over INTEGER NOT NULL CHECK (over BETWEEN 1 AND 20),
  ball_in_over INTEGER NOT NULL CHECK (ball_in_over >= 1),
  striker TEXT NOT NULL,
  non_striker TEXT NOT NULL,
  bowler TEXT NOT NULL,
  runs_bat INTEGER NOT NULL DEFAULT 0 CHECK (runs_bat >= 0),
  extras INTEGER NOT NULL DEFAULT 0 CHECK (extras >= 0),
  extra_type TEXT
    CHECK (
      extra_type IS NULL
      OR extra_type IN ('wide', 'no_ball', 'bye', 'leg_bye')
    ),
  wicket BOOLEAN NOT NULL DEFAULT FALSE,
  commentary TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  PRIMARY KEY (match_id, seq),

  CHECK (
    (
      extra_type IS NULL
      AND extras = 0
    )
    OR
    (
      extra_type = 'wide'
      AND runs_bat = 0
      AND extras >= 1
      AND wicket = FALSE
    )
    OR
    (
      extra_type = 'no_ball'
      AND extras >= 1
      AND wicket = FALSE
    )
    OR
    (
      extra_type = 'bye'
      AND runs_bat = 0
      AND extras >= 1
    )
    OR
    (
      extra_type = 'leg_bye'
      AND runs_bat = 0
      AND extras >= 1
    )
  )
);

CREATE INDEX IF NOT EXISTS deliveries_score_index
  ON deliveries (match_id, cycle, innings, over);

INSERT INTO matches (
  id,
  name,
  team_a,
  team_b,
  format,
  status,
  cycle,
  current_innings,
  target,
  innings1_complete,
  innings2_complete
)
VALUES (
  'demo',
  'Krikbuzz Live Demo',
  'Northern Falcons',
  'Southern Tigers',
  'T20',
  'live',
  1,
  1,
  NULL,
  FALSE,
  FALSE
)
ON CONFLICT (id) DO NOTHING;
