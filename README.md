# CHIP — Child Health Infrastructure Platform

CHIP (Child Health Infrastructure Platform) is a child healthcare operations prototype built to integrate with India's **Ayushman Bharat Digital Mission (ABDM)** HIE-CM v3 and NHPR sandbox ecosystems across Identity (M1), Health Information Provider (M2), Health Information User (M3), and Healthcare Professionals & Facilities Registries (M4).

> **Prototype Status:** CHIP is an **ABDM sandbox prototype**, not a production-certified integration. All ABDM and NHPR external HTTP operations are verified locally using mocked HTTP handlers and a local PostgreSQL 17 database. No live ABDM sandbox transactions have been executed yet.

---

## A. Project Overview

CHIP addresses pediatric clinical charting and digital health record exchange where a **parent or guardian** manages the family account while the **child remains the primary patient**:

- **Intended users:** Paediatric clinic staff, clinicians, administrators, and parents/guardians managing dependent children's records.
- **Core healthcare workflows:** Parent account onboarding and optional ABHA linkage, independent child patient charting, clinical record creation and FHIR Document Bundle preparation (M2 HIP), consent-driven external health record requests and receipt (M3 HIU), and healthcare professional/facility onboarding (M4 HPR/HFR).
- **Identity separation rule:** One parent-managed CHIP account can manage multiple dependent children, and a child can have multiple authorised guardians. The parent's ABHA belongs strictly to the parent, and the child's ABHA (only when legitimately created or verified) belongs strictly to the child.

---

## B. Application Capabilities

- **Parent/Guardian CHIP Account & ABHA (M1):**
  - Parent registration and sign-in via mandatory mobile number and ephemeral mobile OTP (no Aadhaar required for routine login), plus mobile-OTP account recovery.
  - Separate optional Parent ABHA linkage via existing ABHA login (Mobile/Aadhaar OTP) or adult Aadhaar OTP enrolment (`abha-enrollment` `v1.4` consent).
  - **Aadhaar non-retention:** Parent Aadhaar is RSA-encrypted in memory for the ABDM request, cleared immediately after verification, and never stored in PostgreSQL, logs, transaction history, or browser storage.
- **Child Patient Profiles & Child ABHA Eligibility (M1):**
  - Independent child patient registration (`POST /api/m1/children`) with or without a parent ABHA.
  - Strict `GUARDIAN_CHILD_ABHA_MISMATCH` enforcement preventing guardian ABHAs from populating child fields.
  - Child ABHA creation (`authMethods: ["child"]`) and parent-child ABHA listing (`GET /abha/api/v3/enrollment/profile/children`) are gated behind `403 CHIP-CHILD-ABHA-UNAVAILABLE` unless NHA `government` integrator + `BENEFIT_NAME` eligibility is confirmed.
- **Clinical Records & HIP Sharing (M2):**
  - Child clinical charting for `ImmunizationRecord`, `WellnessRecord`, and `OPConsultRecord` wrapped in NRCeS `v6.5.0` FHIR R4 `DocumentBundle` payloads (identifying the child as `Patient` and guardian as `RelatedPerson` when present).
  - HIP link-token generation, HIP-initiated linking, context-update notification, ABDM SMS deep-link notification (`sms/notify2`), user-initiated discovery/linking (with `scrypt`-hashed single-use OTP), consent notification handling, and `Curve25519` ECDH + HKDF-SHA256 + AES-256-GCM encrypted health-info delivery with outbox retry.
- **Consent & HIU Data Receipt (M3):**
  - Consent request initiation (`consent_expiry` vs `data_erase_at`), HIU callbacks (`/api/v3/hiu/*`), consent artefact validation (`GRANTED`, `REVOKED`, `EXPIRED`, date range), AES-256-GCM encrypted ephemeral X25519 keys at rest, separate `/api/m3/data-push` 8-stage decryption/FHIR-validation/persistence, and idempotent retention cleanup (`npm run retention:cleanup`).
- **HPR & HFR Registries (M4):**
  - Practitioner Aadhaar redirect link & password authentication, NHPR master-data lookup (`categories`, `states`, `medicalCouncils`, `nurseCouncils`, `systemsOfMedicine`), facility deduplication, 4-step facility onboarding, local CHIP professional-to-facility assignment, and admin-guarded facility-to-bridge linkage.

---

## C. Technology Stack

| Layer | Technologies & Versions (from project manifests) |
|---|---|
| **Frontend** | React `^19.3.1`, Vite `^8.4.0` |
| **Backend** | Node.js (`v22.x` ESM), Express `^5.3.0`, `helmet` `^8.3.0`, `cors` `^2.8.6`, `dotenv` `^18.0.10` |
| **Database** | PostgreSQL 17 (native installation), `pg` `^8.23.1` |
| **API Documentation** | `swagger-ui-express` `^5.0.1` (OpenAPI 3.0.3 at `/api-docs` and `/api-docs.json`) |
| **Auth & Security** | `HttpOnly` HMAC-signed operator cookies, `scrypt` password/OTP hashing, `Curve25519` ECDH + HKDF-SHA256 + AES-256-GCM (Fidelius), RSA-OAEP SHA-1 / PKCS#1 |
| **Health Data Standard** | NRCeS ABDM FHIR Implementation Guide `R4` (`v6.5.0`, FHIR `4.0.1`) |
| **Testing** | Node.js built-in test runner (`node --test`), Vitest `^5.1.2`, `@testing-library/react` `^16.3.3`, `jsdom` `^31.0.1` |

---

## D. Architecture Overview

```mermaid
flowchart LR
  UI["React 19 Clinical UI (Vite :5173)"] -->|"HttpOnly Cookie + JSON /api/*"| API["Express 5 Backend (:4000)"]
  API -->|"pg Pool (26 Tables)"| DB[("PostgreSQL 17")]
  API -->|"Gateway Session + M1–M4 APIs"| ABDM["ABDM HIE-CM v3 & NHPR Sandbox"]
  ABDM -->|"Bearer + Facility ID + Request-ID"| CB["/api/v3/* Callback Routes & Outbox"]
  ABDM -->|"Encrypted Health Info Push"| PUSH["/api/m3/data-push"]
```

Detailed architecture and workflow documents are in [`docs/`](./docs/).

---

## E. Project Structure

```text
CHIP/
├── backend/
│   ├── src/
│   │   ├── config/          # Environment parsing & ABHA v1.4 consent templates
│   │   ├── db/              # Pool, migrations (001–008), db:check, retentionCleanup, seedDemo
│   │   ├── docs/            # OpenAPI 3.0.3 specification (openapi.js)
│   │   ├── routes/          # Operator auth, M1, M2, M3, M4, and /api/v3/* callback routers
│   │   ├── services/        # abdm/, auth/, fhir/, m1/, m2/, m3/, m4/
│   │   └── utils/           # Secret-redacting logger, keyVault, validation
│   └── tests/               # Node.js test suite (M1–M4, FHIR, security, DB integration)
├── frontend/
│   └── src/
│       ├── api/             # Fetch wrapper (client.js)
│       ├── components/      # Clinical views (Overview, Patients, Records, Consent, HPR, HFR, Settings)
│       └── App.test.jsx     # Vitest + Testing Library UI & privacy tests
├── docs/                    # Architecture, schema, workflows, requirements, Q&A, and UI evidence
├── .env.example             # Safe placeholder environment configuration
└── package.json             # Root npm workspace scripts
```

---

## F. Prerequisites

- **Node.js:** `v22.x` (tested on `v22.16.0`; uses native `fetch`, `node --test`, `node --watch`, and `node:crypto` X25519/AES-GCM).
- **npm:** `10.x` or later (workspaces support).
- **PostgreSQL:** PostgreSQL 17 (native Windows/Linux service; Docker is not required).
- **Configuration:** A local `.env` copied from `.env.example` with a local PostgreSQL `DATABASE_URL`.

---

## G. Installation & Local Setup

1. **Clone the repository and install dependencies:**
   ```bash
   git clone https://github.com/shivanshu-singh-dev/CHIP
   cd CHIP
   npm install
   ```
2. **Configure environment variables:**
   ```bash
   cp .env.example .env
   ```
   Update `DATABASE_URL` in `.env` with your local PostgreSQL credentials. Keep all ABDM secrets out of version control.
3. **Create the PostgreSQL database (see [`docs/DATABASE_SETUP.md`](./docs/DATABASE_SETUP.md)) and run migrations:**
   ```bash
   npm run migrate
   npm run db:check
   ```
4. **Start the backend (`http://localhost:4000`) and frontend (`http://localhost:5173`):**
   ```bash
   npm run dev:backend
   npm run dev:frontend
   ```
5. **Access the application and API docs:**
   - Clinical UI: `http://localhost:5173` (complete first-time administrator setup in the AuthGate on first launch)
   - Swagger UI: `http://localhost:4000/api-docs` (OpenAPI JSON at `http://localhost:4000/api-docs.json`)

---

## H. Demo Data

To populate idempotent synthetic demonstration records (synthetic parents, dependent children, clinical records, and HPR/HFR fixtures with zero real Aadhaar numbers, OTPs, or login credentials):

```bash
npm run seed:demo
```

This script is safe to re-run and never creates operator passwords or real patient identifiers.

---

## I. Testing & Validation Commands

| Command | Purpose |
|---|---|
| `npm run migrate` | Apply pending SQL migrations (`001`–`008`) |
| `npm run db:check` | Verify PostgreSQL connectivity and all `26` expected tables |
| `npm test` | Run backend (`node --test tests/*.test.js`) and frontend (`vitest run`) suites |
| `npm run check` | Run `node --check` syntax validation on backend modules and Vite production build |
| `npm run build` | Build the production frontend bundle (`frontend/dist/`) |
| `npm run retention:cleanup` | Run idempotent `dataEraseAt` retention cleanup against PostgreSQL |

---

## J. API Documentation

Interactive Swagger/OpenAPI 3.0.3 documentation for internal CHIP endpoints is served at `http://localhost:4000/api-docs` (`/api-docs.json`), intentionally kept separate from the clinical UI navigation. See [`backend/src/docs/openapi.js`](./backend/src/docs/openapi.js) and [`docs/ABDM_WORKFLOWS.md`](./docs/ABDM_WORKFLOWS.md).

---

## K. Deployment Prerequisites

Before deploying CHIP outside local development:

1. **PostgreSQL & TLS:** Managed PostgreSQL 17 with `PG_SSL=true` and `CHIP_KEY_ENCRYPTION_KEY` (64-char hex 32-byte key) + `CHIP_OPERATOR_SESSION_SECRET` configured.
2. **HTTPS & Reverse Proxy:** Public HTTPS termination (`ABDM_INTEGRATION_MODE=external`, `ABDM_REQUIRE_PUBLIC_HTTPS=true`) routing `/api/v3/*` (`ABDM_BRIDGE_CALLBACK_URL`) and `/api/m3/data-push` (`ABDM_HIU_DATA_PUSH_URL`) as separate URLs.
3. **Callback & Session Infrastructure:** Configure NHA callback JWT verification (`ABDM_CALLBACK_JWT_PUBLIC_KEY` / `ABDM_CALLBACK_JWKS_URL`), schedule `npm run retention:cleanup` via OS cron/scheduler, and replace in-memory M1 session maps with a shared store if scaling horizontally.

---

## L. Current Integration Limitations

- **No live ABDM sandbox execution:** External ABDM/NHPR calls were tested via mocked HTTP handlers; local PostgreSQL tests do not substitute for live sandbox verification.
- **SMS OTP delivery unimplemented:** User-initiated linking and parent CHIP OTP challenges are decoupled via `otpDeliveryFn`; no external SMS provider is connected.
- **Child ABHA eligibility:** Child ABHA creation (`authMethods: ["child"]`) and parent child-list retrieval remain blocked (`403 CHIP-CHILD-ABHA-UNAVAILABLE`) without NHA `government` + `BENEFIT_NAME` approval.
- **FHIR IG conformance:** `bundleValidator.js` validates structural, canonical profile, cardinality, reference, and core terminology rules locally (`fullIgConformance: false`) rather than invoking the external Java HL7 FHIR IG Validator.
- **Local professional-facility assignment:** `POST /api/m4/hfr/professional-links` records workplace associations locally in PostgreSQL rather than syncing to an external NHPR registry endpoint.

See [`docs/KNOWN_ISSUES.md`](./docs/KNOWN_ISSUES.md) for the complete list.

---

## M. Documentation Index

- [`docs/REQUIREMENTS.md`](./docs/REQUIREMENTS.md) — Functional, non-functional, and runtime requirements
- [`docs/CHIP_ARCHITECTURE.md`](./docs/CHIP_ARCHITECTURE.md) — System architecture, security, and module boundaries
- [`docs/M1_ARCHITECTURE.md`](./docs/M1_ARCHITECTURE.md) — Parent account, parent ABHA, and child identity model
- [`docs/DATABASE_SCHEMA.md`](./docs/DATABASE_SCHEMA.md) — PostgreSQL 17 schema (`001`–`008`, `26` tables) and ER diagram
- [`docs/DATABASE_SETUP.md`](./docs/DATABASE_SETUP.md) — Local PostgreSQL installation, migration, and troubleshooting
- [`docs/ABDM_WORKFLOWS.md`](./docs/ABDM_WORKFLOWS.md) — M1–M4 APIs, callbacks, payloads, and verification status
- [`docs/KNOWN_ISSUES.md`](./docs/KNOWN_ISSUES.md) — Resolved defects, remaining limitations, and external blockers
- [`docs/AI_DEVELOPMENT.md`](./docs/AI_DEVELOPMENT.md) — AI-assisted development disclosure and manual verification notes
- [`docs/TECHNICAL_QUESTIONS.md`](./docs/TECHNICAL_QUESTIONS.md) — Technical architecture and integration Q&A
- [`docs/REFERENCES.md`](./docs/REFERENCES.md) — Authoritative ABDM, NHPR, and NRCeS FHIR references
- [`docs/DEMO_OUTLINE.md`](./docs/DEMO_OUTLINE.md) — Synthetic demonstration walkthrough and UI evidence
