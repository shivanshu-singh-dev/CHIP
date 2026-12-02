# CHIP — Child Health Infrastructure Platform

**CHIP** (Child Health Infrastructure Platform) is a pediatric clinical operations prototype designed for **Ayushman Bharat Digital Mission (ABDM)** HIE-CM v3 and NHPR integration across Identity (M1), Health Information Provider (M2), Health Information User (M3), and Healthcare Professionals & Facilities Registries (M4).

> **Assessment & Verification Status:** CHIP is an **ABDM sandbox prototype**, not a production-certified system. **No live ABDM or NHPR sandbox transactions have been executed**, and no live sandbox evidence is supplied. All external ABDM/NHPR API interactions are tested locally against mocked HTTP handlers, while persistence, schema constraints, cryptography, FHIR DocumentBundle preparation, and React clinical workflows are tested locally against PostgreSQL 17.

---

## A. Project Overview

CHIP addresses pediatric electronic health record workflows where a **parent or guardian** manages the family relationship while the **child remains the primary patient**:

- **Intended users:** Clinic administrators, clinicians, healthcare staff, and parents/guardians of dependent children (via clinic-assisted onboarding).
- **Identity separation:** Every child has an independent patient record (`children`). One parent/guardian record (`guardians`) can manage multiple children, and each child can link multiple authorised guardians (`guardian_child_links`). A parent's own ABHA belongs strictly to the parent and is never copied to a child (`GUARDIAN_CHILD_ABHA_MISMATCH`).
- **Security boundary notice:** The React UI is currently gated by clinic operator login ([`AuthGate.jsx`](./frontend/src/components/AuthGate.jsx)), and all `/api/m1/*`–`/api/m4/*` routes (except public health checks, `/api/v3/*` callbacks, and `/api/m3/data-push`) sit behind operator authentication. A separate public parent self-service login portal is not implemented in this prototype.

---

## B. Application Capabilities

- **Parent CHIP Account & ABHA Separation (M1):**
  - Parent CHIP account registration, mobile OTP login, and account recovery (mandatory mobile number, zero Aadhaar required). *Operational note:* returns `503 CHIP-SMS-DELIVERY-NOT-CONFIGURED` when no SMS delivery provider is configured (`otpDeliveryFn` unset).
  - Separate Parent ABHA workflows: link an existing verified ABHA (Mobile/Aadhaar OTP) or enrol a new adult ABHA via Aadhaar OTP (`abha-enrollment` `v1.4` consent). Aadhaar is transient only, RSA-encrypted in memory, cleared after verification, and never stored in PostgreSQL, logs, or browser storage.
  - Child patient registration (`POST /api/m1/children` / `/api/m1/guardians/:guardianId/children`) under a selected/signed-in parent account without requiring any ABHA.
  - Child ABHA creation (`authMethods: ["child"]`) and parent child-list sync (`GET /abha/api/v3/enrollment/profile/children`) are gated behind `403 CHIP-CHILD-ABHA-UNAVAILABLE` unless `ABDM_INTEGRATOR_TYPE=government` and NHA-approved `ABDM_BENEFIT_NAME` are present.
- **Health Records & HIP Exchange (M2):**
  - Pediatric charting for `ImmunizationRecord`, `WellnessRecord`, and `OPConsultRecord` wrapped in NRCeS `v6.5.0` FHIR R4 `DocumentBundle` resources (`Patient` = child, `RelatedPerson` = guardian when linked) with 5-level offline structural/terminology validation (`fullIgConformance: false`).
  - Link-token generation, HIP-initiated linking, context-update notify, ABDM SMS deep-link notify (`sms/notify2`, gateway notice separate from CHIP OTP SMS), user-initiated discovery/linking (`scrypt`-hashed OTP; dispatches `/on-init` even when `otpDeliveryFn` is unset), consent notify (defaults missing status to `GRANTED`), and `Curve25519` ECDH + HKDF-SHA256 + AES-256-GCM transfer (MD5 transfer checksum) with manual outbox retry.
- **Consent & HIU Receipt (M3):**
  - Consent request initiation (`consent_expiry` vs `data_erase_at`), synchronous-in-request HIU callbacks (`/api/v3/hiu/*`), AES-256-GCM encrypted ephemeral X25519 private keys (`keyVault.js`, deterministic dev fallback in `env.js` outside production, no rotation/KMS), separate unauthenticated `POST /api/m3/data-push` receipt (verifies MD5 checksum when provided, stores SHA-256 `bundle_sha256`, currently stores failed validation/association rows with `fhir_valid = FALSE`), and idempotent `dataEraseAt` cleanup (`npm run retention:cleanup`).
- **Professionals & Facilities (M4):**
  - HPR practitioner Aadhaar link/status/verify, HP-ID creation, password login (`hpr_token` kept server-side), lookup, NHPR master-data fetch, HFR search/deduplication, 4-step facility onboarding, local CHIP clinic roster assignment, and admin-only facility-to-bridge linkage.

---

## C. Integration & Verification Status

| Area | Locally Tested (PG 17 / Unit) | Mocked External HTTP | Pending / Gated / Not Implemented | Sandbox-Tested |
| :--- | :---: | :---: | :--- | :---: |
| **Operator Auth & Anti-IDOR** | Yes | — | — | No |
| **M1 Parent CHIP Account (Mobile + OTP)** | Yes (with injected `otpDeliveryFn`) | — | Live SMS provider (`503` when unset) | No |
| **M1 Parent ABHA Enrol / Auth & Profile Sync** | PostgreSQL persistence verified | ABDM ABHA v3 mocked | Real ABDM Aadhaar e-KYC / OTP | No |
| **M1 Child Patient Charts & Multi-Guardian Links** | Yes (PostgreSQL 17) | — | Child ABHA creation (`403` pending NHA `government` + `BENEFIT_NAME`) | No |
| **M2 Clinical Records, FHIR & HIP Transfer** | FHIR & PG 17 verified | ABDM HIP & data-push mocked | External SMS OTP provider (`on-init` sent without SMS); consent status defaults; Java IG conformance | No |
| **M3 HIU Consent, Data Push & Retention** | Key vault, cleanup & PG 17 verified | ABDM HIU gateway mocked | Sender auth on `/api/m3/data-push`, pre-DB validation rejection, live gateway JWT keys | No |
| **M4 HPR & HFR Workflows** | Local PG 17 persistence verified | NHPR `/v4/int` mocked | External prof-facility registry API (local-only in CHIP) | No |

---

## D. Technology Stack

Exact versions verified from [`package-lock.json`](./package-lock.json) and active local runtime:

| Component | Declared (`package.json`) | Resolved / Installed Version |
| :--- | :--- | :--- |
| **Runtime** | Node.js `v22.x` / npm `10.x` | Node.js `v22.16.0`, npm `10.9.2` |
| **Frontend UI & Build** | `react ^19.3.1`, `react-dom ^19.3.1`, `vite ^8.4.0` | React `19.3.1`, React DOM `19.3.1`, Vite `8.4.0` |
| **Backend Web Framework** | `express ^5.3.0`, `helmet ^8.3.0`, `cors ^2.8.6`, `dotenv ^18.0.10` | Express `5.3.0`, Helmet `8.3.0`, CORS `2.8.6`, dotenv `18.0.10` |
| **Database** | PostgreSQL 17, `pg ^8.23.1` | Native PostgreSQL 17, `pg 8.23.1` |
| **API Documentation** | `swagger-ui-express ^5.0.1` | `swagger-ui-express 5.0.1` (OpenAPI 3.0.3 at `/api-docs`) |
| **Health Data & Crypto** | Native `node:crypto`, NRCeS R4 `v6.5.0` | `Curve25519` ECDH + HKDF-SHA256 + AES-256-GCM, RSA-OAEP SHA-1 / PKCS#1, `scrypt` |
| **Testing Tools** | `node --test`, `vitest ^5.1.2`, `@testing-library/react ^16.3.3` | Node test runner, Vitest `5.1.2`, Testing Library `16.3.3`, `jsdom 31.0.1` |

---

## E. Architecture Overview

```mermaid
flowchart LR
  UI["React 19 Clinical UI (:5173)\n7 Clinical Views (Zero IDs/Passwords)"] -->|"HttpOnly Cookie + /api/*"| AUTH["Operator Auth & RBAC Middleware"]
  AUTH --> API["Express 5 Backend (:4000)\nM1 Identity | M2 HIP | M3 HIU | M4 HPR/HFR"]
  API --> FHIR["Internal FHIR R4 v6.5.0\nBuilders + 5-Level Validator"]
  API --> DB[("PostgreSQL 17\n26 Tables (001-008)")]
  API --> TRANSPORT["Shared ABDM Layer\nGateway Session, RSA Crypto, Outbox"]

  TRANSPORT -.->|"Mocked Locally [Not Live-Tested]"| ABDM["External ABDM ABHA v3 & HIE-CM v3 Gateway"]
  TRANSPORT -.->|"Mocked Locally [Not Live-Tested]"| NHPR["External NHPR v4/int (HPR/HFR/Bridge)"]
  ABDM -.->|"Public HTTPS Externally (Sync HTTP Handler)\nBearer + Optional JWT (If Configured) + X-HIP/HIU-ID"| CB["Inbound Callbacks\n/api/v3/* (Separate from Operator Cookie)"]
  EXT_HIP["External HIP Partner"] -.->|"Public HTTPS / Curve25519 Push\n(No Callback JWT/Facility Auth Yet)"| PUSH["POST /api/m3/data-push"]
  CB --> API
  PUSH --> API
```

For sequence diagrams across M1–M4 and internal reliability layers, see [`docs/CHIP_ARCHITECTURE.md`](./docs/CHIP_ARCHITECTURE.md) and [`docs/ABDM_WORKFLOWS.md`](./docs/ABDM_WORKFLOWS.md).

---

## F. Project Structure

```text
CHIP/
├── backend/
│   ├── db/bootstrap.sql        # Local PostgreSQL role and database bootstrap script
│   ├── src/
│   │   ├── config/             # Environment parser (env.js) & ABHA v1.4 consent templates
│   │   ├── db/                 # PG pool, migrations 001–008, db:check, retentionCleanup, seedDemo
│   │   ├── docs/               # OpenAPI 3.0.3 definition (openapi.js)
│   │   ├── routes/             # Operator, M1 Account/Enrol/Auth/Profile/Status, M2–M4 & /api/v3/* routers
│   │   ├── services/           # abdm/, auth/, fhir/, m1/, m2/, m3/, m4/
│   │   └── utils/              # Secret-redacting logger, AES-GCM keyVault, validation helpers
│   └── tests/                  # Node.js test suite (10 test files covering M1–M4, security, FHIR, Edit 1–2)
├── frontend/
│   └── src/
│       ├── api/client.js       # Fetch client wrapper for CHIP backend endpoints
│       ├── components/         # AuthGate, clinical views, shared Primitives/Icons
│       └── App.test.jsx        # Vitest clinical rendering and zero-ID privacy assertions
├── docs/                       # Technical docs, ER diagram, requirements, deliverables, UI screenshots
├── .env.example                # Safe placeholder configuration template
├── .gitignore                  # Tracks docs/ & README; excludes .env, private keys, and local workspace config
├── package.json                # Workspace scripts
└── package-lock.json           # Unified root workspace lockfile
```

---

## G. Prerequisites

- **Operating System:** Windows 10/11 (setup and native service instructions are verified on Windows; Linux commands follow equivalent PostgreSQL/Node syntax but have not been directly verified here).
- **Node.js & npm:** Node.js `v22.x` (`v22.16.0` verified) and npm `10.x` (`10.9.2` verified).
- **PostgreSQL:** PostgreSQL `17` running locally on port `5432` (native Windows installation; Docker is not used).

---

## H. Installation & Local Setup

1. **Clone the repository and install workspace dependencies:**
   ```bash
   git clone <repository-url>
   cd CHIP
   npm ci
   ```
2. **Create `.env` from `.env.example`:**
   ```powershell
   Copy-Item .env.example .env
   ```
   Edit `DATABASE_URL` in `.env` with your local `chip_app` PostgreSQL password. Keep ABDM placeholders unchanged if running locally without sandbox credentials.
3. **Provision PostgreSQL 17, run migrations, and verify tables:**
   Follow [`docs/DATABASE_SETUP.md`](./docs/DATABASE_SETUP.md) to run `backend/db/bootstrap.sql`, then:
   ```bash
   npm run migrate
   npm run db:check
   ```
4. **Start the backend and frontend dev servers:**
   ```bash
   npm run dev:backend    # Express API at http://localhost:4000
   npm run dev:frontend   # Vite UI at http://localhost:5173 (proxies /api to :4000)
   ```
5. **Access the application:**
   - Healthcare UI: `http://localhost:5173` (complete initial clinic administrator setup in `AuthGate` on first launch)
   - Swagger UI (developers only): `http://localhost:4000/api-docs` (`/api-docs.json`)

---

## I. Demo Data

To populate idempotent synthetic demonstration data (2 guardians, 3 children, 3 FHIR-validated clinical records, 3 practitioners, and 2 clinic facilities — using synthetic values only):

```bash
npm run seed:demo
```

`seed:demo` **never** creates operator login passwords/accounts and **never** uses real Aadhaar numbers, OTPs, or real patient records.

---

## J. Testing & Verification Commands

| Command | Scope | Latest Observed Result |
| :--- | :--- | :--- |
| `npm run migrate` | Applies transactional SQL migrations `001`–`008` | `totalFiles: 8`, `alreadyApplied: 8` |
| `npm run db:check` | Verifies PostgreSQL connection & `26` tables | `connected: true`, `missingTables: []` |
| `npm run check` | `node --check` backend syntax + `vite build` | Clean syntax + production bundle built |
| `npm test` | Backend `node --test tests/*.test.js` + Frontend `vitest run` | Executed after every edit; see verification report |

---

## K. API Documentation

Internal REST endpoints are documented using OpenAPI 3.0.3 in [`backend/src/docs/openapi.js`](./backend/src/docs/openapi.js) and served at `http://localhost:4000/api-docs` (`/api-docs.json`), separate from the healthcare application navigation. External ABDM/NHPR endpoint contracts and callbacks are documented in [`docs/ABDM_WORKFLOWS.md`](./docs/ABDM_WORKFLOWS.md).

---

## L. Deployment Prerequisites

CHIP is **not publicly deployed**. Server topology, TLS reverse-proxy configuration, distinct callback/data-push URL rules, vault secret requirements (`CHIP_OPERATOR_SESSION_SECRET`, `CHIP_KEY_ENCRYPTION_KEY`), session scaling prerequisites, and retention scheduling are documented in [`docs/DEPLOYMENT.md`](./docs/DEPLOYMENT.md).

---

## M. Key Limitations

- **Zero live ABDM/NHPR sandbox runs:** All external gateway interactions were verified using mocked HTTP handlers only; sandbox evidence (Deliverable 7) is intentionally not supplied.
- **No SMS provider integrated:** Parent CHIP account OTPs (`503 CHIP-SMS-DELIVERY-NOT-CONFIGURED`) fail closed when unset; M2 user-linking generates OTPs and dispatches `/on-init` even without `otpDeliveryFn` (`sms/notify2` is a separate gateway deep-link notice, not an OTP provider).
- **Security & validation gaps documented before live cutover:** `POST /api/m3/data-push` lacks callback JWT/facility sender authentication; callback JWT signature checking requires explicit key/JWKS configuration; consent notify/fetch default missing status to `GRANTED`; failed FHIR/consent-association pushes still persist with `fhir_valid = FALSE`; missing transfer checksums pass; `sanitizeForLog()` matches exact keys/DB URIs only; and `env.js` uses a deterministic dev-only key fallback outside production (with no rotation/KMS).
- **Child ABHA gated by NHA & offline FHIR validation:** Child ABHA enrolment/child-list sync stay blocked (`403`), offline FHIR validation reports `fullIgConformance: false`, M4 prof-facility linking is local-only, and callbacks process synchronously in-request with manual outbox retries.

See [`docs/KNOWN_ISSUES.md`](./docs/KNOWN_ISSUES.md) for the complete technical list.

---

## N. Documentation Index

- [`docs/README.md`](./docs/README.md) — Documentation hub
- [`docs/DELIVERABLES.md`](./docs/DELIVERABLES.md) — Assessment deliverables traceability matrix
- [`docs/REQUIREMENTS.md`](./docs/REQUIREMENTS.md) — Functional, non-functional, and runtime requirements
- [`docs/CHIP_ARCHITECTURE.md`](./docs/CHIP_ARCHITECTURE.md) — Complete system architecture & diagrams
- [`docs/M1_ARCHITECTURE.md`](./docs/M1_ARCHITECTURE.md) — Parent account, parent ABHA, and child patient architecture
- [`docs/DATABASE_SCHEMA.md`](./docs/DATABASE_SCHEMA.md) — Complete 26-table PostgreSQL schema & ER diagram
- [`docs/DATABASE_SETUP.md`](./docs/DATABASE_SETUP.md) — Local Windows PostgreSQL 17 setup guide
- [`docs/DEPLOYMENT.md`](./docs/DEPLOYMENT.md) — External deployment & reverse-proxy prerequisites
- [`docs/ABDM_WORKFLOWS.md`](./docs/ABDM_WORKFLOWS.md) — M1–M4 workflows, sequence diagrams, and verification status
- [`docs/KNOWN_ISSUES.md`](./docs/KNOWN_ISSUES.md) — Genuine unresolved limitations & security remediation roadmap
- [`docs/AI_DEVELOPMENT.md`](./docs/AI_DEVELOPMENT.md) — Factual AI-assisted development & verification disclosure
- [`docs/REFERENCES.md`](./docs/REFERENCES.md) — Authoritative external standards & documentation URLs
- [`docs/DEMO_OUTLINE.md`](./docs/DEMO_OUTLINE.md) — Local application demo outline & synthetic screenshot index
