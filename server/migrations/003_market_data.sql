CREATE TABLE market_data_config (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  symbols JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE market_data_snapshots (
  symbol VARCHAR(20) PRIMARY KEY,
  quote JSONB,
  candles JSONB NOT NULL DEFAULT '[]'::jsonb,
  evaluation JSONB NOT NULL DEFAULT '{"status":"LOADING","score":0,"criteria":[]}'::jsonb,
  justification JSONB NOT NULL DEFAULT '{}'::jsonb,
  candle_source VARCHAR(40),
  last_error TEXT,
  last_checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  data_updated_at TIMESTAMPTZ
);
