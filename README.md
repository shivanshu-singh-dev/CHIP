# CHIP — Child Health Infrastructure Platform

CHIP is a child health clinical platform prototype built to integrate with India's **Ayushman Bharat Digital Mission (ABDM)** HIE-CM v3 sandbox across Identity, Health Information Provider (HIP), Health Information User (HIU), and Healthcare Professionals & Facilities Registries (HPR/HFR).

> **Status:** Core workflows across all four ABDM integration areas are implemented and locally verified (Express 5 backend, OpenAPI/Swagger at `/api-docs`, native Windows PostgreSQL 17 schema across migrations `001`–`008` totaling `26` tables, ABDM gateway/security transport, operator cookie auth with RBAC & anti-IDOR ownership checks, NRCeS FHIR R4 `v6.5.0` DocumentBundle + `RelatedPerson` preparation & validation, Fidelius ECDH encryption, durable outbox tracking, retention cleanup audit runs, and a clean healthcare operations React UI). Live ABDM Sandbox verification remains pending WombTo18 sandbox credentials, facility/bridge registration IDs, public HTTPS reverse-proxy endpoints, and integrator classification confirmation. CHIP is strictly an **ABDM sandbox prototype** and is not production-certified.

---

## Implemented Capabilities

- **Backend Core & Security Controls (`backend/`):**
  - Express 5 server (`GET /api/health`, `GET /api/health/db`, `GET /api/m1/capabilities`, `GET /api/abdm/foundation/status`) with `helmet()`, CORS origin restriction, `1mb` JSON body limit, masked 500 error handling, and UUID route/query validation ([`validation.js`](backend/src/utils/validation.js)).
  - Operator authentication & anti-IDOR isolation ([`operatorAuth.js`](backend/src/services/auth/operatorAuth.js), [`operatorAuthRoutes.js`](backend/src/routes/operatorAuthRoutes.js)) protecting `/api/m1/*`–`/api/m4/*` (except `/api/m3/data-push`) via `HttpOnly` signed session cookies, `scrypt` password hashing, `admin | clinician | staff | operator` roles, and `created_by_operator_id` row scoping.
  - Internal Swagger / OpenAPI 3.0.3 API specification served strictly at `/api-docs` and `/api-docs.json` (kept separate from the clinical UI navigation).
  - Secret-redacting logger ([`logger.js`](backend/src/utils/logger.js)) redacting Bearer/X/T/R/HPR tokens, private keys, nonces, Aadhaar, OTPs, and DB URLs.
  - Native Windows PostgreSQL 17 transactional migration runner and health checker (`001`–`007`).
  - Shared ABDM Gateway transport ([`backend/src/services/abdm/`](backend/src/services/abdm/)): `client_credentials` token manager, RSA-OAEP SHA-1 certificate encryption, `REQUEST-ID` / UTC `TIMESTAMP` client, durable outbox (`outboundOutbox.js`), and shared gateway callback auth/idempotency middleware (`callbackAuth.js`).
- **Identity & Guardian–Child Charts (`backend/src/services/m1/`):**
  - Parent/Guardian CHIP Account registration & login via mandatory mobile number + ephemeral OTP (no Aadhaar required), account recovery, and separate Parent ABHA linking (Aadhaar OTP enrolment with `abha-enrollment` `v1.4` consent audit or existing ABHA login; Aadhaar is strictly transient and never persisted). Independent Child patient registration (`POST /api/m1/children`), multiple children per parent & multiple authorised guardians per child (`guardian_child_links`), `403 CHIP-CHILD-ABHA-UNAVAILABLE` eligibility guard (until NHA `government` + `BENEFIT_NAME` approval), and strict `GUARDIAN_CHILD_ABHA_MISMATCH` enforcement.
- **HIP Clinical Records & Sharing (`backend/src/services/m2/`, `backend/src/services/fhir/`):**
  - NRCeS `v6.5.0` FHIR R4 `DocumentBundle` builders and 5-level validator (`ImmunizationRecord`, `WellnessRecord`, `OPConsultRecord`), HIP link tokens, HIP/user-initiated care-context linking (`scrypt`-hashed CSPRNG OTP with atomic single-use check), ABDM `/api/v3/*` callbacks (`Bearer` + `X-HIP-ID` + `response.requestId` / `REQUEST-ID` + `'ack_failed'` handling), consent scope checks, SSRF-guarded `dataPushUrl` delivery, and per-page `Curve25519` ECDH + HKDF-SHA256 + AES-256-GCM transfer with `retryHealthInfoNotification`.
- **HIU Consent & Health Data Exchange (`backend/src/services/m3/`):**
  - HIU consent initiation (`consent_expiry` vs `data_erase_at`), callback verification (`/api/v3/hiu/*`), consent artefact storage & `GRANTED`/`REVOKED`/`EXPIRED`/date-range checks, AES-256-GCM encrypted ephemeral X25519 private keys at rest (`keyVault.js` + `migratePlaintextEphemeralKeys`), separate `/api/m3/data-push` 8-stage validation & persistence, outbox receipt notification & retry, and idempotent `dataEraseAt` retention cleanup (`retentionCleanup.js` + `retention_cleanup_runs`).
- **HPR & HFR Registries (`backend/src/services/m4/`):**
  - Practitioner Aadhaar redirect link & password authentication (`hpr_token` kept server-side), `RSA/ECB/PKCS1Padding` mobile encryption, HPR registration/lookup & masters fetch, 4-step facility onboarding, deduplication check, local clinic roster assignment, and admin-guarded facility-to-bridge linkage.
- **Clinical Healthcare React Application (`frontend/`):**
  - React `19.x` + Vite healthcare workspace (`Overview`, `Patients & Identity`, `Health Records`, `Consent & Access`, `Healthcare Professionals`, `Healthcare Facilities`, `Settings`) enforcing strict privacy and clinical UX rules: zero database/ABHA/HPID/HFR/transaction/login IDs, zero passwords/tokens, zero FHIR JSON/developer views, and zero milestone progress indicators in the UI.
  - Clean healthcare UI screenshots (synthetic data only): [`docs/evidence/ui-redesign/`](./docs/evidence/ui-redesign/).

---

## Technology Stack

- **Frontend:** React (`19.x`) with Vite (`8.x`)
- **Backend:** Node.js (`v22.16.0`) with Express (`5.x`)
- **Database:** PostgreSQL 17 (native Windows installation; Docker/containers are not used)
- **API Documentation:** Swagger / OpenAPI (`swagger-ui-express`) at `/api-docs`
- **External Integration Standard:** ABDM HIE-CM v3 Sandbox & NHPR `/v4/int` APIs
- **Health Data Standard:** NRCeS ABDM FHIR R4 Implementation Guide (`v6.5.0`, FHIR `4.0.1`)

---

## Setup & Local Execution

1. **Install dependencies:**
   ```powershell
   npm install
   ```

2. **Install & configure native Windows PostgreSQL 17:**
   Follow [`docs/DATABASE_SETUP.md`](./docs/DATABASE_SETUP.md) to install PostgreSQL 17, run [`backend/db/bootstrap.sql`](./backend/db/bootstrap.sql), and create `.env` from [`.env.example`](./.env.example).

3. **Run database migrations and verify schema (`001`–`007`, 25 tables):**
   ```powershell
   npm run migrate
   npm run db:check
   ```

4. **Start backend and frontend (separate terminals):**
   ```powershell
   npm run dev:backend
   npm run dev:frontend
   ```
   - Backend API: `http://localhost:4000`
   - Internal Swagger / OpenAPI UI: `http://localhost:4000/api-docs`
   - Healthcare Web UI: `http://localhost:5173`

5. **Run data retention housekeeping manually or via scheduler:**
   ```powershell
   npm run retention:cleanup
   ```
   Idempotently erases expired `hiu_received_records` FHIR payloads and expired `ephemeral_private_key_pem` values past `data_erase_at` (excluding active transfers and failed receipt-notify retries) and logs each run in `retention_cleanup_runs`.

---

## Environment Variables (Placeholders Only)

Copy `.env.example` to `.env` locally and never commit `.env` or secrets.

| Variable | Purpose | Default / Placeholder |
| :--- | :--- | :--- |
| `NODE_ENV` | Node runtime environment | `development` |
| `PORT` | Backend HTTP port | `4000` |
| `FRONTEND_ORIGIN` | Allowed CORS origin for React app | `http://localhost:5173` |
| `DATABASE_URL` | PostgreSQL connection string (`chip_app`) | `postgres://chip_app:CHANGE_ME_LOCAL_DB_PASSWORD@localhost:5432/chip` |
| `PG_SSL` | Enable PostgreSQL SSL | `false` |
| `ABDM_ENV` | Target ABDM environment | `sandbox` |
| `ABDM_GATEWAY_BASE_URL` | ABDM Gateway sandbox base URL | `https://dev.abdm.gov.in` |
| `ABDM_ABHA_BASE_URL` | ABDM ABHA v3 sandbox base URL | `https://abhasbx.abdm.gov.in` |
| `ABDM_CM_ID` | Consent manager suffix header (`X-CM-ID`) | `sbx` |
| `ABDM_CLIENT_ID` | Sandbox Client ID (pending WombTo18) | `YOUR_SANDBOX_CLIENT_ID` |
| `ABDM_CLIENT_SECRET` | Sandbox Client Secret (pending WombTo18) | `YOUR_SANDBOX_CLIENT_SECRET` |
| `ABDM_CERT_CACHE_TTL_MS` | Public key cache TTL (ms) | `3600000` |
| `ABDM_INTEGRATOR_TYPE` | Integrator class (`unconfirmed` \| `private` \| `government`) | `unconfirmed` |
| `ABDM_CHILD_ABHA_ENABLED` | Guard flag for NHA-restricted Child ABHA flows | `false` |
| `ABDM_BENEFIT_NAME` | Approved NHA benefit name (if applicable) | empty |
| `ABDM_HIP_ID` | HIP Facility ID (pending WombTo18 HFR onboarding) | `YOUR_SANDBOX_HIP_ID` |
| `ABDM_HIP_NAME` | HIP clinic display name | `CHIP Child Health Sandbox Clinic` |
| `ABDM_HFR_ID` | HFR Facility ID | `YOUR_SANDBOX_HFR_ID` |
| `ABDM_BRIDGE_CALLBACK_URL` | Public HTTPS gateway callback base URL | empty |
| `ABDM_ALLOW_UNVERIFIED_GUARDIAN_LINKING` | Guard preventing silent use of guardian ABHA as child ABHA | `false` |
| `ABDM_HIU_ID` | HIU Identifier (pending WombTo18 NHPR onboarding) | `YOUR_SANDBOX_HIU_ID` |
| `ABDM_HIU_NAME` | HIU display name | `CHIP Child Health HIU` |
| `ABDM_INTEGRATION_MODE` | `local` (allows loopback receipt URL) \| `external` (requires public HTTPS) | `local` |
| `ABDM_HIU_DATA_PUSH_URL` | Separate HIU `dataPushUrl` endpoint (`/api/m3/data-push`) | `http://localhost:4000/api/m3/data-push` |
| `ABDM_REQUIRE_PUBLIC_HTTPS` | Enforces public HTTPS for `dataPushUrl` when `true` | `false` |
| `ABDM_DATA_PUSH_TIMEOUT_MS` | HTTP timeout for outbound encrypted FHIR pushes | `15000` |
| `CHIP_KEY_ENCRYPTION_KEY` | 32-byte hex/base64 master key encrypting M3 keys at rest | empty (local dev key outside production) |
| `CHIP_OPERATOR_AUTH_ENABLED` | Protects `/api/m1/*`–`/api/m4/*` (except `/api/m3/data-push`) | `true` (`false` default in `test`) |
| `CHIP_OPERATOR_SESSION_SECRET` | HMAC secret signing operator cookies (required in `production`) | empty |
| `ABDM_CALLBACK_JWT_PUBLIC_KEY` | Optional NHA onboarding PEM public key for callback JWT verification | empty |
| `ABDM_CALLBACK_JWKS_URL` | Optional NHA JWKS endpoint for callback JWT verification | empty |
| `ABDM_CALLBACK_JWT_ISSUER` | Optional expected callback JWT `iss` claim | empty |
| `ABDM_CALLBACK_JWT_AUDIENCE` | Optional expected callback JWT `aud` claim | empty |
| `ABDM_NHPR_BASE_URL` | NHPR (HPR & HFR) sandbox base URL | `https://apihspsbx.abdm.gov.in/v4/int` |
| `ABDM_BRIDGE_ID` | ABDM Bridge ID for Facility-to-Bridge linkage | `YOUR_SANDBOX_BRIDGE_ID` |

---

## Testing & Verification Commands

```powershell
npm test               # Runs backend tests (node --test tests/*.test.js) and frontend tests (vitest run)
npm run check          # Runs Node syntax checks across backend files and Vite production build
npm run build          # Builds frontend production bundle
npm run db:check       # Verifies PostgreSQL connectivity and all 25 tables
npm run retention:cleanup  # Executes idempotent data-retention housekeeping
```

---

## Hosting & Reverse-Proxy Prerequisites (External Integration)

To connect CHIP to the external ABDM Sandbox or deployed peers:
1. Terminate TLS (`https://`) at a reverse proxy (Nginx / Caddy / Cloud ALB) and forward `/api/v3/*` (ABDM Gateway callbacks) and `/api/m3/data-push` (HIP-to-HIU encrypted pushes) to the CHIP Express backend over internal HTTP (`X-Forwarded-Proto: https`).
2. Keep `ABDM_BRIDGE_CALLBACK_URL` and `ABDM_HIU_DATA_PUSH_URL` strictly separate, with `ABDM_HIU_DATA_PUSH_URL` targeting `https://<public-host>/api/m3/data-push` and `ABDM_INTEGRATION_MODE=external` (or `ABDM_REQUIRE_PUBLIC_HTTPS=true`). Never embed credentials (`user:pass@`) in either URL.
3. Configure strong production `CHIP_KEY_ENCRYPTION_KEY`, `CHIP_OPERATOR_SESSION_SECRET`, and WombTo18-issued sandbox credentials/IDs in `.env`.

---

## Technical Documentation Index

- Architecture & sequence diagrams: [`docs/CHIP_ARCHITECTURE.md`](./docs/CHIP_ARCHITECTURE.md)
- PostgreSQL schema & ER diagram (`25` tables): [`docs/DATABASE_SCHEMA.md`](./docs/DATABASE_SCHEMA.md)
- ABDM routes, callbacks, encryption & retention: [`docs/ABDM_WORKFLOWS.md`](./docs/ABDM_WORKFLOWS.md)
- Known issues & sandbox dependencies: [`docs/KNOWN_ISSUES.md`](./docs/KNOWN_ISSUES.md)
- AI-assisted development & verification record: [`docs/AI_DEVELOPMENT.md`](./docs/AI_DEVELOPMENT.md)
- Technical assessment Q&A (15 questions): [`docs/TECHNICAL_QUESTIONS.md`](./docs/TECHNICAL_QUESTIONS.md)
- M1 architectural notes: [`docs/M1_ARCHITECTURE.md`](./docs/M1_ARCHITECTURE.md)
- Authoritative references & discrepancies: [`docs/REFERENCES.md`](./docs/REFERENCES.md)
- Native Windows PostgreSQL setup guide: [`docs/DATABASE_SETUP.md`](./docs/DATABASE_SETUP.md)

---

## Current Limitations

- CHIP is **not deployed publicly** and has **not executed live calls against the NHA ABDM Sandbox**; all external ABDM/NHPR requests are locally verified using synthetic data and mocked HTTP handlers alongside live local PostgreSQL persistence tests.
- Offline FHIR validation (`bundleValidator.js`) verifies JSON parsing, generic FHIR R4 structure/types/references, NRCeS `v6.5.0` profile URLs & Composition constraints, and core SNOMED CT/LOINC/CVX/UCUM bindings (`fullIgConformance: false`), without bundling an external Java HL7 FHIR IG Validator server.
- Optional M1 flows (Find ABHA by mobile, Scan & Share, Forgot ABHA, Child ABHA creation) and SMS OTP delivery integration remain deferred pending WombTo18/NHA eligibility confirmation.
