# CHIP — M1 Architecture & Technical Reference

This document summarizes the implemented **Milestone 1 (M1)** architecture, PostgreSQL schema, API routes, security controls, and current limitations of **CHIP** (Child Health Infrastructure Platform).

---

## 1. Identity Model (Parent Account, Parent ABHA & Child Patient Separation)

CHIP enforces three distinct identity concepts:

1. **Parent/Guardian CHIP Account (`guardians` mobile-verified account):**
   - Registered with full name, mandatory mobile number, and ephemeral mobile OTP verification (no Aadhaar required).
   - Normal login and account recovery use the registered verified mobile number + OTP.
   - Manages one or more dependent children and authorised guardian/nominee links (`guardian_child_links`).
2. **Parent/Guardian's Own ABHA (`guardians.abha_number`, `abha_linked`):**
   - Separate optional workflow: parents may authenticate an existing ABHA or enrol via adult Aadhaar OTP (`POST /abha/api/v3/enrollment/enrol/byAadhaar`) and link it to their CHIP account.
   - **Aadhaar non-retention:** Parent Aadhaar is strictly transient, RSA-encrypted in-process, cleared from server memory upon verification, and never persisted in PostgreSQL, logs, transaction history, or browser storage. OTP values are never persisted.
3. **Child Patient & Child's Own ABHA (`children`):**
   - The child is always the primary patient (`Patient` in FHIR Document Bundles) and owns their own clinical records and Care Contexts.
   - A child must be registered under an active parent or guardian CHIP account (`guardianId` required on `POST /api/m1/children` and `POST /api/m1/guardians/:guardianId/children`) without requiring a parent or child ABHA.
   - **No guardian ABHA substitution:** Guardian ABHA numbers/addresses are never copied onto child records (`GUARDIAN_CHILD_ABHA_MISMATCH` guard in M1, M2, and M3).
   - **Child ABHA Eligibility:** Official ABDM Child ABHA creation (`POST /abha/api/v3/enrollment/enrol/byAadhaar` with `authMethods: ["child"]` + `BENEFIT_NAME`) and `GET /abha/api/v3/enrollment/profile/children` are restricted to **NHA-approved Government integrators** with an assigned `BENEFIT_NAME`. When eligibility is not established (`private` or `unconfirmed`), CHIP blocks the restricted call (`403 CHIP-CHILD-ABHA-UNAVAILABLE`) and keeps the child active without an ABHA. Existing child ABHAs can only be linked after verified ABDM `X-token` authentication (`POST /api/m1/children/:childId/abha/link-verified`).

---

## 2. Backend & ABDM Security Layer (`backend/src/`)

- **Gateway Session (`services/abdm/gatewaySession.js`):** Authenticates against `POST /api/hiecm/gateway/v3/sessions` (`client_credentials`), caches short-lived Bearer tokens with expiry skew, and deduplicates concurrent requests.
- **Public Certificate & RSA Encryption (`services/abdm/certificateService.js`, `rsaCrypto.js`):** Fetches `GET /abha/api/v3/profile/public/certificate`, wraps DER keys in PEM armour, reads `encryptionAlgorithm` dynamically (`RSA/ECB/OAEPWithSHA-1AndMGF1Padding`), caches with TTL, and encrypts sensitive fields in-process using `node:crypto` (preserving dashes on ABHA numbers).
- **HTTP Transport & Error Normalization (`httpClient.js`, `errorNormalizer.js`, `transactionStore.js`):** Generates fresh `REQUEST-ID` UUIDs and UTC millisecond `TIMESTAMP` headers, normalizes ABDM error codes (tolerating trailing `: `), bounds transient retries (never looping `401`), and records sanitized transaction states in `abdm_transactions`.
- **Server-Side User Token Sessions (`enrolmentSessionStore.js`, `userSessionStore.js`):** Keeps `T-token`, `X-token`, and `refreshToken` strictly on the backend; auto-refreshes expired `X-token` via `GET /abha/api/v3/profile/account/request/token` (`R-token`).

---

## 3. PostgreSQL Schema (`001_m1_foundation.sql`)

| Table | Purpose |
|---|---|
| `guardians` | Unique verified guardian ABHA identities (`abha_number` `UNIQUE`, `preferred_abha_address`, minimal demographics, `kyc_verified`) |
| `children` | Internal CHIP child records (`chip_patient_code` `UNIQUE`, `full_name`, `date_of_birth`, `gender`, `child_abha_number` `NULL` by default) |
| `guardian_child_links` | Many-to-many association (`UNIQUE (guardian_id, child_id)`) with `relationship` |
| `consent_records` | Audit log for `abha-enrollment` `v1.4` consent acceptance (no Aadhaar or OTP persisted) |
| `abdm_transactions` | Sanitized ABDM request/transaction tracking (`abdm_request_id`, `abdm_txn_id`, `status`, `error_code`, timestamps) |
| `schema_migrations` | Tracks applied SQL migration files |

---

## 4. CHIP Backend M1 Endpoints

Documented interactively at `/api-docs` and `/api-docs.json`:

- **Health & Status:** `GET /api/health`, `GET /api/health/db`, `GET /api/m1/capabilities`, `GET /api/abdm/foundation/status`
- **Enrolment:** `GET /api/m1/enrol/consent`, `POST /api/m1/enrol/aadhaar/otp`, `POST /api/m1/enrol/aadhaar/resend-otp`, `POST /api/m1/enrol/aadhaar/verify`, `POST /api/m1/enrol/mobile/request-otp`, `POST /api/m1/enrol/mobile/verify`, `GET /api/m1/enrol/abha-address/suggestions`, `POST /api/m1/enrol/abha-address`, `POST /api/m1/enrol/child` (disabled)
- **Authentication:** `POST /api/m1/auth/aadhaar/otp`, `POST /api/m1/auth/aadhaar/verify`, `POST /api/m1/auth/mobile/otp`, `POST /api/m1/auth/mobile/verify`, `POST /api/m1/auth/mobile/select-user`, `POST /api/m1/auth/resend-otp`, `POST /api/m1/auth/refresh`
- **Parent CHIP Account:** `POST /api/m1/account/register/request-otp`, `POST /api/m1/account/register/verify`, `POST /api/m1/account/login/request-otp`, `POST /api/m1/account/login/verify`, `POST /api/m1/account/recover/request-otp`, `POST /api/m1/account/recover/verify`, `POST /api/m1/account/link-abha`
- **Profile, Child Identity & Guardian Links:** `GET /api/m1/profile/abha`, `GET /api/m1/guardians/:guardianId`, `POST /api/m1/guardians/:guardianId/children`, `POST /api/m1/children`, `GET /api/m1/children/:childId`, `POST /api/m1/children/:childId/guardians`, `POST /api/m1/children/:childId/abha/enrol`, `POST /api/m1/children/:childId/abha/link-verified`, `POST /api/m1/guardians/:guardianId/children/sync-abha`
