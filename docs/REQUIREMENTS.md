# CHIP — Project Requirements (`docs/REQUIREMENTS.md`)

This document specifies the functional, non-functional, security, and infrastructure requirements derived from the Child Health Infrastructure Platform (CHIP) codebase and assessment scope. It explicitly distinguishes **implemented core scope** from **optional or externally gated capabilities**.

---

## 1. Functional Requirements

### 1.1 Milestone 1 — Identity, Parent Accounts & Child Patient Separation
| ID | Requirement | Status | Scope Category |
| :--- | :--- | :--- | :--- |
| **FR-M1-1** | Parent/guardian CHIP account registration (`fullName`, mandatory 10-digit `mobile`, email optional) verified via mobile OTP without requiring Aadhaar. | Implemented (`otpDeliveryFn` required -> `503 CHIP-SMS-DELIVERY-NOT-CONFIGURED` when unset) | Required (clinic-assisted under operator gate) |
| **FR-M1-2** | Parent CHIP login and account recovery using verified mobile number + OTP (no Aadhaar on routine login). | Implemented (`otpDeliveryFn` required -> `503` when unset) | Required |
| **FR-M1-3** | Parent's own ABHA creation via Aadhaar OTP (`abha-enrollment v1.4`) or existing ABHA login (Aadhaar/Mobile OTP) linked separately to `guardians`. | Implemented with mocked ABDM | Required |
| **FR-M1-4** | Child patient profile (`children`) registered under a parent/guardian account (`guardianId` required) with independent identity and `child_abha_number = NULL` unless legitimately verified. | Implemented and locally tested (`PG 17`) | Required |
| **FR-M1-5** | Support multiple dependent children per parent and multiple authorised guardians/nominees per child (`guardian_child_links`). | Implemented and locally tested (`PG 17`) | Required |
| **FR-M1-6** | Prevent any guardian ABHA number/address from being copied to child records (`GUARDIAN_CHILD_ABHA_MISMATCH`). | Implemented and locally tested (`PG 17`) | Required |
| **FR-M1-7** | Child ABHA enrolment (`authMethods: ["child"]`) and parent child-list sync (`GET /enrollment/profile/children`). | Gated (`403 CHIP-CHILD-ABHA-UNAVAILABLE` unless `government` + `BENEFIT_NAME`) | Gated by NHA eligibility |
| **FR-M1-8** | Optional M1 journeys (Find ABHA by mobile, Scan & Share counter QR, Biometric/Demographic auth). | Deferred / Not implemented | Optional / Out of initial scope |

### 1.2 Milestone 2 — Health Information Provider (HIP) & Clinical Records
- **FR-M2-1:** Record pediatric visits for `ImmunizationRecord`, `WellnessRecord`, and `OPConsultRecord` persisted in `care_contexts` and `health_records`.
- **FR-M2-2:** Generate NRCeS `v6.5.0` FHIR R4 `DocumentBundle` payloads with the child as `Patient`, optional guardian as `RelatedPerson`, and 5-level offline validation (`fullIgConformance: false`).
- **FR-M2-3:** HIP link tokens, HIP-initiated linking, context-update notification (`/link/context/notify`), ABDM SMS deep-link notification (`/link/patient/links/sms/notify2`, a gateway notice separate from CHIP OTP SMS), and user-initiated discovery/linking (`scrypt`-hashed CSPRNG OTP; SMS OTP gateway unimplemented and `/on-init` currently still sends when `otpDeliveryFn` is unset).
- **FR-M2-4:** Consent notification handling (`KNOWN_ISSUES.md`: currently defaults missing status to `GRANTED`) and paged `Curve25519` ECDH + HKDF-SHA256 + AES-256-GCM encrypted transfer (with MD5 plaintext checksum) and manual outbox retry (`/api/m2/notifications/:transactionId/retry`).

### 1.3 Milestone 3 — Health Information User (HIU) Consent & Receipt
- **FR-M3-1:** Initiate consent requests with distinct `requestExpiry`, `consentExpiry`, and `dataEraseAt`.
- **FR-M3-2:** Handle ABDM `/api/v3/hiu/*` callbacks synchronously inside the HTTP request (`on-init`, `notify`, `on-fetch`, `on-request`), excluding unimplemented consent-status polling (`on-status`). (`on-fetch` currently defaults missing status to `GRANTED`.)
- **FR-M3-3:** Encrypt ephemeral X25519 private keys at rest (`keyVault.js`: deterministic dev fallback in `env.js` outside production, fail-closed in production, no rotation/KMS), receive `/api/m3/data-push` payloads (checks MD5 transfer checksum when provided, stores SHA-256 `bundle_sha256`, currently lacks caller auth middleware and persists failed FHIR/association entries with `fhir_valid = FALSE`), and execute idempotent `dataEraseAt` cleanup (`npm run retention:cleanup` or admin `/api/m3/retention/cleanup`).

### 1.4 Milestone 4 — HPR & HFR Registries
- **FR-M4-1:** Practitioner Aadhaar redirect link (5-min expiry), password auth (`hpr_token` retained server-side), HPR registration/lookup, and NHPR master-data fetch (`categories`, `states`, `medicalCouncils`, `nurseCouncils`, `systemsOfMedicine`).
- **FR-M4-2:** Facility search, deduplication (`/search/address/filter/deduplicate`), 4-step facility onboarding (`basic`, `additional`, `detailed`, `submit`), local CHIP professional-facility assignment, and admin-only facility-bridge linkage.

---

## 2. Non-Functional, Security & Privacy Requirements

- **NFR-SEC-1 (Operator RBAC & Anti-IDOR):** `HttpOnly` HMAC-signed session cookies (`chip_operator_session`), `scrypt` password hashing, `admin | clinician | staff | operator` roles, `created_by_operator_id` ownership isolation, and admin-only guards on `/api/m3/retention/cleanup` and `/api/m4/hfr/bridge-links`.
- **NFR-SEC-2 (Aadhaar & OTP Non-Retention):** Aadhaar is accepted transiently for RSA-OAEP SHA-1 encryption, cleared from session memory upon completion, and never persisted in PostgreSQL, logs, transactions, seed data, or browser storage. Plaintext OTPs are never persisted or returned in HTTP responses.
- **NFR-SEC-3 (Zero-Identifier Clinical UI):** UI never renders internal/database IDs, ABHA numbers/addresses, HPIDs, HFR IDs, transaction IDs, passwords, OTPs, tokens, or raw FHIR JSON.
- **NFR-SEC-4 (SSRF & Callback Integrity):** Enforces HTTPS/non-private `dataPushUrl` in external mode, distinct callback vs data-push URLs, Bearer presence + conditional JWT/JWKS (when key/JWKS configured) + configured facility ID + `requestId` correlation, duplicate suppression (`uq_abdm_callback_processed`), and outbox `ack_failed` tracking (`/api/m3/data-push` does not yet apply sender auth middleware; see `KNOWN_ISSUES.md`).
- **NFR-AUDIT-1:** Structured logger (`logger.js` `sanitizeForLog()`, matching exact sensitive key names and Postgres URI credentials — does not detect arbitrary free-text PII) and PostgreSQL operational/audit tables (`abdm_transactions`, `abdm_callback_deliveries`, `abdm_outbound_notifications`, `consent_records`, `identity_remediation_audit`, `retention_cleanup_runs`).

---

## 3. Runtime & Infrastructure Requirements

| Dependency | Verified Local Version | Mandatory vs. Optional |
| :--- | :--- | :--- |
| **Node.js** | `v22.16.0` (LTS v22.x) | Mandatory runtime |
| **npm** | `10.9.2` (workspaces + lockfile v3) | Mandatory package manager |
| **PostgreSQL** | PostgreSQL `17` (native Windows verified) | Mandatory persistence |
| **ABDM / NHPR Sandbox** | HIE-CM v3 & NHPR `/v4/int` | Optional locally (mocked); mandatory for live sandbox |
| **External SMS / IG Tooling** | Authoritative SMS provider, NHA `BENEFIT_NAME`, HL7 FHIR Java IG Validator | Deferred external dependencies |
