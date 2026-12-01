-- 008_edit1_child_identity_model.sql
-- Edit 1: Separate Parent/Guardian CHIP Account, Parent ABHA, and Child Patient Identity.
-- Additive, non-destructive migration with auditable remediation for any misattributed child ABHA.

ALTER TABLE guardians
  ADD COLUMN IF NOT EXISTS mobile_number VARCHAR(20) UNIQUE,
  ADD COLUMN IF NOT EXISTS mobile_verified BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS mobile_verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS email VARCHAR(200),
  ADD COLUMN IF NOT EXISTS chip_account_status VARCHAR(32) NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS abha_linked BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS abha_linked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS recovery_verified_at TIMESTAMPTZ;

ALTER TABLE guardians
  DROP CONSTRAINT IF EXISTS chk_guardians_chip_account_status;

ALTER TABLE guardians
  ADD CONSTRAINT chk_guardians_chip_account_status
  CHECK (chip_account_status IN ('pending_verification', 'active', 'suspended'));

UPDATE guardians
SET abha_linked = TRUE,
    abha_linked_at = COALESCE(abha_linked_at, profile_synced_at, updated_at, NOW())
WHERE abha_number IS NOT NULL
  AND abha_linked = FALSE;

ALTER TABLE children
  ADD COLUMN IF NOT EXISTS child_abha_address VARCHAR(128) UNIQUE,
  ADD COLUMN IF NOT EXISTS abha_status VARCHAR(32) NOT NULL DEFAULT 'not_linked',
  ADD COLUMN IF NOT EXISTS abha_verified BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS abha_linked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS abha_verification_method VARCHAR(64),
  ADD COLUMN IF NOT EXISTS blood_group VARCHAR(16),
  ADD COLUMN IF NOT EXISTS notes TEXT;

ALTER TABLE children
  DROP CONSTRAINT IF EXISTS chk_children_abha_status;

ALTER TABLE children
  ADD CONSTRAINT chk_children_abha_status
  CHECK (abha_status IN ('not_linked', 'unavailable', 'pending_verification', 'linked', 'verified'));

ALTER TABLE guardian_child_links
  ADD COLUMN IF NOT EXISTS nominee_role VARCHAR(48) NOT NULL DEFAULT 'nominee_guardian',
  ADD COLUMN IF NOT EXISTS verification_status VARCHAR(32) NOT NULL DEFAULT 'unverified',
  ADD COLUMN IF NOT EXISTS consent_status VARCHAR(32) NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS consent_record_id UUID REFERENCES consent_records(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE guardian_child_links
  DROP CONSTRAINT IF EXISTS chk_guardian_child_links_verification_status;

ALTER TABLE guardian_child_links
  ADD CONSTRAINT chk_guardian_child_links_verification_status
  CHECK (verification_status IN ('unverified', 'pending', 'verified', 'rejected'));

ALTER TABLE guardian_child_links
  DROP CONSTRAINT IF EXISTS chk_guardian_child_links_consent_status;

ALTER TABLE guardian_child_links
  ADD CONSTRAINT chk_guardian_child_links_consent_status
  CHECK (consent_status IN ('pending', 'granted', 'revoked'));

CREATE TABLE IF NOT EXISTS identity_remediation_audit (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  table_name TEXT NOT NULL,
  record_id UUID NOT NULL,
  issue_type TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  remediated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Detect and safely clear any child ABHA that was inadvertently copied from a guardian ABHA.
-- Preserves guardian ABHA, child patient record, guardian_child_links, and all M2/M3 records.
WITH misattributed AS (
  SELECT c.id AS child_id
  FROM children c
  JOIN guardians g ON (
    (c.child_abha_number IS NOT NULL AND c.child_abha_number = g.abha_number)
    OR (c.child_abha_address IS NOT NULL AND c.child_abha_address = g.preferred_abha_address)
  )
),
logged AS (
  INSERT INTO identity_remediation_audit (table_name, record_id, issue_type, details)
  SELECT 'children', child_id, 'guardian_abha_copied_to_child',
         jsonb_build_object('action', 'cleared_child_abha_fields_preserved_patient_and_guardian')
  FROM misattributed
  RETURNING record_id
)
UPDATE children c
SET child_abha_number = NULL,
    child_abha_address = NULL,
    abha_status = 'not_linked',
    abha_verified = FALSE,
    abha_linked_at = NULL,
    abha_verification_method = NULL,
    updated_at = NOW()
FROM logged
WHERE c.id = logged.record_id;
