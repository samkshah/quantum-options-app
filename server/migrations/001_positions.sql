CREATE TABLE positions (
  id UUID PRIMARY KEY,
  underlying VARCHAR(20) NOT NULL,
  strategy VARCHAR(80) NOT NULL,
  status VARCHAR(10) NOT NULL CHECK (status IN ('open', 'closed')),
  opened_at TIMESTAMPTZ NOT NULL,
  closed_at TIMESTAMPTZ,
  notes VARCHAR(2000) NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (
    (status = 'open' AND closed_at IS NULL)
    OR (status = 'closed' AND closed_at IS NOT NULL)
  )
);

CREATE TABLE position_legs (
  id UUID PRIMARY KEY,
  position_id UUID NOT NULL REFERENCES positions(id) ON DELETE CASCADE,
  option_type VARCHAR(4) NOT NULL CHECK (option_type IN ('call', 'put')),
  side VARCHAR(4) NOT NULL CHECK (side IN ('buy', 'sell')),
  strike NUMERIC(14, 4) NOT NULL CHECK (strike > 0),
  expiration DATE NOT NULL,
  contracts INTEGER NOT NULL CHECK (contracts > 0),
  multiplier INTEGER NOT NULL DEFAULT 100 CHECK (multiplier > 0),
  entry_price NUMERIC(14, 4) NOT NULL CHECK (entry_price >= 0),
  entry_fees NUMERIC(14, 4) NOT NULL DEFAULT 0 CHECK (entry_fees >= 0),
  exit_price NUMERIC(14, 4) CHECK (exit_price >= 0),
  exit_fees NUMERIC(14, 4) NOT NULL DEFAULT 0 CHECK (exit_fees >= 0)
);

CREATE INDEX positions_status_opened_at_idx ON positions (status, opened_at DESC);
CREATE INDEX position_legs_position_id_idx ON position_legs (position_id);
