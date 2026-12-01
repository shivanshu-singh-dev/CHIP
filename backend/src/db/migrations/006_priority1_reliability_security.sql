-- 006_priority1_reliability_security.sql
-- Additive, non-destructive schema enhancements for Priority 1:
-- - Reliable DB outbox for mandatory M2/M3 outbound acknowledgements & notifications
-- - Honest callback delivery states ('ack_failed') & idempotent uniqueness for processed callbacks
-- - Explicit M3 consent validity, data erasure timestamps, stage tracking & care-context receipt outcomes
-- - Non-admin operator ownership scoping & 'staff' role support for anti-IDOR access control

CREATE TABLE IF NOT EXISTS abdm_outbound_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  milestone TEXT NOT NULL CHECK (milestone IN ('M1', 'M2', 'M3', 'M4')),
  operation_type TEXT NOT NULL,
  target_path TEXT NOT NULL,
  request_id UUID NOT NULL UNIQUE,
  correlation_id TEXT,
  headers_meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  last_attempt_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_abdm_outbound_status ON abdm_outbound_notifications(status, operation_type);
CREATE INDEX IF NOT EXISTS idx_abdm_outbound_corr ON abdm_outbound_notifications(correlation_id);

ALTER TABLE abdm_callback_deliveries
  DROP CONSTRAINT IF EXISTS abdm_callback_deliveries_processed_status_check;

ALTER TABLE abdm_callback_deliveries
  ADD CONSTRAINT abdm_callback_deliveries_processed_status_check
  CHECK (processed_status IN ('processed', 'ack_failed', 'duplicate', 'rejected'));

CREATE UNIQUE INDEX IF NOT EXISTS uq_abdm_callback_processed
  ON abdm_callback_deliveries(path, request_id)
  WHERE processed_status = 'processed' AND request_id IS NOT NULL;

ALTER TABLE hiu_consent_requests
  ADD COLUMN IF NOT EXISTS consent_expiry TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS data_erase_at TIMESTAMPTZ;

ALTER TABLE hiu_data_requests
  ADD COLUMN IF NOT EXISTS care_context_statuses JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS stage_status JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS key_expiry TIMESTAMPTZ;

ALTER TABLE chip_operators
  DROP CONSTRAINT IF EXISTS chip_operators_role_check;

ALTER TABLE chip_operators
  ADD CONSTRAINT chip_operators_role_check
  CHECK (role IN ('admin', 'clinician', 'operator', 'staff'));

ALTER TABLE guardians
  ADD COLUMN IF NOT EXISTS created_by_operator_id UUID REFERENCES chip_operators(id) ON DELETE SET NULL;

ALTER TABLE children
  ADD COLUMN IF NOT EXISTS created_by_operator_id UUID REFERENCES chip_operators(id) ON DELETE SET NULL;

ALTER TABLE health_records
  ADD COLUMN IF NOT EXISTS created_by_operator_id UUID REFERENCES chip_operators(id) ON DELETE SET NULL;

ALTER TABLE hiu_consent_requests
  ADD COLUMN IF NOT EXISTS created_by_operator_id UUID REFERENCES chip_operators(id) ON DELETE SET NULL;

ALTER TABLE hiu_received_records
  ADD COLUMN IF NOT EXISTS created_by_operator_id UUID REFERENCES chip_operators(id) ON DELETE SET NULL;
