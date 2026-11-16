CREATE TABLE sector_discovery_snapshots (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  snapshot JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
