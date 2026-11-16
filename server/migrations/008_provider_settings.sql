CREATE TABLE provider_settings (
  provider_id VARCHAR(50) PRIMARY KEY,
  enabled BOOLEAN NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
