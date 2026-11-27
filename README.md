# CHIP — Child Health Infrastructure Platform

CHIP is a child health infrastructure platform prototype being built to integrate with India's **Ayushman Bharat Digital Mission (ABDM)** HIE-CM v3 sandbox across Milestones M1–M4.

> **Status:** Phase 3 Parent/Guardian Aadhaar OTP ABHA enrolment implemented and tested locally (with live native Windows PostgreSQL migrations verified; ABDM API calls tested via mocks pending WombTo18 sandbox credentials). CHIP is strictly an **ABDM sandbox prototype** and is not production-certified.

---

## Current Implemented Capabilities

- **Backend Foundation & ABDM Security Layer (`backend/`):**
  - Express HTTP server (`GET /api/health`, `GET /api/health/db`, `GET /api/m1/capabilities`, `GET /api/abdm/foundation/status`)
  - OpenAPI 3.0.3 / Swagger UI (`/api-docs` and `/api-docs.json`)
  - Environment configuration parser & secret-redacting structured logger
  - PostgreSQL `pg.Pool` connectivity checks and transactional SQL migration runner (`001_m1_foundation.sql` defining `guardians`, `children`, `guardian_child_links`, `consent_records`, and `abdm_transactions`)
  - ABDM Gateway & Security services (`backend/src/services/abdm/`):
    - Gateway session manager (`POST /api/hiecm/gateway/v3/sessions` with `client_credentials` token caching & concurrency deduplication)
    - M1 public certificate retrieval & TTL caching (`GET /abha/api/v3/profile/public/certificate`)
    - In-process RSA encryption helper (`RSA/ECB/OAEPWithSHA-1AndMGF1Padding` dynamic algorithm resolution, PEM key wrapping, ABHA dash preservation)
    - Shared ABDM HTTP client (`REQUEST-ID` UUID, UTC `TIMESTAMP`, empty/non-JSON response handling, error-code normalization, sanitized transaction logging)
  - M1 Parent/Guardian Aadhaar OTP Enrolment (`backend/src/services/m1/`, `backend/src/routes/m1EnrolRoutes.js`):
    - Consent configuration endpoint (`GET /api/m1/enrol/consent`, tracking `abha-enrollment` `v1.4` and flagging `unconfirmed` private/government classification)
    - Aadhaar OTP request & resend (`POST /api/m1/enrol/aadhaar/otp`, `POST /api/m1/enrol/aadhaar/resend-otp`, strict 12-digit validation, consent gate, 60s cooldown, max 2 resends)
    - Aadhaar OTP verification & guardian upsert (`POST /api/m1/enrol/aadhaar/verify`, `isNew: true/false` handling, server-side user token retention, `guardians` + `consent_records` PostgreSQL persistence)
    - Optional communication mobile OTP verification (`POST /api/m1/enrol/mobile/request-otp`, `POST /api/m1/enrol/mobile/verify`)
    - ABHA address suggestions & preferred address assignment (`GET /api/m1/enrol/abha-address/suggestions`, `POST /api/m1/enrol/abha-address`)
    - Dedicated Child ABHA guard (`POST /api/m1/enrol/child` returning `403` disabled pending NHA approval)
- **Frontend Foundation (`frontend/`):**
  - React + Vite foundation console polling CHIP backend health, PostgreSQL status, and M1 guardrails (`guardian_fallback` identity strategy, disabled Child ABHA notice, unconfirmed consent status)
- **Documentation & Governance:**
  - Verified source registry: [`docs/REFERENCES.md`](./docs/REFERENCES.md)
  - Native Windows PostgreSQL setup guide: [`docs/DATABASE_SETUP.md`](./docs/DATABASE_SETUP.md)
  - Environment placeholder template: [`.env.example`](./.env.example)

**Pending implementation (not yet built):**
- **M1:** Aadhaar OTP & Mobile OTP login endpoints, post-login profile retrieval, guardian-to-child linkage endpoints, and React M1 enrolment/login UI flows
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

---

## Database Setup and Migrations

- Bootstrap SQL (database & role creation): [`backend/db/bootstrap.sql`](./backend/db/bootstrap.sql)
- Initial M1 schema migration: [`backend/src/db/migrations/001_m1_foundation.sql`](./backend/src/db/migrations/001_m1_foundation.sql)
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

- Native Windows PostgreSQL (`postgresql-x64-17`) and `001_m1_foundation.sql` schema are configured and locally verified; live ABDM API sandbox calls remain pending credentials.
- ABDM Sandbox credentials (`clientId`, `clientSecret`, `X-CM-ID`), integrator classification (private vs. government for final consent wording), and NHA Child ABHA eligibility (`BENEFIT_NAME`) remain pending from WombTo18.
- Dedicated Child ABHA endpoints remain disabled until NHA approval and sandbox support are confirmed; CHIP uses a Parent/Guardian ABHA fallback linked to distinct internal child records.
- M1 authentication (Aadhaar OTP & Mobile OTP login), profile/child-association routes, React M1 interactive screens, live ABDM sandbox tests, and M2–M4 milestones remain pending.
