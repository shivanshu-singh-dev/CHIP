-- 001_m1_foundation.sql
-- CHIP Milestone 1 (M1) initial identity, guardian-child association, consent, and transaction tables.
-- Keeps Guardian ABHA identity strictly separate from internal Child patient records.

CREATE TABLE IF NOT EXISTS guardians (
  id UUID PRIMARY KEY,
  abha_number VARCHAR(17) UNIQUE,
  preferred_abha_address VARCHAR(128),
  full_name VARCHAR(200),
  gender VARCHAR(16),
  date_of_birth DATE,
  dob_raw VARCHAR(24),
  mobile_masked VARCHAR(24),
  kyc_verified BOOLEAN NOT NULL DEFAULT FALSE,
  verification_status VARCHAR(64),
  abha_status VARCHAR(64),
  profile_synced_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_guardians_abha_number_format
    CHECK (abha_number IS NULL OR abha_number ~ '^[0-9]{2}-[0-9]{4}-[0-9]{4}-[0-9]{4}$')
);

CREATE INDEX IF NOT EXISTS idx_guardians_preferred_abha_address
  ON guardians (preferred_abha_address)
  WHERE preferred_abha_address IS NOT NULL;

CREATE TABLE IF NOT EXISTS children (
  id UUID PRIMARY KEY,
  chip_patient_code VARCHAR(64) NOT NULL UNIQUE,
  full_name VARCHAR(200) NOT NULL,
  date_of_birth DATE NOT NULL,
  gender VARCHAR(16) NOT NULL,
  child_abha_number VARCHAR(17) UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_children_abha_number_format
    CHECK (child_abha_number IS NULL OR child_abha_number ~ '^[0-9]{2}-[0-9]{4}-[0-9]{4}-[0-9]{4}$')
);

CREATE TABLE IF NOT EXISTS guardian_child_links (
  id UUID PRIMARY KEY,
  guardian_id UUID NOT NULL REFERENCES guardians(id) ON DELETE RESTRICT,
  child_id UUID NOT NULL REFERENCES children(id) ON DELETE RESTRICT,
  relationship VARCHAR(48) NOT NULL DEFAULT 'parent_guardian',
  is_primary BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_guardian_child_link UNIQUE (guardian_id, child_id)
);

CREATE INDEX IF NOT EXISTS idx_guardian_child_links_child_id
  ON guardian_child_links (child_id);

CREATE TABLE IF NOT EXISTS consent_records (
  id UUID PRIMARY KEY,
  guardian_id UUID REFERENCES guardians(id) ON DELETE SET NULL,
  abdm_txn_id VARCHAR(128),
  consent_code VARCHAR(64) NOT NULL,
  consent_version VARCHAR(32) NOT NULL,
  integrator_classification VARCHAR(32) NOT NULL,
  operator_name VARCHAR(200),
  beneficiary_name VARCHAR(200),
  declarations_accepted JSONB NOT NULL DEFAULT '{}'::jsonb,
  accepted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_consent_integrator_classification
    CHECK (integrator_classification IN ('unconfirmed', 'private', 'government'))
);

CREATE INDEX IF NOT EXISTS idx_consent_records_abdm_txn_id
  ON consent_records (abdm_txn_id)
  WHERE abdm_txn_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS abdm_transactions (
  id UUID PRIMARY KEY,
  abdm_request_id UUID NOT NULL,
  abdm_txn_id VARCHAR(128),
  milestone VARCHAR(16) NOT NULL DEFAULT 'M1',
  operation_type VARCHAR(64) NOT NULL,
  status VARCHAR(24) NOT NULL,
  http_status INTEGER,
  error_code VARCHAR(64),
  error_message TEXT,
  guardian_id UUID REFERENCES guardians(id) ON DELETE SET NULL,
  initiated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_abdm_transactions_status
    CHECK (status IN ('initiated', 'pending', 'success', 'failed'))
);

CREATE INDEX IF NOT EXISTS idx_abdm_transactions_request_id
  ON abdm_transactions (abdm_request_id);

CREATE INDEX IF NOT EXISTS idx_abdm_transactions_txn_id
  ON abdm_transactions (abdm_txn_id)
  WHERE abdm_txn_id IS NOT NULL;
