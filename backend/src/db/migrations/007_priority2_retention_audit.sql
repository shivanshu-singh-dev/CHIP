-- CHIP Priority 2: Data retention audit tracking for operational housekeeping

CREATE TABLE IF NOT EXISTS retention_cleanup_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  status TEXT NOT NULL CHECK (status IN ('completed', 'failed')),
  erased_records_count INTEGER NOT NULL DEFAULT 0,
  erased_keys_count INTEGER NOT NULL DEFAULT 0,
  expired_artefacts_count INTEGER NOT NULL DEFAULT 0,
  expired_requests_count INTEGER NOT NULL DEFAULT 0,
  error_message TEXT
);

CREATE INDEX IF NOT EXISTS idx_retention_cleanup_runs_started_at
  ON retention_cleanup_runs(started_at DESC);
