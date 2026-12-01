# CHIP — PostgreSQL Database Schema (`001`–`008`)

CHIP uses **native Windows PostgreSQL 17** with **8** transactional SQL migrations (`backend/src/db/migrations/001_*.sql` through `008_*.sql`) totaling **26 tables**.

---

## 1. Entity-Relationship Diagram

```mermaid
erDiagram
  chip_operators ||--o{ guardians : "owns"
  chip_operators ||--o{ children : "owns"
  chip_operators ||--o{ health_records : "owns"
  chip_operators ||--o{ hiu_consent_requests : "owns"
  chip_operators ||--o{ hiu_received_records : "owns"

  guardians ||--o{ guardian_child_links : "links"
  children ||--o{ guardian_child_links : "linked_to"
  guardians ||--o{ consent_records : "consented"
  guardians ||--o{ abdm_transactions : "actor"

  children ||--o{ care_contexts : "owns"
  care_contexts ||--o{ health_records : "contains"
  children ||--o{ health_records : "subject"
  children ||--o{ hip_link_tokens : "subject"
  children ||--o{ hip_link_requests : "subject"

  children ||--o{ hiu_consent_requests : "subject"
  hiu_consent_requests ||--o{ hiu_consent_artefacts : "grants"
  hiu_consent_artefacts ||--o{ hiu_data_requests : "authorizes"
  hiu_data_requests ||--o{ hiu_received_records : "receives"

  hpr_professionals ||--o{ professional_facility_links : "assigned_local"
  hfr_facilities ||--o{ professional_facility_links : "hosts_local"
  hfr_facilities ||--o{ facility_bridge_links : "routes_via"
```

---

## 2. Table Inventory (26 Tables)

### Shared Core, Identity & Reliability (`001`, `005`, `006`, `007`, `008`)
- **`schema_migrations`**: `filename` (`TEXT PK`), `applied_at` (`TIMESTAMPTZ`).
- **`chip_operators`** (`005`, `006`): `id` (`UUID PK`), `username` (`UNIQUE`), `password_hash` (`scrypt`), `role` (`CHECK IN ('admin', 'clinician', 'staff', 'operator')`), `active`, `created_at`, `updated_at`.
- **`guardians`** (`001`, `006`, `008`): `id` (`UUID PK`), `mobile_number` (`UNIQUE`), `mobile_verified`, `mobile_verified_at`, `chip_account_status`, `abha_linked`, `abha_linked_at`, `abha_number` (`VARCHAR(17) UNIQUE`, `^\d{2}-\d{4}-\d{4}-\d{4}$`), `preferred_abha_address` (`UNIQUE`), `full_name`, `gender`, `date_of_birth`, `mobile_masked`, `kyc_verified`, `abha_status`, `created_by_operator_id` (`UUID FK -> chip_operators`).
- **`identity_remediation_audit`** (`008`): `id` (`UUID PK`), `table_name`, `record_id`, `issue_type`, `details` (`JSONB`), `remediated_at` (`TIMESTAMPTZ`) — auditable remediation log for clearing any misattributed guardian-to-child ABHA links.
- **`children`** (`001`, `006`): `id` (`UUID PK`), `chip_patient_code` (`UNIQUE`), `full_name`, `date_of_birth`, `gender`, `child_abha_number` (`UNIQUE`, `NULL` until Child ABHA enabled), `created_by_operator_id` (`UUID FK -> chip_operators`).
- **`guardian_child_links`** (`001`): `id` (`UUID PK`), `guardian_id` (`FK -> guardians`), `child_id` (`FK -> children`), `relationship`, `is_primary`, `UNIQUE(guardian_id, child_id)`.
- **`consent_records`** (`001`): `id` (`UUID PK`), `guardian_id` (`FK`), `abdm_txn_id`, `consent_code`, `consent_version`, `integrator_classification`, `declarations_accepted` (`JSONB`).
- **`abdm_transactions`** (`001`): `id` (`UUID PK`), `abdm_request_id` (`UUID`), `abdm_txn_id`, `milestone`, `operation_type`, `status` (`initiated|pending|success|failed`), `http_status`, `error_code`, `error_message` (sanitized).
- **`abdm_callback_deliveries`** (`002`, `006`): `id` (`UUID PK`), `path`, `request_id`, `hip_id`, `auth_present`, `header_summary` (`JSONB` header lengths only), `processed_status` (`CHECK IN ('processed', 'ack_failed', 'duplicate', 'rejected')`), `rejection_reason`, partial unique index `uq_abdm_callback_processed` on `(path, request_id) WHERE processed_status = 'processed'`.
- **`abdm_outbound_notifications`** (`006`): `id` (`UUID PK`), `milestone`, `operation_type`, `target_path`, `request_id` (`UUID UNIQUE`), `correlation_id`, `status` (`CHECK IN ('pending', 'sent', 'failed')`), `attempts`, `last_error`, `headers_meta` (`JSONB`), `payload_digest`, `sent_at`, `created_at`, `updated_at`.
- **`retention_cleanup_runs`** (`007`): `id` (`UUID PK`), `started_at`, `completed_at`, `status` (`CHECK IN ('completed', 'failed')`), `erased_records_count`, `erased_keys_count`, `expired_artefacts_count`, `expired_requests_count`, `error_message`.

### HIP & Clinical Records (`002`, `005`, `006`)
- **`care_contexts`**: `id` (`UUID PK`), `child_id` (`FK -> children`), `reference_number` (`UNIQUE`), `patient_reference`, `hi_type`, `facility_id`, `link_status` (`unlinked|link_pending|linked|failed`), `linked_abha_address`.
- **`health_records`** (`002`, `006`): `id` (`UUID PK`), `care_context_id` (`FK`), `child_id` (`FK`), `hi_type`, `clinical_data` (`JSONB`), `fhir_bundle` (`JSONB`), `fhir_profile`, `fhir_valid`, `bundle_sha256`, `created_by_operator_id` (`UUID FK -> chip_operators`).
- **`hip_link_tokens`**: `id` (`UUID PK`), `abha_address`, `hip_id`, `request_id` (`UUID UNIQUE`), `link_token`, `status`, `expires_at`.
- **`hip_link_requests`** (`002`, `005`): `id` (`UUID PK`), `flow_type`, `request_id` (`UUID UNIQUE`), `transaction_id`, `link_ref_number`, `otp_code_hash` (`scrypt`), `otp_expires_at`, `otp_attempts`, `otp_consumed`.
- **`hip_consents`**: `id` (`UUID PK`), `consent_id` (`UNIQUE`), `status` (`GRANTED|REVOKED|EXPIRED|PAUSED`), `hi_types` (`JSONB`), `care_context_refs` (`JSONB`), `date_from`, `date_to`, `data_erase_at`.
- **`hip_data_requests`** (`002`, `005`): `id` (`UUID PK`), `transaction_id` (`UNIQUE`), `consent_id`, `data_push_url`, `status`, `care_context_statuses` (`JSONB`), `notify_status`, `notify_attempts`, `notify_last_error`.

### HIU Consent & Data Flow (`003`, `005`, `006`)
- **`hiu_consent_requests`** (`003`, `006`): `id` (`UUID PK`), `child_id` (`FK`), `patient_abha_address`, `purpose_code`, `hi_types` (`JSONB`), `date_from`, `date_to`, `request_expiry`, `consent_expiry`, `data_erase_at`, `request_id` (`UUID UNIQUE`), `consent_request_id` (`UNIQUE`), `consent_status`, `tx_status`, `created_by_operator_id` (`UUID FK -> chip_operators`).
- **`hiu_consent_artefacts`**: `id` (`UUID PK`), `artefact_id` (`TEXT UNIQUE`), `consent_request_id` (`FK`), `status`, `hi_types`, `date_from`, `date_to`, `data_erase_at`, `raw_artefact` (`JSONB`, scrubbed to `NULL` after expiry cleanup).
- **`hiu_data_requests`** (`003`, `005`, `006`): `id` (`UUID PK`), `artefact_id` (`FK`), `request_id` (`UUID UNIQUE`), `transaction_id` (`UNIQUE`), `ephemeral_public_key`, `ephemeral_private_key_pem` (`AES-256-GCM enc:v1:...` at rest, `[ERASED]` after use/expiry), `hiu_nonce`, `care_context_statuses` (`JSONB`), `stage_status` (`JSONB`), `key_expiry`, `tx_status`, `notify_status`, `notify_attempts`, `notify_last_error`.
- **`hiu_received_records`** (`003`, `005`, `006`): `id` (`UUID PK`), `hiu_data_request_id` (`FK`), `transaction_id`, `care_context_reference`, `hi_type`, `fhir_bundle` (`JSONB`, erased to `{}` past `data_erase_at`), `fhir_valid`, `bundle_sha256`, `checksum_verified`, `erased_at`, `created_by_operator_id` (`UUID FK -> chip_operators`), `UNIQUE(transaction_id, care_context_reference, bundle_sha256)`.

### HPR & HFR Registries (`004`)
- **`hpr_auth_sessions`**: `id` (`UUID PK`), `txn_id` (`UNIQUE`), `auth_method`, `hpr_id_number`, `hpr_token` (server-side only), `status`.
- **`hpr_professionals`**: `id` (`UUID PK`), `hpr_id_number` (`UNIQUE`), `full_name`, `category_code`, `registration_status`.
- **`hfr_facilities`**: `id` (`UUID PK`), `tracking_id` (`UNIQUE`), `facility_id` (`UNIQUE`), `facility_name`, `status` (`draft|additional_saved|detailed_saved|submitted|verified`).
- **`professional_facility_links`**: `id` (`UUID PK`), `hpr_id_number` (`FK`), `facility_id` (`FK`), `role_at_facility`, `UNIQUE(hpr_id_number, facility_id)` (local CHIP clinic assignment only; distinct from external registry confirmation).
- **`facility_bridge_links`**: `id` (`UUID PK`), `facility_id` (`FK`), `bridge_id`, `hip_name`, `service_type` (`HIP|HIU`), `active`, `status`, `UNIQUE(facility_id, bridge_id, service_type)`.
