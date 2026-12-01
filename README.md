# CHIP — Child Health Infrastructure Platform

CHIP is a child health infrastructure platform prototype being built to integrate with India's **Ayushman Bharat Digital Mission (ABDM)** HIE-CM v3 sandbox across Milestones M1–M4.

> **Status:** Milestones **M1–M4** are implemented and locally verified (Express backend, Swagger/OpenAPI `0.5.0`, native Windows PostgreSQL schema across migrations `001`–`006` including outbox reliability and anti-IDOR ownership scoping, ABDM gateway/security layer, operator session authentication & RBAC, M1 ABHA enrolment/login/guardian–child link, M2 HIP clinical FHIR R4 records/linking/Fidelius transfer, M3 HIU consent/artefact/decryption/validation, M4 HPR/HFR/Bridge registry workflows, and redesigned clinical React UI). Live ABDM Sandbox API verification remains pending WombTo18 sandbox credentials, HFR/HIP/HIU/Bridge IDs, public HTTPS callback URL, and integrator classification confirmation. CHIP is strictly an **ABDM sandbox prototype** and is not production-certified.

---

## Current Implemented Capabilities

- **Backend Core & Security Controls (`backend/`):**
  - Express HTTP server (`GET /api/health`, `GET /api/health/db`, `GET /api/m1/capabilities`, `GET /api/abdm/foundation/status`) with `helmet()`, CORS origin restriction, `1mb` JSON limit, masked 500 error responses, and UUID route/query validation (`backend/src/utils/validation.js`)
  - OpenAPI 3.0.3 / Swagger UI (`/api-docs` and `/api-docs.json`)
  - Environment configuration parser & secret-redacting structured logger (`backend/src/utils/logger.js`: redacts Bearer/X/T/R/HPR tokens, private keys, nonces, Aadhaar, OTPs, and DB connection strings)
  - PostgreSQL `pg.Pool` connectivity checks and transactional SQL migration runner (`001_m1_foundation.sql` – `004_m4_hpr_hfr.sql`)
  - ABDM Gateway & Security services (`backend/src/services/abdm/`): gateway `client_credentials` token manager, M1 public certificate TTL cache, in-process RSA-OAEP SHA-1 encryption, shared HTTP client (`REQUEST-ID`, UTC `TIMESTAMP`), error normalization, and sanitized transaction logging
- **M1 — Identity (`backend/src/services/m1/`, `backend/src/routes/m1*.js`):**
  - Parent/Guardian Aadhaar OTP enrolment, consent (`abha-enrollment` `v1.4`) audit logging, OTP resend cooldown/limits, optional mobile OTP verify, ABHA address suggestions/claim, `403` Child ABHA guard, Aadhaar/Mobile OTP login, and ABHA profile sync + Guardian–Child linkage
- **M2 — Health Information Provider / HIP (`backend/src/services/m2/`, `backend/src/services/fhir/`):**
  - NRCeS v6.5.0 FHIR R4 `DocumentBundle` builders & validator (`ImmunizationRecord`, `WellnessRecord`, `OPConsultRecord`), HIP link tokens, HIP/user-initiated linking, ABDM `/api/v3/*` callback verification (`Bearer` + `X-HIP-ID` + idempotency), consent scope/expiry validation, SSRF-guarded `dataPushUrl` verification, and per-page Curve25519+HKDF-SHA256+AES-256-GCM encrypted transfer
- **M3 — Health Information User / HIU (`backend/src/services/m3/`):**
  - HIU consent initiation, callback verification (`/api/v3/hiu/*` with `Bearer` + `X-HIU-ID` + idempotency), artefact fetch & `REVOKED`/`EXPIRED`/date-range enforcement, ephemeral X25519 key generation (private keys stored server-side only), separate `/api/m3/data-push` receiver with decryption, MD5 checksum verification, and NRCeS FHIR R4 validation
- **M4 — HPR & HFR Registry (`backend/src/services/m4/`):**
  - HP-ID Aadhaar redirect (5-min TTL) & password login (`hpr_token` kept server-side), `RSA/ECB/PKCS1Padding` mobile encryption, HPR registration/lookup (`Doctor`, `Nurse`, `Pharmacist`), 4-step HFR facility onboarding, professional–facility links, and Facility-to-Bridge linkage (`/v1/bridges/MutipleHRPAddUpdateServices`)
- **Frontend Platform (`frontend/`):**
  - Unified React (`19.x`) + Vite operational healthcare console (`Overview`, `Patients & Identity`, `Health Records`, `Consent & Access`, `Healthcare Professionals`, `Healthcare Facilities`, `Settings`) with dedicated first-time admin setup / sign-in (`AuthGate`), responsive sidebar + mobile navigation drawer, modal clinical record & consent viewers (with optional secondary Technical FHIR View), and restricted `Settings -> Integration Diagnostics` + `Exchange & Retention` administration controls
  - Redesigned UI browser evidence (synthetic data screenshots): [`docs/evidence/ui-redesign/`](./docs/evidence/ui-redesign/) (`01-overview-desktop.png`, `02-overview-mobile.png`, `03-settings-diagnostics-desktop.png`)
- **Documentation & Governance:**
  - Full M1–M4 system & sequence diagrams: [`docs/CHIP_ARCHITECTURE.md`](./docs/CHIP_ARCHITECTURE.md)
  - Database schema & ER diagram (23 tables): [`docs/DATABASE_SCHEMA.md`](./docs/DATABASE_SCHEMA.md)
  - ABDM endpoints, callbacks & workflows: [`docs/ABDM_WORKFLOWS.md`](./docs/ABDM_WORKFLOWS.md)
  - Known issues & external blockers: [`docs/KNOWN_ISSUES.md`](./docs/KNOWN_ISSUES.md)
  - AI development & validation record: [`docs/AI_DEVELOPMENT.md`](./docs/AI_DEVELOPMENT.md)
  - Technical Q&A (15 assessment questions): [`docs/TECHNICAL_QUESTIONS.md`](./docs/TECHNICAL_QUESTIONS.md)
  - M1 architecture notes: [`docs/M1_ARCHITECTURE.md`](./docs/M1_ARCHITECTURE.md)
  - Verified source registry: [`docs/REFERENCES.md`](./docs/REFERENCES.md)
  - Native Windows PostgreSQL setup guide: [`docs/DATABASE_SETUP.md`](./docs/DATABASE_SETUP.md)
  - Environment placeholder template: [`.env.example`](./.env.example)

**Pending implementation / deferred scope:**
- **M1 Deferred:** Find ABHA by mobile, Scan & Share, Forgot ABHA, biometric/face auth, demographic auth, profile editing/re-KYC, and Child ABHA (`authMethods: ["child"]` disabled pending NHA approval)
- **Production Hardening Remaining:** Operator routes (`/api/m1/*`–`/api/m4/*`) enforce `HttpOnly` signed session cookie authentication + admin RBAC when `CHIP_OPERATOR_AUTH_ENABLED=true`, while ABDM callback routes `/api/v3/*` enforce Bearer presence + facility header (`X-HIP-ID` / `X-HIU-ID`) checks and idempotency; full cryptographic ABDM gateway JWT signature verification awaits live sandbox public JWKS/gateway validation.

---

## Technology Stack

- **Frontend:** React (`19.x`) with Vite
- **Backend:** Node.js (`v22.16.0`) with Express (`5.x`)
- **Database:** PostgreSQL (native Windows installation; container/Docker setups are not used)
- **API Documentation:** Swagger / OpenAPI (`swagger-ui-express`)
- **External Integration:** ABDM HIE-CM v3 Sandbox APIs (pending implementation)
- **Health Data Standard:** NRCeS ABDM FHIR R4 Implementation Guide (`v6.5.0`, FHIR `v4.0.1`)

---

## Setup and Execution Instructions

1. **Install dependencies:**
   ```powershell
   npm install
   ```

2. **Install and configure native Windows PostgreSQL:**
   Follow [`docs/DATABASE_SETUP.md`](./docs/DATABASE_SETUP.md) to install PostgreSQL 17 on Windows, run `backend/db/bootstrap.sql`, and create `.env` from `.env.example`.

3. **Run database migrations and verify connectivity:**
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
- Swagger / OpenAPI UI: `http://localhost:4000/api-docs`
- Frontend console: `http://localhost:5173`

---

## Required Environment Variables

Copy `.env.example` to `.env` and populate values locally. Never commit `.env` or real secrets.

| Variable | Purpose | Default / Placeholder |
|---|---|---|
| `NODE_ENV` | Node runtime environment | `development` |
| `PORT` | Backend HTTP port | `4000` |
| `FRONTEND_ORIGIN` | Allowed CORS origin for React app | `http://localhost:5173` |
| `DATABASE_URL` | PostgreSQL connection string (`chip_app` user) | `postgres://chip_app:CHANGE_ME_LOCAL_DB_PASSWORD@localhost:5432/chip` |
| `PG_SSL` | Enable PostgreSQL SSL | `false` |
| `ABDM_ENV` | Target ABDM environment | `sandbox` |
| `ABDM_GATEWAY_BASE_URL` | ABDM Gateway sandbox base URL | `https://dev.abdm.gov.in` |
| `ABDM_ABHA_BASE_URL` | ABDM M1 ABHA sandbox base URL | `https://abhasbx.abdm.gov.in` |
| `ABDM_CM_ID` | Consent manager suffix header (`X-CM-ID`) | `sbx` |
| `ABDM_CLIENT_ID` | Sandbox client ID (pending WombTo18) | `YOUR_SANDBOX_CLIENT_ID` |
| `ABDM_CLIENT_SECRET` | Sandbox client secret (pending WombTo18) | `YOUR_SANDBOX_CLIENT_SECRET` |
| `ABDM_CERT_CACHE_TTL_MS` | Public key cache TTL (ms) | `3600000` |
| `ABDM_INTEGRATOR_TYPE` | Integrator class (`unconfirmed`, `private`, `government`) | `unconfirmed` |
| `ABDM_CHILD_ABHA_ENABLED` | Guard flag for NHA-restricted Child ABHA flows | `false` |
| `ABDM_BENEFIT_NAME` | Approved NHA benefit name (if applicable) | empty |
| `ABDM_HIP_ID` | M2 HIP Facility ID (pending WombTo18 HFR onboarding) | `YOUR_SANDBOX_HIP_ID` |
| `ABDM_HIP_NAME` | M2 HIP facility display name | `CHIP Child Health Sandbox Clinic` |
| `ABDM_HFR_ID` | M2 HFR Facility ID | `YOUR_SANDBOX_HFR_ID` |
| `ABDM_BRIDGE_CALLBACK_URL` | Public HTTPS callback URL registered with ABDM bridge | empty |
| `ABDM_ALLOW_UNVERIFIED_GUARDIAN_LINKING` | Guard preventing silent use of guardian ABHA as child ABHA | `false` |
| `ABDM_HIU_ID` | M3 HIU Identifier (pending WombTo18 NHPR onboarding) | `YOUR_SANDBOX_HIU_ID` |
| `ABDM_HIU_NAME` | M3 HIU display name | `CHIP Child Health HIU` |
| `ABDM_HIU_DATA_PUSH_URL` | HIU `dataPushUrl` endpoint for encrypted FHIR receipt | `http://localhost:4000/api/m3/data-push` |
| `ABDM_REQUIRE_PUBLIC_HTTPS` | Rejects localhost/private/non-HTTPS `dataPushUrl` when `true` | `false` |
| `CHIP_KEY_ENCRYPTION_KEY` | 32-byte hex/base64 master key for encrypting M3 private keys at rest | empty (local ephemeral fallback in dev/test) |
| `CHIP_OPERATOR_AUTH_ENABLED` | Enables operator session auth on `/api/m1/*`–`/api/m4/*` | `true` (`false` default in `test`) |
| `CHIP_OPERATOR_SESSION_SECRET` | HMAC secret for signing operator `HttpOnly` session cookies | empty (ephemeral in dev/test) |
| `ABDM_NHPR_BASE_URL` | M4 NHPR (HPR & HFR) sandbox base URL | `https://apihspsbx.abdm.gov.in/v4/int` |
| `ABDM_BRIDGE_ID` | M4 ABDM Bridge ID for Facility-to-Bridge linkage | `YOUR_SANDBOX_BRIDGE_ID` |

---

## Database Setup and Migrations

- Bootstrap SQL (database & role creation): [`backend/db/bootstrap.sql`](./backend/db/bootstrap.sql)
- M1 schema migration: [`backend/src/db/migrations/001_m1_foundation.sql`](./backend/src/db/migrations/001_m1_foundation.sql)
- M2 HIP & FHIR schema migration: [`backend/src/db/migrations/002_m2_hip_records.sql`](./backend/src/db/migrations/002_m2_hip_records.sql)
- M3 HIU Consent & Data Flow migration: [`backend/src/db/migrations/003_m3_hiu_consent.sql`](./backend/src/db/migrations/003_m3_hiu_consent.sql)
- M4 HPR & HFR Registry migration: [`backend/src/db/migrations/004_m4_hpr_hfr.sql`](./backend/src/db/migrations/004_m4_hpr_hfr.sql)
- Security, outbox & retention migration: [`backend/src/db/migrations/005_security_and_reliability.sql`](./backend/src/db/migrations/005_security_and_reliability.sql)
- Commands:
  - `npm run migrate` — executes pending SQL migrations inside per-file transactions
  - `npm run db:check` — verifies PostgreSQL connection and all 23 M1–M4 + security/migration tables

---

## Testing Commands

```powershell
npm test        # Runs backend unit/API tests (node --test) and frontend tests (vitest run)
npm run check   # Runs Node syntax checks and Vite production build
npm run build   # Builds frontend production bundle
```

---

## Relevant Documentation Links

- Source-of-truth index & version notes: [`docs/REFERENCES.md`](./docs/REFERENCES.md)
- PostgreSQL Windows setup & recovery: [`docs/DATABASE_SETUP.md`](./docs/DATABASE_SETUP.md)
- ABDM HIE-CM v3 Portal: https://docs.abdm.gov.in/docs/hiecm/v3/
- ABDM Build with AI Guide: https://docs.abdm.gov.in/docs/hiecm/v3/getting-started/build-with-ai
- ABDM HIE-CM v3 API Reference: https://docs.abdm.gov.in/docs/hiecm/v3/api
- NHA Developer Sandbox: https://sandbox.nha.gov.in/ (from https://sandbox.abdm.gov.in/)
- NRCeS ABDM FHIR R4 IG (v6.5.0): https://nrces.in/ndhm/fhir/r4/6.5.0/
- HL7 FHIR R4 (v4.0.1): https://hl7.org/fhir/R4/

---

## Current Limitations and Pending Integrations

- Native Windows PostgreSQL (`postgresql-x64-17`) and `001`–`005` migrations (23 tables) are configured and locally verified; all ABDM external API calls are currently locally tested via mocks only.
- ABDM Sandbox credentials (`clientId`, `clientSecret`, `X-CM-ID`), integrator classification (private vs. government for final consent wording), and NHA Child ABHA eligibility (`BENEFIT_NAME`) remain pending from WombTo18.
- Dedicated Child ABHA endpoints remain disabled until NHA approval and sandbox support are confirmed; CHIP uses a Parent/Guardian ABHA fallback linked to distinct internal child records.
- Live ABDM sandbox verification of M1–M4 flows remains pending WombTo18 sandbox credentials, HFR/HIP/HIU/Bridge registration IDs, and public HTTPS callback URLs.
- Callback routes `/api/v3/*` currently verify Bearer header presence and facility ID matching (`X-HIP-ID` / `X-HIU-ID`); cryptographic gateway JWKS verification and live sandbox end-to-end callback signatures remain pending live sandbox onboarding.
