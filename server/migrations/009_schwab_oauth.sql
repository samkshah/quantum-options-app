CREATE TABLE schwab_oauth_tokens (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  encrypted_tokens TEXT NOT NULL,
  access_token_expires_at TIMESTAMPTZ NOT NULL,
  refresh_token_expires_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE schwab_oauth_states (
  state_hash CHAR(64) PRIMARY KEY,
  session_hash CHAR(64) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);
