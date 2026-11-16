CREATE TABLE market_watchlists (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  equities JSONB NOT NULL,
  indexes JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
