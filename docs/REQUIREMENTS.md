# CHIP — Project Requirements (`REQUIREMENTS.md`)

This document defines the implemented functional requirements, non-functional requirements, and runtime/infrastructure prerequisites for **CHIP** (Child Health Infrastructure Platform).

---

## 1. Functional Requirements

### 1.1 Parent/Guardian CHIP Account & ABHA (M1)
- **Parent Registration & Login:** Parents/guardians register with full name, mandatory mobile number, and ephemeral mobile OTP verification, and sign in or recover access via registered mobile number + OTP without requiring Aadhaar.
- **Parent's Own ABHA:** Parents may optionally authenticate an existing ABHA or enrol for an adult ABHA via Aadhaar OTP (`abha-enrollment` `v1.4` consent) and link it to their CHIP account.
- **Aadhaar Non-Retention:** Parent Aadhaar numbers are used transiently for RSA-encrypted ABDM requests only, cleared from memory immediately after verification, and never stored in PostgreSQL, logs, transactions, or browser storage.

### 1.2 Child Patient Profiles & Guardian Relationships (M1)
- **Independent Child Identity:** Every child has an independent patient record (`children`) registered under a parent/guardian CHIP account without requiring a guardian ABHA or child ABHA.
- **Identity Separation:** Guardian ABHA numbers and ABHA addresses must never be copied into child ABHA fields (`GUARDIAN_CHILD_ABHA_MISMATCH`).
- **Guardian/Nominee Relationships:** `guardian_child_links` supports multiple children per parent account and multiple authorised guardians per child, tracking `relationship`, `nominee_role`, `verification_status`, `consent_status`, and audit timestamps.
- **Child ABHA Eligibility:** Child ABHA creation (`authMethods: ["child"]`) and parent child-list retrieval are executed only when `ABDM_INTEGRATOR_TYPE=government` and `ABDM_BENEFIT_NAME` are configured; otherwise CHIP blocks the restricted call (`403 CHIP-CHILD-ABHA-UNAVAILABLE`) and keeps the child active in CHIP. Existing child ABHAs require verified ABDM `X-token` authentication before linking.

### 1.3 Health Records & HIP Operations (M2)
- **Clinical Charting:** Create and view child `ImmunizationRecord`, `WellnessRecord`, and `OPConsultRecord` entries linked to `care_contexts`.
- **FHIR Document Bundles:** Generate and validate NRCeS `v6.5.0` `DocumentBundle` JSON identifying the child as `Patient` and including `RelatedPerson` (referencing the child `Patient`) when guardian details are present.
- **HIP Linking & Data Transfer:** Support link-token generation, HIP-initiated care-context linking, context-update notification, ABDM SMS deep-link notification (`sms/notify2`), user-initiated discovery/linking (`scrypt`-hashed CSPRNG OTP), consent notification handling, and paged `Curve25519` ECDH + HKDF-SHA256 + AES-256-GCM health-info delivery with outbox retry.

### 1.4 Consent & HIU Operations (M3)
- **Consent Management:** Initiate consent requests with distinct `requestExpiry`, `consentExpiry`, and `dataEraseAt`; process `/api/v3/hiu/*` callbacks; validate artefact status (`GRANTED`, `REVOKED`, `EXPIRED`) and date bounds.
- **Health Information Receipt & Retention:** Encrypt ephemeral X25519 private keys at rest (`AES-256-GCM`), decrypt and validate incoming `/api/m3/data-push` bundles across 8 isolated stages, notify ABDM receipt, and enforce idempotent `dataEraseAt` cleanup (`npm run retention:cleanup`).

### 1.5 Healthcare Professionals & Facilities (M4)
- **HPR:** Practitioner Aadhaar redirect/status/verify, HPID creation, password login (`hpr_token` kept server-side), registration, lookup, and NHPR master-data retrieval (`categories`, `states`, `medicalCouncils`, `nurseCouncils`, `systemsOfMedicine`).
- **HFR:** Facility search, deduplication, 4-step onboarding (`basic`, `additional`, `detailed`, `submit`), local CHIP professional-to-facility assignment, and admin-only facility-to-bridge linkage.

---

## 2. Non-Functional Requirements

- **Authentication & Authorisation:** `HttpOnly` HMAC-signed session cookies (`chip_operator_session`), `scrypt` password hashing, `admin | clinician | staff | operator` RBAC, `created_by_operator_id` row scoping, and admin-only guards on `/api/m3/retention/cleanup` and `/api/m4/hfr/bridge-links`.
- **Data Confidentiality & Privacy:** Zero display of internal IDs, ABHA numbers/addresses, Aadhaar numbers, OTPs, tokens, or passwords in the clinical UI; secret-redacting structured logger (`logger.js`).
- **Callback Validation & Idempotency:** Bearer + `X-HIP-ID`/`X-HIU-ID` checks, optional RSA/ECDSA JWT/JWKS verification, `response.requestId` / `REQUEST-ID` correlation, unique processed-callback indexing (`uq_abdm_callback_processed`), and durable outbound outbox (`abdm_outbound_notifications`).
- **SSRF & Input Safety:** UUID parameter validation (`requireUuidParam`), `dataPushUrl` SSRF blocking (rejecting metadata/private/non-HTTPS external targets), and bounded retry/timeout handling.
- **Auditability & Retention:** PostgreSQL `abdm_transactions`, `abdm_callback_deliveries`, `identity_remediation_audit`, and `retention_cleanup_runs`.
- **Responsive UI:** Accessible desktop and mobile React clinical layout without developer diagnostics.

---

## 3. Runtime & Infrastructure Requirements

| Category | Requirement | Mandatory vs. Optional |
|---|---|---|
| **Runtime** | Node.js `v22.x` (`v22.16.0` verified), npm `10+` | Mandatory |
| **Database** | PostgreSQL 17 (native Windows/Linux service) | Mandatory |
| **Environment** | `.env` with `DATABASE_URL`, `CHIP_KEY_ENCRYPTION_KEY` (prod), `CHIP_OPERATOR_SESSION_SECRET` (prod) | Mandatory |
| **ABDM Sandbox** | `ABDM_CLIENT_ID`, `ABDM_CLIENT_SECRET`, `ABDM_HIP_ID`, `ABDM_HIU_ID`, `ABDM_HFR_ID`, `ABDM_BRIDGE_ID` | Optional for local/mocked dev; mandatory for live sandbox |
| **Public Ingress** | HTTPS reverse proxy for `ABDM_BRIDGE_CALLBACK_URL` and `ABDM_HIU_DATA_PUSH_URL` | Optional for local dev; mandatory for external sandbox |
| **External SMS / IG** | Clinic SMS OTP provider (`otpDeliveryFn`), NHA Child ABHA approval (`ABDM_BENEFIT_NAME`), Java HL7 FHIR IG Validator | Optional / Deferred external dependencies |
