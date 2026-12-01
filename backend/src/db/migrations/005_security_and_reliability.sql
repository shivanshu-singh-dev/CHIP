-- 005_security_and_reliability.sql
-- Additive, non-destructive schema enhancements for:
-- - M2 secure OTP expiry/attempts/single-use tracking
-- - M2/M3 outbound ABDM notification outbox/retry tracking
-- - M3 dataEraseAt retention/erasure audit tracking
-- - Phase 6 local operator authentication & role-based access control

ALTER TABLE hip_link_requests
  ADD COLUMN IF NOT EXISTS otp_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS otp_attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS otp_consumed BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE hip_data_requests
  ADD COLUMN IF NOT EXISTS notify_status TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS notify_attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS notify_last_error TEXT;

ALTER TABLE hiu_data_requests
  ADD COLUMN IF NOT EXISTS notify_status TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS notify_attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS notify_last_error TEXT;

ALTER TABLE hiu_received_records
  ADD COLUMN IF NOT EXISTS erased_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS chip_operators (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'operator' CHECK (role IN ('admin', 'clinician', 'operator')),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
