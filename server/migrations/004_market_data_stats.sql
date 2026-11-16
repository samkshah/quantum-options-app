ALTER TABLE market_data_snapshots
  ADD COLUMN market_stats JSONB NOT NULL DEFAULT '{}'::jsonb;
