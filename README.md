# CHIP — Child Health Infrastructure Platform

CHIP is a child health infrastructure platform prototype being built to integrate with India's **Ayushman Bharat Digital Mission (ABDM)** HIE-CM v3 sandbox across Milestones M1–M4.

> **Status:** Milestone 1 (M1) implementation complete and locally verified (Express backend, Swagger/OpenAPI `0.5.0`, native Windows PostgreSQL schema & persistence, ABDM gateway/security layer, Aadhaar OTP enrolment, Aadhaar/Mobile OTP authentication, ABHA profile sync, guardian–child association, and React M1 UI). Live ABDM Sandbox API verification remains pending WombTo18 sandbox credentials and classification confirmation. CHIP is strictly an **ABDM sandbox prototype** and is not production-certified.

---

## Current Implemented Capabilities

- **Backend & ABDM Security Layer (`backend/`):**
  - Express HTTP server (`GET /api/health`, `GET /api/health/db`, `GET /api/m1/capabilities`, `GET /api/abdm/foundation/status`)
  - OpenAPI 3.0.3 / Swagger UI (`/api-docs` and `/api-docs.json`)
  - Environment configuration parser & secret-redacting structured logger
  - PostgreSQL `pg.Pool` connectivity checks and transactional SQL migration runner (`001_m1_foundation.sql`: `guardians`, `children`, `guardian_child_links`, `consent_records`, `abdm_transactions`)
  - ABDM Gateway & Security services (`backend/src/services/abdm/`): gateway `client_credentials` token manager, M1 public certificate TTL cache, in-process RSA-OAEP SHA-1 encryption, shared HTTP client (`REQUEST-ID`, UTC `TIMESTAMP`), error normalization, and sanitized transaction logging
  - M1 Enrolment, Authentication, Profile Sync & Child Association (`backend/src/services/m1/`, `backend/src/routes/`):
    - Parent/Guardian Aadhaar OTP enrolment, consent (`abha-enrollment` `v1.4`) audit logging, OTP resend cooldown/limits, `isNew: true/false` handling, optional communication mobile OTP verify, ABHA address suggestions/claim, and `403` Child ABHA guard
    - Aadhaar OTP login, 3-step Mobile OTP login (`T-token` + account chooser + `verify/user`), and `R-token` user token refresh
    - ABHA profile sync (`GET /abha/api/v3/profile/account`) and transactional Guardian-to-Child internal record association
- **Frontend M1 Console (`frontend/`):**
  - React + Vite UI with system/PostgreSQL/M1 guardrail status, Guardian Enrolment (consent gate, masked Aadhaar, OTP/resend, ABHA address claim), Guardian Login (Aadhaar OTP & Mobile OTP account selector), and Profile & Child Association workflows
- **Documentation & Governance:**
  - M1 technical architecture & schema overview: [`docs/M1_ARCHITECTURE.md`](./docs/M1_ARCHITECTURE.md)
  - Verified source registry: [`docs/REFERENCES.md`](./docs/REFERENCES.md)
  - Native Windows PostgreSQL setup guide: [`docs/DATABASE_SETUP.md`](./docs/DATABASE_SETUP.md)
  - Environment placeholder template: [`.env.example`](./.env.example)

**Pending implementation / deferred scope:**
- **M1 Deferred:** Find ABHA by mobile, Scan & Share, Forgot ABHA, biometric/face auth, demographic auth, profile editing/re-KYC, and Child ABHA (`authMethods: ["child"]` disabled pending NHA approval)
- **M2–M4 (Future Scope):** HIP, HIU, and HPR/HFR milestones (pending separate scoping)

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

---

## Database Setup and Migrations

- Bootstrap SQL (database & role creation): [`backend/db/bootstrap.sql`](./backend/db/bootstrap.sql)
- M1 schema migration: [`backend/src/db/migrations/001_m1_foundation.sql`](./backend/src/db/migrations/001_m1_foundation.sql)
- M2 HIP & FHIR schema migration: [`backend/src/db/migrations/002_m2_hip_records.sql`](./backend/src/db/migrations/002_m2_hip_records.sql)
- M3 HIU Consent & Data Flow migration: [`backend/src/db/migrations/003_m3_hiu_consent.sql`](./backend/src/db/migrations/003_m3_hiu_consent.sql)
- Commands:
  - `npm run migrate` — executes pending SQL migrations inside per-file transactions
  - `npm run db:check` — verifies PostgreSQL connection and M1 table presence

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

- Native Windows PostgreSQL (`postgresql-x64-17`) and `001_m1_foundation.sql` schema are configured and locally verified; all ABDM external API calls are currently locally tested via mocks only.
- ABDM Sandbox credentials (`clientId`, `clientSecret`, `X-CM-ID`), integrator classification (private vs. government for final consent wording), and NHA Child ABHA eligibility (`BENEFIT_NAME`) remain pending from WombTo18.
- Dedicated Child ABHA endpoints remain disabled until NHA approval and sandbox support are confirmed; CHIP uses a Parent/Guardian ABHA fallback linked to distinct internal child records.
- Live ABDM sandbox verification of M1 flows and M2–M4 milestones remain pending.
