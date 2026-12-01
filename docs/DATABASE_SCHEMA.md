# CHIP — PostgreSQL Database Schema (`001`–`005`)

CHIP uses **native Windows PostgreSQL 17** with 5 transactional SQL migrations (`backend/src/db/migrations/001_*.sql` through `005_*.sql`) totaling **23 tables**.

---

## 1. Entity-Relationship Diagram

```mermaid
erDiagram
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

  hpr_professionals ||--o{ professional_facility_links : "works_at"
  hfr_facilities ||--o{ professional_facility_links : "hosts"
  hfr_facilities ||--o{ facility_bridge_links : "routes_via"
```

---

## 2. Table Inventory

### M1 & Shared Core (`001_m1_foundation.sql`, `005_security_and_reliability.sql`)
- **`guardians`**: `id` (`UUID PK`), `abha_number` (`VARCHAR(17) UNIQUE`, `NN-NNNN-NNNN-NNNN` check), `preferred_abha_address`, `full_name`, `gender`, `date_of_birth`, `mobile_masked`, `kyc_verified`, `abha_status`.
- **`children`**: `id` (`UUID PK`), `chip_patient_code` (`UNIQUE`), `full_name`, `date_of_birth`, `gender`, `child_abha_number` (`UNIQUE`, `NULL` until Child ABHA enabled).
- **`guardian_child_links`**: `id` (`UUID PK`), `guardian_id` (`FK -> guardians`), `child_id` (`FK -> children`), `relationship`, `is_primary`, `UNIQUE(guardian_id, child_id)`.
- **`consent_records`**: `id` (`UUID PK`), `guardian_id` (`FK`), `abdm_txn_id`, `consent_code`, `consent_version`, `integrator_classification`, `declarations_accepted` (`JSONB`).
- **`abdm_transactions`**: `id` (`UUID PK`), `abdm_request_id` (`UUID`), `abdm_txn_id`, `milestone`, `operation_type`, `status` (`initiated|pending|success|failed`), `http_status`, `error_code`, `error_message` (sanitized).
- **`chip_operators`** (`005`): `id` (`UUID PK`), `username` (`UNIQUE`), `password_hash` (`scrypt`), `role` (`admin|clinician|operator`), `active`.
- **`schema_migrations`**: `filename` (`TEXT PK`), `applied_at`.

### M2 — HIP & Clinical Records (`002_m2_hip_records.sql`, `005`)
- **`care_contexts`**: `id` (`UUID PK`), `child_id` (`FK -> children`), `reference_number` (`UNIQUE`), `patient_reference`, `hi_type`, `facility_id`, `link_status` (`unlinked|link_pending|linked|failed`), `linked_abha_address`.
- **`health_records`**: `id` (`UUID PK`), `care_context_id` (`FK`), `child_id` (`FK`), `hi_type`, `clinical_data` (`JSONB`), `fhir_bundle` (`JSONB`), `fhir_profile`, `fhir_valid`, `bundle_sha256`.
- **`hip_link_tokens`**: `id` (`UUID PK`), `abha_address`, `hip_id`, `request_id` (`UUID UNIQUE`), `link_token`, `status`, `expires_at`.
- **`hip_link_requests`**: `id` (`UUID PK`), `flow_type`, `request_id` (`UUID UNIQUE`), `transaction_id`, `link_ref_number`, `otp_code_hash` (`scrypt`), `otp_expires_at`, `otp_attempts`, `otp_consumed` (`005`).
- **`hip_consents`**: `id` (`UUID PK`), `consent_id` (`UNIQUE`), `status` (`GRANTED|REVOKED|EXPIRED|PAUSED`), `hi_types` (`JSONB`), `care_context_refs` (`JSONB`), `date_from`, `date_to`, `data_erase_at`.
- **`hip_data_requests`**: `id` (`UUID PK`), `transaction_id` (`UNIQUE`), `consent_id`, `data_push_url`, `status`, `care_context_statuses` (`JSONB`), `notify_status`, `notify_attempts`, `notify_last_error` (`005`).
- **`abdm_callback_deliveries`**: `id` (`UUID PK`), `path`, `request_id`, `hip_id`, `auth_present`, `header_summary` (`JSONB` lengths only), `processed_status` (`processed|duplicate|rejected`).

### M3 — HIU Consent & Exchange (`003_m3_hiu_consent.sql`, `005`)
- **`hiu_consent_requests`**: `id` (`UUID PK`), `child_id` (`FK`), `patient_abha_address`, `purpose_code`, `hi_types` (`JSONB`), `request_id` (`UUID UNIQUE`), `consent_request_id` (`UNIQUE`), `consent_status`, `tx_status`.
- **`hiu_consent_artefacts`**: `id` (`UUID PK`), `artefact_id` (`TEXT UNIQUE`), `consent_request_id` (`FK`), `status`, `hi_types`, `date_from`, `date_to`, `data_erase_at`, `raw_artefact`.
- **`hiu_data_requests`**: `id` (`UUID PK`), `artefact_id` (`FK`), `request_id` (`UUID UNIQUE`), `transaction_id` (`UNIQUE`), `ephemeral_public_key`, `ephemeral_private_key_pem` (`AES-256-GCM enc:v1:...` at rest, `[ERASED]` after use), `hiu_nonce`, `tx_status`, `notify_status`, `notify_attempts`, `notify_last_error` (`005`).
- **`hiu_received_records`**: `id` (`UUID PK`), `hiu_data_request_id` (`FK`), `transaction_id`, `care_context_reference`, `hi_type`, `fhir_bundle` (`JSONB`), `fhir_valid`, `bundle_sha256`, `checksum_verified`, `erased_at` (`005`), `UNIQUE(transaction_id, care_context_reference, bundle_sha256)`.

### M4 — HPR & HFR Registries (`004_m4_hpr_hfr.sql`)
- **`hpr_auth_sessions`**: `id` (`UUID PK`), `txn_id` (`UNIQUE`), `auth_method`, `hpr_id_number`, `hpr_token` (server-side only), `status`.
- **`hpr_professionals`**: `id` (`UUID PK`), `hpr_id_number` (`UNIQUE`), `full_name`, `category_code`, `registration_status`.
- **`hfr_facilities`**: `id` (`UUID PK`), `tracking_id` (`UNIQUE`), `facility_id` (`UNIQUE`), `facility_name`, `status`.
- **`professional_facility_links`**: `id` (`UUID PK`), `hpr_id_number` (`FK`), `facility_id` (`FK`), `role_at_facility`, `UNIQUE(hpr_id_number, facility_id)` (local CHIP DB association).
- **`facility_bridge_links`**: `id` (`UUID PK`), `facility_id` (`FK`), `bridge_id`, `hip_name`, `service_type` (`HIP|HIU`), `active`, `status`, `UNIQUE(facility_id, bridge_id, service_type)`.
