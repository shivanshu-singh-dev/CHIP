# CHIP — M1 Architecture & Technical Reference

This document summarizes the implemented **Milestone 1 (M1)** architecture, PostgreSQL schema, API routes, security controls, and current limitations of **CHIP** (Child Health Infrastructure Platform).

---

## 1. Identity Strategy (Guardian Fallback)

- Official ABDM documentation restricts `POST /abha/api/v3/enrollment/enrol/byAadhaar` (`authMethods: ["child"]`) to **NHA-approved Government integrators** with an assigned `BENEFIT_NAME`.
- Until WombTo18 confirms integrator classification (`private` vs. `government`) and NHA Child ABHA eligibility:
  - CHIP enrols and authenticates **Parents/Guardians** via Aadhaar OTP enrolment, Aadhaar OTP login, and Mobile OTP login.
  - Guardians are stored in `guardians` (`abha_number` unique `NN-NNNN-NNNN-NNNN`).
  - Internal child patient records are stored separately in `children` (`child_abha_number` remains `NULL`) and linked via `guardian_child_links`.
  - `POST /api/m1/enrol/child` returns `403 CHIP-CHILD-ABHA-DISABLED`.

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
- **Profile & Child Link:** `GET /api/m1/profile/abha`, `GET /api/m1/guardians/:guardianId`, `POST /api/m1/guardians/:guardianId/children`
