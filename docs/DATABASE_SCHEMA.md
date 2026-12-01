# CHIP — Complete PostgreSQL Database Schema (`001`–`008`, 26 Tables)

CHIP uses **native Windows PostgreSQL 17** managed by [`migrate.js`](../backend/src/db/migrate.js) across **8** transactional SQL migrations (`001_m1_foundation.sql` through `008_edit1_child_identity_model.sql`), creating **`26` tables** in total.

---

## 1. Complete Entity-Relationship Diagram (All 26 Tables)

All foreign-key edges shown below correspond strictly to declared SQL `REFERENCES` constraints. Standalone infrastructure, callback, and audit tables without SQL foreign keys are rendered as independent entities (logical key associations are noted in §2).

```mermaid
erDiagram
  chip_operators {
    uuid id PK
    text username UK
    text role
  }
  guardians {
    uuid id PK
    varchar abha_number UK
    varchar mobile_number UK
    uuid created_by_operator_id FK
  }
  children {
    uuid id PK
    varchar chip_patient_code UK
    varchar child_abha_number UK
    varchar child_abha_address UK
    uuid created_by_operator_id FK
  }
  guardian_child_links {
    uuid id PK
    uuid guardian_id FK
    uuid child_id FK
    uuid consent_record_id FK
  }
  consent_records {
    uuid id PK
    uuid guardian_id FK
    varchar abdm_txn_id
  }
  abdm_transactions {
    uuid id PK
    uuid abdm_request_id
    uuid guardian_id FK
  }
  care_contexts {
    uuid id PK
    uuid child_id FK
    text reference_number UK
  }
  health_records {
    uuid id PK
    uuid care_context_id FK
    uuid child_id FK
    uuid created_by_operator_id FK
  }
  hip_link_tokens {
    uuid id PK
    uuid child_id FK
    uuid request_id UK
  }
  hip_link_requests {
    uuid id PK
    uuid child_id FK
    uuid request_id UK
  }
  hiu_consent_requests {
    uuid id PK
    uuid child_id FK
    uuid request_id UK
    text consent_request_id UK
    uuid created_by_operator_id FK
  }
  hiu_consent_artefacts {
    uuid id PK
    text artefact_id UK
    text consent_request_id FK
    uuid child_id FK
  }
  hiu_data_requests {
    uuid id PK
    text artefact_id FK
    uuid child_id FK
    uuid request_id UK
  }
  hiu_received_records {
    uuid id PK
    uuid hiu_data_request_id FK
    uuid child_id FK
    uuid created_by_operator_id FK
  }
  hpr_professionals {
    uuid id PK
    text hpr_id_number UK
  }
  hfr_facilities {
    uuid id PK
    text tracking_id UK
    text facility_id UK
  }
  professional_facility_links {
    uuid id PK
    text hpr_id_number FK
    text facility_id FK
  }
  facility_bridge_links {
    uuid id PK
    text facility_id FK
    text bridge_id
  }
  schema_migrations {
    varchar version PK
    timestamptz applied_at
  }
  identity_remediation_audit {
    uuid id PK
    text table_name
    uuid record_id
  }
  hip_consents {
    uuid id PK
    text consent_id UK
    text status
  }
  hip_data_requests {
    uuid id PK
    text transaction_id UK
    text consent_id
  }
  abdm_callback_deliveries {
    uuid id PK
    text path
    text request_id
  }
  abdm_outbound_notifications {
    uuid id PK
    uuid request_id UK
    text status
  }
  retention_cleanup_runs {
    uuid id PK
    timestamptz started_at
    text status
  }
  hpr_auth_sessions {
    uuid id PK
    text txn_id UK
    text status
  }

  chip_operators ||--o{ guardians : "created_by_operator_id"
  chip_operators ||--o{ children : "created_by_operator_id"
  chip_operators ||--o{ health_records : "created_by_operator_id"
  chip_operators ||--o{ hiu_consent_requests : "created_by_operator_id"
  chip_operators ||--o{ hiu_received_records : "created_by_operator_id"

  guardians ||--o{ guardian_child_links : "guardian_id"
  children ||--o{ guardian_child_links : "child_id"
  consent_records ||--o{ guardian_child_links : "consent_record_id"
  guardians ||--o{ consent_records : "guardian_id"
  guardians ||--o{ abdm_transactions : "guardian_id"

  children ||--o{ care_contexts : "child_id"
  care_contexts ||--o{ health_records : "care_context_id"
  children ||--o{ health_records : "child_id"
  children ||--o{ hip_link_tokens : "child_id"
  children ||--o{ hip_link_requests : "child_id"

  children ||--o{ hiu_consent_requests : "child_id"
  hiu_consent_requests ||--o{ hiu_consent_artefacts : "consent_request_id"
  children ||--o{ hiu_consent_artefacts : "child_id"
  hiu_consent_artefacts ||--o{ hiu_data_requests : "artefact_id"
  children ||--o{ hiu_data_requests : "child_id"
  hiu_data_requests ||--o{ hiu_received_records : "hiu_data_request_id"
  children ||--o{ hiu_received_records : "child_id"

  hpr_professionals ||--o{ professional_facility_links : "hpr_id_number"
  hfr_facilities ||--o{ professional_facility_links : "facility_id"
  hfr_facilities ||--o{ facility_bridge_links : "facility_id"
```

---

## 2. Complete Table, Column, Constraint & Index Inventory (All 26 Tables)

### 2.1 Core, Operator Auth & Shared Audit Infrastructure (`migrate.js`, `001`, `002`, `005`, `006`, `007`, `008`)

1. **`schema_migrations`** (`migrate.js`):
   - Columns: `version VARCHAR(255) PK`, `applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.
2. **`chip_operators`** (`005`, `006`):
   - Columns: `id UUID PK DEFAULT gen_random_uuid()`, `username TEXT NOT NULL UNIQUE`, `password_hash TEXT NOT NULL`, `role TEXT NOT NULL DEFAULT 'operator'`, `active BOOLEAN NOT NULL DEFAULT TRUE`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.
   - Checks: `chip_operators_role_check` (`role IN ('admin', 'clinician', 'operator', 'staff')`).
3. **`abdm_transactions`** (`001`):
   - Columns: `id UUID PK`, `abdm_request_id UUID NOT NULL`, `abdm_txn_id VARCHAR(128)`, `milestone VARCHAR(16) NOT NULL DEFAULT 'M1'`, `operation_type VARCHAR(64) NOT NULL`, `status VARCHAR(24) NOT NULL`, `http_status INTEGER`, `error_code VARCHAR(64)`, `error_message TEXT`, `guardian_id UUID FK -> guardians(id) ON DELETE SET NULL`, `initiated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `completed_at TIMESTAMPTZ`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.
   - Checks & Indexes: `chk_abdm_transactions_status` (`status IN ('initiated', 'pending', 'success', 'failed')`); `idx_abdm_transactions_request_id`, partial `idx_abdm_transactions_txn_id`.
4. **`abdm_callback_deliveries`** (`002`, `006`):
   - Columns: `id UUID PK DEFAULT gen_random_uuid()`, `path TEXT NOT NULL`, `request_id TEXT`, `hip_id TEXT`, `auth_present BOOLEAN NOT NULL`, `header_summary JSONB NOT NULL DEFAULT '{}'`, `processed_status TEXT NOT NULL`, `rejection_reason TEXT`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.
   - Checks & Indexes: `processed_status IN ('processed', 'ack_failed', 'duplicate', 'rejected')`; `idx_abdm_callback_deliveries_req`, partial unique `uq_abdm_callback_processed (path, request_id) WHERE processed_status = 'processed' AND request_id IS NOT NULL`.
5. **`abdm_outbound_notifications`** (`006`):
   - Columns: `id UUID PK DEFAULT gen_random_uuid()`, `milestone TEXT NOT NULL`, `operation_type TEXT NOT NULL`, `target_path TEXT NOT NULL`, `request_id UUID NOT NULL UNIQUE`, `correlation_id TEXT`, `headers_meta JSONB NOT NULL DEFAULT '{}'`, `payload JSONB NOT NULL DEFAULT '{}'`, `status TEXT NOT NULL DEFAULT 'pending'`, `attempts INTEGER NOT NULL DEFAULT 0`, `last_error TEXT`, `last_attempt_at TIMESTAMPTZ`, `sent_at TIMESTAMPTZ`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.
   - Checks & Indexes: `milestone IN ('M1', 'M2', 'M3', 'M4')`, `status IN ('pending', 'sent', 'failed')`; `idx_abdm_outbound_status`, `idx_abdm_outbound_corr`.
6. **`retention_cleanup_runs`** (`007`):
   - Columns: `id UUID PK DEFAULT gen_random_uuid()`, `started_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `completed_at TIMESTAMPTZ`, `status TEXT NOT NULL`, `erased_records_count INTEGER NOT NULL DEFAULT 0`, `erased_keys_count INTEGER NOT NULL DEFAULT 0`, `expired_artefacts_count INTEGER NOT NULL DEFAULT 0`, `expired_requests_count INTEGER NOT NULL DEFAULT 0`, `error_message TEXT`.
   - Checks & Indexes: `status IN ('completed', 'failed')`; `idx_retention_cleanup_runs_started_at`.
7. **`identity_remediation_audit`** (`008`):
   - Columns: `id UUID PK DEFAULT gen_random_uuid()`, `table_name TEXT NOT NULL`, `record_id UUID NOT NULL`, `issue_type TEXT NOT NULL`, `details JSONB NOT NULL DEFAULT '{}'`, `remediated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.

### 2.2 Milestone 1 — Parent Account, Guardian ABHA & Child Identity (`001`, `006`, `008`)

8. **`guardians`** (`001`, `006`, `008`):
   - Columns: `id UUID PK`, `abha_number VARCHAR(17) UNIQUE`, `preferred_abha_address VARCHAR(128)`, `full_name VARCHAR(200)`, `gender VARCHAR(16)`, `date_of_birth DATE`, `dob_raw VARCHAR(24)`, `mobile_masked VARCHAR(24)`, `kyc_verified BOOLEAN NOT NULL DEFAULT FALSE`, `verification_status VARCHAR(64)`, `abha_status VARCHAR(64)`, `profile_synced_at TIMESTAMPTZ`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `created_by_operator_id UUID FK -> chip_operators(id) ON DELETE SET NULL`, `mobile_number VARCHAR(20) UNIQUE`, `mobile_verified BOOLEAN NOT NULL DEFAULT FALSE`, `mobile_verified_at TIMESTAMPTZ`, `email VARCHAR(200)`, `chip_account_status VARCHAR(32) NOT NULL DEFAULT 'active'`, `abha_linked BOOLEAN NOT NULL DEFAULT FALSE`, `abha_linked_at TIMESTAMPTZ`, `recovery_verified_at TIMESTAMPTZ`.
   - Checks & Indexes: `chk_guardians_abha_number_format` (`^[0-9]{2}-[0-9]{4}-[0-9]{4}-[0-9]{4}$`), `chk_guardians_chip_account_status` (`'pending_verification' | 'active' | 'suspended'`), partial `idx_guardians_preferred_abha_address`. Never stores Aadhaar or OTPs.
9. **`children`** (`001`, `006`, `008`):
   - Columns: `id UUID PK`, `chip_patient_code VARCHAR(64) NOT NULL UNIQUE`, `full_name VARCHAR(200) NOT NULL`, `date_of_birth DATE NOT NULL`, `gender VARCHAR(16) NOT NULL`, `child_abha_number VARCHAR(17) UNIQUE`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `created_by_operator_id UUID FK -> chip_operators(id) ON DELETE SET NULL`, `child_abha_address VARCHAR(128) UNIQUE`, `abha_status VARCHAR(32) NOT NULL DEFAULT 'not_linked'`, `abha_verified BOOLEAN NOT NULL DEFAULT FALSE`, `abha_linked_at TIMESTAMPTZ`, `abha_verification_method VARCHAR(64)`, `blood_group VARCHAR(16)`, `notes TEXT`.
   - Checks: `chk_children_abha_number_format`, `chk_children_abha_status` (`'not_linked' | 'unavailable' | 'pending_verification' | 'linked' | 'verified'`).
10. **`guardian_child_links`** (`001`, `008`):
    - Columns: `id UUID PK`, `guardian_id UUID NOT NULL FK -> guardians(id) ON DELETE RESTRICT`, `child_id UUID NOT NULL FK -> children(id) ON DELETE RESTRICT`, `relationship VARCHAR(48) NOT NULL DEFAULT 'parent_guardian'`, `is_primary BOOLEAN NOT NULL DEFAULT TRUE`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `nominee_role VARCHAR(48) NOT NULL DEFAULT 'nominee_guardian'`, `verification_status VARCHAR(32) NOT NULL DEFAULT 'unverified'`, `consent_status VARCHAR(32) NOT NULL DEFAULT 'pending'`, `consent_record_id UUID FK -> consent_records(id) ON DELETE SET NULL`, `verified_at TIMESTAMPTZ`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.
    - Constraints & Indexes: `uq_guardian_child_link UNIQUE (guardian_id, child_id)`, `chk_guardian_child_links_verification_status`, `chk_guardian_child_links_consent_status`, `idx_guardian_child_links_child_id`.
11. **`consent_records`** (`001`):
    - Columns: `id UUID PK`, `guardian_id UUID FK -> guardians(id) ON DELETE SET NULL`, `abdm_txn_id VARCHAR(128)`, `consent_code VARCHAR(64) NOT NULL`, `consent_version VARCHAR(32) NOT NULL`, `integrator_classification VARCHAR(32) NOT NULL`, `operator_name VARCHAR(200)`, `beneficiary_name VARCHAR(200)`, `declarations_accepted JSONB NOT NULL DEFAULT '{}'`, `accepted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.
    - Checks & Indexes: `chk_consent_integrator_classification` (`'unconfirmed' | 'private' | 'government'`), partial `idx_consent_records_abdm_txn_id`.

### 2.3 Milestone 2 — HIP Records & Linking (`002`, `005`, `006`)

12. **`care_contexts`** (`002`):
    - Columns: `id UUID PK DEFAULT gen_random_uuid()`, `child_id UUID NOT NULL FK -> children(id) ON DELETE CASCADE`, `reference_number TEXT NOT NULL UNIQUE`, `patient_reference TEXT NOT NULL`, `display TEXT NOT NULL`, `hi_type TEXT NOT NULL`, `visit_date TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `facility_id TEXT NOT NULL`, `link_status TEXT NOT NULL DEFAULT 'unlinked'`, `linked_abha_address TEXT`, `linked_at TIMESTAMPTZ`, `last_notified_at TIMESTAMPTZ`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.
    - Checks & Indexes: `hi_type IN ('ImmunizationRecord', 'WellnessRecord', 'OPConsultRecord')`, `link_status IN ('unlinked', 'link_pending', 'linked', 'failed')`, `idx_care_contexts_child_id`, `idx_care_contexts_linked_abha`.
13. **`health_records`** (`002`, `006`):
    - Columns: `id UUID PK DEFAULT gen_random_uuid()`, `care_context_id UUID NOT NULL FK -> care_contexts(id) ON DELETE CASCADE`, `child_id UUID NOT NULL FK -> children(id) ON DELETE CASCADE`, `hi_type TEXT NOT NULL`, `title TEXT NOT NULL`, `recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `practitioner_name TEXT NOT NULL`, `organization_name TEXT NOT NULL`, `clinical_data JSONB NOT NULL`, `fhir_bundle JSONB NOT NULL`, `fhir_profile TEXT NOT NULL`, `fhir_valid BOOLEAN NOT NULL DEFAULT TRUE`, `validation_summary JSONB NOT NULL DEFAULT '{}'`, `bundle_sha256 TEXT NOT NULL`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `created_by_operator_id UUID FK -> chip_operators(id) ON DELETE SET NULL`.
    - Indexes: `idx_health_records_care_context_id`, `idx_health_records_child_id`.
14. **`hip_link_tokens`** (`002`):
    - Columns: `id UUID PK DEFAULT gen_random_uuid()`, `child_id UUID FK -> children(id) ON DELETE SET NULL`, `abha_address TEXT NOT NULL`, `abha_number TEXT`, `hip_id TEXT NOT NULL`, `request_id UUID NOT NULL UNIQUE`, `link_token TEXT`, `status TEXT NOT NULL DEFAULT 'pending'`, `error_code TEXT`, `error_message TEXT`, `expires_at TIMESTAMPTZ`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.
    - Checks & Indexes: `status IN ('pending', 'active', 'refused', 'expired', 'failed')`, `idx_hip_link_tokens_abha`.
15. **`hip_link_requests`** (`002`, `005`):
    - Columns: `id UUID PK DEFAULT gen_random_uuid()`, `flow_type TEXT NOT NULL`, `request_id UUID NOT NULL UNIQUE`, `transaction_id TEXT`, `link_ref_number TEXT`, `abha_address TEXT`, `child_id UUID FK -> children(id) ON DELETE SET NULL`, `care_context_refs JSONB NOT NULL DEFAULT '[]'`, `status TEXT NOT NULL DEFAULT 'sent'`, `otp_code_hash TEXT`, `otp_expires_at TIMESTAMPTZ`, `otp_attempts INTEGER NOT NULL DEFAULT 0`, `otp_consumed BOOLEAN NOT NULL DEFAULT FALSE`, `http_status INTEGER`, `error_code TEXT`, `error_message TEXT`, `callback_payload JSONB`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.
    - Checks & Indexes: `flow_type IN ('hip_initiated', 'user_discover', 'user_init', 'user_confirm', 'context_notify', 'sms_notify')`, `status IN ('sent', 'accepted_waiting', 'answered', 'refused', 'timed_out', 'failed')`, `idx_hip_link_requests_txn`, `idx_hip_link_requests_ref`.
16. **`hip_consents`** (`002`):
    - Columns: `id UUID PK DEFAULT gen_random_uuid()`, `consent_id TEXT NOT NULL UNIQUE`, `request_id TEXT`, `status TEXT NOT NULL`, `patient_abha_address TEXT NOT NULL`, `hip_id TEXT NOT NULL`, `hiu_id TEXT`, `hi_types JSONB NOT NULL DEFAULT '[]'`, `care_context_refs JSONB NOT NULL DEFAULT '[]'`, `date_from TIMESTAMPTZ`, `date_to TIMESTAMPTZ`, `data_erase_at TIMESTAMPTZ`, `raw_detail JSONB NOT NULL`, `acknowledged_at TIMESTAMPTZ`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`. (Standalone table logically referenced by `hip_data_requests.consent_id`.)
17. **`hip_data_requests`** (`002`, `005`):
    - Columns: `id UUID PK DEFAULT gen_random_uuid()`, `transaction_id TEXT NOT NULL UNIQUE`, `request_id TEXT NOT NULL`, `consent_id TEXT NOT NULL`, `data_push_url TEXT NOT NULL`, `date_from TIMESTAMPTZ`, `date_to TIMESTAMPTZ`, `hiu_key_material JSONB NOT NULL`, `status TEXT NOT NULL DEFAULT 'received'`, `care_context_statuses JSONB NOT NULL DEFAULT '[]'`, `notify_status TEXT NOT NULL DEFAULT 'pending'`, `notify_attempts INTEGER NOT NULL DEFAULT 0`, `notify_last_error TEXT`, `error_code TEXT`, `error_message TEXT`, `acknowledged_at TIMESTAMPTZ`, `transferred_at TIMESTAMPTZ`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.

### 2.4 Milestone 3 — HIU Consent & Receipt (`003`, `005`, `006`)

18. **`hiu_consent_requests`** (`003`, `006`):
    - Columns: `id UUID PK DEFAULT gen_random_uuid()`, `child_id UUID FK -> children(id) ON DELETE SET NULL`, `patient_abha_address TEXT NOT NULL`, `hip_id TEXT`, `hiu_id TEXT NOT NULL`, `requester_name TEXT NOT NULL`, `purpose_code TEXT NOT NULL`, `purpose_text TEXT NOT NULL`, `hi_types JSONB NOT NULL`, `date_from TIMESTAMPTZ NOT NULL`, `date_to TIMESTAMPTZ NOT NULL`, `request_expiry TIMESTAMPTZ NOT NULL`, `consent_expiry TIMESTAMPTZ`, `data_erase_at TIMESTAMPTZ`, `request_id UUID NOT NULL UNIQUE`, `consent_request_id TEXT UNIQUE`, `consent_status TEXT NOT NULL DEFAULT 'REQUESTED'`, `tx_status TEXT NOT NULL DEFAULT 'sent'`, `status_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `error_code TEXT`, `error_message TEXT`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `created_by_operator_id UUID FK -> chip_operators(id) ON DELETE SET NULL`.
    - Indexes: `idx_hiu_consent_requests_child`, `idx_hiu_consent_requests_abdm_id`.
19. **`hiu_consent_artefacts`** (`003`):
    - Columns: `id UUID PK DEFAULT gen_random_uuid()`, `artefact_id TEXT NOT NULL UNIQUE`, `consent_request_id TEXT FK -> hiu_consent_requests(consent_request_id) ON DELETE SET NULL`, `child_id UUID FK -> children(id) ON DELETE SET NULL`, `patient_abha_address TEXT`, `hip_id TEXT`, `hiu_id TEXT`, `purpose_code TEXT`, `status TEXT NOT NULL DEFAULT 'GRANTED'`, `hi_types JSONB NOT NULL DEFAULT '[]'`, `care_contexts JSONB NOT NULL DEFAULT '[]'`, `date_from TIMESTAMPTZ`, `date_to TIMESTAMPTZ`, `data_erase_at TIMESTAMPTZ`, `raw_artefact JSONB`, `fetch_request_id UUID`, `fetched_at TIMESTAMPTZ`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.
    - Indexes: `idx_hiu_consent_artefacts_req`.
20. **`hiu_data_requests`** (`003`, `005`, `006`):
    - Columns: `id UUID PK DEFAULT gen_random_uuid()`, `artefact_id TEXT NOT NULL FK -> hiu_consent_artefacts(artefact_id) ON DELETE CASCADE`, `child_id UUID FK -> children(id) ON DELETE SET NULL`, `request_id UUID NOT NULL UNIQUE`, `transaction_id TEXT UNIQUE`, `data_push_url TEXT NOT NULL`, `date_from TIMESTAMPTZ NOT NULL`, `date_to TIMESTAMPTZ NOT NULL`, `ephemeral_public_key TEXT NOT NULL`, `ephemeral_private_key_pem TEXT NOT NULL` (AES-256-GCM `enc:v1:...` at rest), `hiu_nonce TEXT NOT NULL`, `care_context_statuses JSONB NOT NULL DEFAULT '[]'`, `stage_status JSONB NOT NULL DEFAULT '{}'`, `key_expiry TIMESTAMPTZ`, `tx_status TEXT NOT NULL DEFAULT 'sent'`, `notify_status TEXT NOT NULL DEFAULT 'pending'`, `notify_attempts INTEGER NOT NULL DEFAULT 0`, `notify_last_error TEXT`, `error_code TEXT`, `error_message TEXT`, `receipt_notified_at TIMESTAMPTZ`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.
    - Indexes: `idx_hiu_data_requests_txn`.
21. **`hiu_received_records`** (`003`, `005`, `006`):
    - Columns: `id UUID PK DEFAULT gen_random_uuid()`, `hiu_data_request_id UUID NOT NULL FK -> hiu_data_requests(id) ON DELETE CASCADE`, `transaction_id TEXT NOT NULL`, `artefact_id TEXT NOT NULL`, `child_id UUID FK -> children(id) ON DELETE SET NULL`, `care_context_reference TEXT NOT NULL`, `hi_type TEXT NOT NULL`, `supported_hi_type BOOLEAN NOT NULL DEFAULT TRUE`, `fhir_bundle JSONB NOT NULL`, `fhir_valid BOOLEAN NOT NULL DEFAULT FALSE`, `validation_summary JSONB NOT NULL DEFAULT '{}'`, `bundle_sha256 TEXT NOT NULL`, `checksum_verified BOOLEAN NOT NULL DEFAULT FALSE`, `received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `erased_at TIMESTAMPTZ`, `created_by_operator_id UUID FK -> chip_operators(id) ON DELETE SET NULL`.
    - Constraints & Indexes: `uq_hiu_received_txn_cc UNIQUE (transaction_id, care_context_reference, bundle_sha256)`, `idx_hiu_received_records_child`, `idx_hiu_received_records_txn`.

### 2.5 Milestone 4 — HPR & HFR Registries (`004`)

22. **`hpr_auth_sessions`** (`004`):
    - Columns: `id UUID PK DEFAULT gen_random_uuid()`, `txn_id TEXT NOT NULL UNIQUE`, `auth_method TEXT NOT NULL`, `redirect_url TEXT`, `redirect_expires_at TIMESTAMPTZ`, `aadhaar_authenticated BOOLEAN NOT NULL DEFAULT FALSE`, `hpr_id_number TEXT`, `hpr_id TEXT`, `hpr_token TEXT`, `role_selected TEXT`, `status TEXT NOT NULL DEFAULT 'initiated'`, `error_code TEXT`, `error_message TEXT`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.
23. **`hpr_professionals`** (`004`):
    - Columns: `id UUID PK DEFAULT gen_random_uuid()`, `hpr_id_number TEXT NOT NULL UNIQUE`, `hpr_id TEXT`, `full_name TEXT NOT NULL`, `category_code TEXT NOT NULL`, `sub_category_code TEXT`, `system_of_medicine TEXT`, `council_code TEXT`, `registration_number TEXT`, `registration_status TEXT NOT NULL DEFAULT 'pending'`, `raw_profile JSONB NOT NULL DEFAULT '{}'`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.
24. **`hfr_facilities`** (`004`):
    - Columns: `id UUID PK DEFAULT gen_random_uuid()`, `tracking_id TEXT UNIQUE`, `facility_id TEXT UNIQUE`, `facility_name TEXT NOT NULL`, `ownership_code TEXT`, `system_of_medicine TEXT`, `facility_type TEXT`, `state_lgd_code TEXT`, `district_lgd_code TEXT`, `sub_district_lgd_code TEXT`, `address_line1 TEXT`, `pincode TEXT`, `status TEXT NOT NULL DEFAULT 'draft'`, `raw_facility JSONB NOT NULL DEFAULT '{}'`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.
25. **`professional_facility_links`** (`004`, local CHIP roster assignment only):
    - Columns: `id UUID PK DEFAULT gen_random_uuid()`, `hpr_id_number TEXT NOT NULL FK -> hpr_professionals(hpr_id_number) ON DELETE CASCADE`, `facility_id TEXT NOT NULL FK -> hfr_facilities(facility_id) ON DELETE CASCADE`, `role_at_facility TEXT NOT NULL DEFAULT 'Practitioner'`, `status TEXT NOT NULL DEFAULT 'active'`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.
    - Constraints: `uq_prof_facility UNIQUE (hpr_id_number, facility_id)`.
26. **`facility_bridge_links`** (`004`, admin-guarded external Bridge sync):
    - Columns: `id UUID PK DEFAULT gen_random_uuid()`, `facility_id TEXT NOT NULL FK -> hfr_facilities(facility_id) ON DELETE CASCADE`, `bridge_id TEXT NOT NULL`, `hip_name TEXT NOT NULL`, `service_type TEXT NOT NULL CHECK (service_type IN ('HIP', 'HIU'))`, `active BOOLEAN NOT NULL DEFAULT TRUE`, `status TEXT NOT NULL DEFAULT 'pending'`, `error_message TEXT`, `last_synced_at TIMESTAMPTZ`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.
    - Constraints: `uq_facility_bridge_type UNIQUE (facility_id, bridge_id, service_type)`.
