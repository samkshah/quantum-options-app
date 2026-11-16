ALTER TABLE market_data_snapshots
  ADD COLUMN IF NOT EXISTS provider_updated_at JSONB NOT NULL DEFAULT '{}'::jsonb;
