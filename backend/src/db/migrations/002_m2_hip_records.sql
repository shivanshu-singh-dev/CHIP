-- Milestone 2 (HIP): Care Contexts, Clinical Health Records (FHIR R4),
-- HIP Link Tokens, Linking Requests, Consent Artefacts, Health Info Transfers,
-- and Inbound Callback Delivery Audit.

CREATE TABLE IF NOT EXISTS care_contexts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  child_id UUID NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  reference_number TEXT NOT NULL UNIQUE,
  patient_reference TEXT NOT NULL,
  display TEXT NOT NULL,
  hi_type TEXT NOT NULL CHECK (hi_type IN ('ImmunizationRecord', 'WellnessRecord', 'OPConsultRecord')),
  visit_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  facility_id TEXT NOT NULL,
  link_status TEXT NOT NULL DEFAULT 'unlinked' CHECK (link_status IN ('unlinked', 'link_pending', 'linked', 'failed')),
  linked_abha_address TEXT,
  linked_at TIMESTAMPTZ,
  last_notified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_care_contexts_child_id ON care_contexts(child_id);
CREATE INDEX IF NOT EXISTS idx_care_contexts_linked_abha ON care_contexts(linked_abha_address);

CREATE TABLE IF NOT EXISTS health_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  care_context_id UUID NOT NULL REFERENCES care_contexts(id) ON DELETE CASCADE,
  child_id UUID NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  hi_type TEXT NOT NULL CHECK (hi_type IN ('ImmunizationRecord', 'WellnessRecord', 'OPConsultRecord')),
  title TEXT NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  practitioner_name TEXT NOT NULL,
  organization_name TEXT NOT NULL,
  clinical_data JSONB NOT NULL,
  fhir_bundle JSONB NOT NULL,
  fhir_profile TEXT NOT NULL,
  fhir_valid BOOLEAN NOT NULL DEFAULT TRUE,
  validation_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  bundle_sha256 TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_health_records_care_context_id ON health_records(care_context_id);
CREATE INDEX IF NOT EXISTS idx_health_records_child_id ON health_records(child_id);

CREATE TABLE IF NOT EXISTS hip_link_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  child_id UUID REFERENCES children(id) ON DELETE SET NULL,
  abha_address TEXT NOT NULL,
  abha_number TEXT,
  hip_id TEXT NOT NULL,
  request_id UUID NOT NULL UNIQUE,
  link_token TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'refused', 'expired', 'failed')),
  error_code TEXT,
  error_message TEXT,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_hip_link_tokens_abha ON hip_link_tokens(abha_address, hip_id);

CREATE TABLE IF NOT EXISTS hip_link_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  flow_type TEXT NOT NULL CHECK (
    flow_type IN ('hip_initiated', 'user_discover', 'user_init', 'user_confirm', 'context_notify', 'sms_notify')
  ),
  request_id UUID NOT NULL UNIQUE,
  transaction_id TEXT,
  link_ref_number TEXT,
  abha_address TEXT,
  child_id UUID REFERENCES children(id) ON DELETE SET NULL,
  care_context_refs JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'sent' CHECK (
    status IN ('sent', 'accepted_waiting', 'answered', 'refused', 'timed_out', 'failed')
  ),
  otp_code_hash TEXT,
  http_status INTEGER,
  error_code TEXT,
  error_message TEXT,
  callback_payload JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_hip_link_requests_txn ON hip_link_requests(transaction_id);
CREATE INDEX IF NOT EXISTS idx_hip_link_requests_ref ON hip_link_requests(link_ref_number);

CREATE TABLE IF NOT EXISTS hip_consents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  consent_id TEXT NOT NULL UNIQUE,
  request_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('GRANTED', 'REVOKED', 'EXPIRED', 'PAUSED')),
  patient_abha_address TEXT NOT NULL,
  hip_id TEXT NOT NULL,
  hiu_id TEXT,
  hi_types JSONB NOT NULL DEFAULT '[]'::jsonb,
  care_context_refs JSONB NOT NULL DEFAULT '[]'::jsonb,
  date_from TIMESTAMPTZ,
  date_to TIMESTAMPTZ,
  data_erase_at TIMESTAMPTZ,
  raw_detail JSONB NOT NULL,
  acknowledged_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS hip_data_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id TEXT NOT NULL UNIQUE,
  request_id TEXT NOT NULL,
  consent_id TEXT NOT NULL,
  data_push_url TEXT NOT NULL,
  date_from TIMESTAMPTZ,
  date_to TIMESTAMPTZ,
  hiu_key_material JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'received' CHECK (
    status IN ('received', 'acknowledged', 'encrypting', 'transferred', 'failed')
  ),
  care_context_statuses JSONB NOT NULL DEFAULT '[]'::jsonb,
  error_code TEXT,
  error_message TEXT,
  acknowledged_at TIMESTAMPTZ,
  transferred_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS abdm_callback_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  path TEXT NOT NULL,
  request_id TEXT,
  hip_id TEXT,
  auth_present BOOLEAN NOT NULL,
  header_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  processed_status TEXT NOT NULL CHECK (processed_status IN ('processed', 'duplicate', 'rejected')),
  rejection_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_abdm_callback_deliveries_req ON abdm_callback_deliveries(path, request_id);
