-- Milestone 3 (HIU): Consent Requests, Consent Artefacts, Health Information Requests,
-- and Decrypted/Validated Received Health Records.

CREATE TABLE IF NOT EXISTS hiu_consent_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  child_id UUID REFERENCES children(id) ON DELETE SET NULL,
  patient_abha_address TEXT NOT NULL,
  hip_id TEXT,
  hiu_id TEXT NOT NULL,
  requester_name TEXT NOT NULL,
  purpose_code TEXT NOT NULL CHECK (purpose_code IN ('CAREMGT', 'BTG', 'PUBHLTH', 'HPAYMT', 'DSRCH', 'PATRQT')),
  purpose_text TEXT NOT NULL,
  hi_types JSONB NOT NULL,
  date_from TIMESTAMPTZ NOT NULL,
  date_to TIMESTAMPTZ NOT NULL,
  request_expiry TIMESTAMPTZ NOT NULL,
  request_id UUID NOT NULL UNIQUE,
  consent_request_id TEXT UNIQUE,
  consent_status TEXT NOT NULL DEFAULT 'REQUESTED' CHECK (
    consent_status IN ('REQUESTED', 'GRANTED', 'DENIED', 'EXPIRED', 'REVOKED')
  ),
  tx_status TEXT NOT NULL DEFAULT 'sent' CHECK (
    tx_status IN ('sent', 'accepted_waiting', 'answered', 'refused', 'failed')
  ),
  status_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  error_code TEXT,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_hiu_consent_requests_child ON hiu_consent_requests(child_id);
CREATE INDEX IF NOT EXISTS idx_hiu_consent_requests_abdm_id ON hiu_consent_requests(consent_request_id);

CREATE TABLE IF NOT EXISTS hiu_consent_artefacts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  artefact_id TEXT NOT NULL UNIQUE,
  consent_request_id TEXT REFERENCES hiu_consent_requests(consent_request_id) ON DELETE SET NULL,
  child_id UUID REFERENCES children(id) ON DELETE SET NULL,
  patient_abha_address TEXT,
  hip_id TEXT,
  hiu_id TEXT,
  purpose_code TEXT,
  status TEXT NOT NULL DEFAULT 'GRANTED' CHECK (status IN ('GRANTED', 'REVOKED', 'EXPIRED', 'PAUSED')),
  hi_types JSONB NOT NULL DEFAULT '[]'::jsonb,
  care_contexts JSONB NOT NULL DEFAULT '[]'::jsonb,
  date_from TIMESTAMPTZ,
  date_to TIMESTAMPTZ,
  data_erase_at TIMESTAMPTZ,
  raw_artefact JSONB,
  fetch_request_id UUID,
  fetched_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_hiu_consent_artefacts_req ON hiu_consent_artefacts(consent_request_id);

CREATE TABLE IF NOT EXISTS hiu_data_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  artefact_id TEXT NOT NULL REFERENCES hiu_consent_artefacts(artefact_id) ON DELETE CASCADE,
  child_id UUID REFERENCES children(id) ON DELETE SET NULL,
  request_id UUID NOT NULL UNIQUE,
  transaction_id TEXT UNIQUE,
  data_push_url TEXT NOT NULL,
  date_from TIMESTAMPTZ NOT NULL,
  date_to TIMESTAMPTZ NOT NULL,
  ephemeral_public_key TEXT NOT NULL,
  ephemeral_private_key_pem TEXT NOT NULL,
  hiu_nonce TEXT NOT NULL,
  tx_status TEXT NOT NULL DEFAULT 'sent' CHECK (
    tx_status IN ('sent', 'accepted_waiting', 'acknowledged', 'data_received', 'decrypted', 'validated', 'notified', 'failed')
  ),
  error_code TEXT,
  error_message TEXT,
  receipt_notified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_hiu_data_requests_txn ON hiu_data_requests(transaction_id);

CREATE TABLE IF NOT EXISTS hiu_received_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hiu_data_request_id UUID NOT NULL REFERENCES hiu_data_requests(id) ON DELETE CASCADE,
  transaction_id TEXT NOT NULL,
  artefact_id TEXT NOT NULL,
  child_id UUID REFERENCES children(id) ON DELETE SET NULL,
  care_context_reference TEXT NOT NULL,
  hi_type TEXT NOT NULL,
  supported_hi_type BOOLEAN NOT NULL DEFAULT TRUE,
  fhir_bundle JSONB NOT NULL,
  fhir_valid BOOLEAN NOT NULL DEFAULT FALSE,
  validation_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  bundle_sha256 TEXT NOT NULL,
  checksum_verified BOOLEAN NOT NULL DEFAULT FALSE,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_hiu_received_txn_cc UNIQUE (transaction_id, care_context_reference, bundle_sha256)
);

CREATE INDEX IF NOT EXISTS idx_hiu_received_records_child ON hiu_received_records(child_id);
CREATE INDEX IF NOT EXISTS idx_hiu_received_records_txn ON hiu_received_records(transaction_id);
