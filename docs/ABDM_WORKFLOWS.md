# CHIP — ABDM Endpoints, Callbacks & Workflows (`docs/ABDM_WORKFLOWS.md`)

All internal operator APIs (`/api/m1/*`–`/api/m4/*`, except public health/capabilities endpoints and `/api/m3/data-push`) require authenticated clinic operator sessions (`CHIP_OPERATOR_AUTH_ENABLED=true`) and are documented in OpenAPI at `/api-docs`. External ABDM gateway callbacks (`/api/v3/*`) bypass operator cookie auth and execute **synchronously inside the HTTP request** (no queue/worker) using [`callbackAuth.js`](../backend/src/services/abdm/callbackAuth.js). Separate receiver `POST /api/m3/data-push` bypasses operator cookie auth **without** running callback JWT or facility middleware (open security limitation in [`KNOWN_ISSUES.md`](./KNOWN_ISSUES.md)).

---

## 1. Milestone Verification Matrix

| Milestone | Implemented & Locally Tested (PG 17 / Unit) | Implemented with Mocked External HTTP | Local-Only | Gated / Not Implemented | Sandbox-Tested |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **M1 (Identity)** | Child patient charts, multi-guardian links, `GUARDIAN_CHILD_ABHA_MISMATCH`, Parent CHIP account service (with injected `otpDeliveryFn`) | Parent ABHA Aadhaar OTP enrol/login, Mobile OTP login, profile sync | Child registration & family directory | Parent mobile OTP SMS dispatch (`503` unset), Child ABHA enrol/list (`403` pending NHA approval), Find ABHA / Scan & Share / Biometrics | **None** |
| **M2 (HIP)** | Clinical records CRUD, NRCeS `v6.5.0` FHIR `DocumentBundle` (`Patient` + `RelatedPerson`), `scrypt` OTP hash, outbox persistence | Link token, HIP link, `context/notify`, `sms/notify2` (gateway deep-link notice), user discover/init/confirm, consent notify (defaults missing status to `GRANTED`), `Curve25519` push (MD5 checksum) & manual `notify` retry | Clinical charting UI | External SMS OTP gateway (user-link currently sends `/on-init` even without `otpDeliveryFn`); Java FHIR IG validator (`fullIgConformance: false`) | **None** |
| **M3 (HIU)** | AES-GCM encrypted keyVault (dev fallback in `env.js`), consent validation, idempotent `dataEraseAt` retention cleanup (`retention_cleanup_runs`) | Consent init, consent notify + outbox ack, artefact fetch (defaults missing status to `GRANTED`), HI request, unauthenticated `/api/m3/data-push` (MD5 transfer check when provided, SHA-256 storage digest, stores `fhir_valid=FALSE` on validation/assoc failure) & manual notify retry | Received record clinical summary UI | Sender auth on `/api/m3/data-push`; polling `/consent/request/status` (`on-status` removed); live external HIP partner push | **None** |
| **M4 (HPR/HFR)** | Local PostgreSQL practitioner/facility persistence, bridge-link audit | HPR Aadhaar redirect/auth/password/create/lookup, masters, HFR search/dedup/4-step onboard, admin bridge link | `professional_facility_links` clinic roster assignment | External NHPR professional-facility workplace API | **None** |

---

## 2. Internal CHIP Routes vs. External ABDM / NHPR Operations

| Module | Internal CHIP Endpoint | External ABDM / NHPR Endpoint | Sync / Async | Verification Status |
| :--- | :--- | :--- | :--- | :--- |
| **Auth** | `POST /api/operator/register`, `/login`, `/logout`, `GET /me` | Local `scrypt` + `HttpOnly` signed cookies | Sync HTTP | Locally tested |
| **M1** | `POST /api/m1/account/register/*`, `/login/*`, `/recover/*` | Local Parent CHIP account (returns `503` unless SMS provider configured) | Sync HTTP | Locally tested (SMS unimplemented) |
| **M1** | `POST /api/m1/account/link-abha`, `GET /m1/profile/abha` | `/abha/api/v3/profile/account` + local PG guardian ABHA link | Sync HTTP | Mocked ABDM |
| **M1** | `POST /api/m1/enrol/aadhaar/otp`, `/verify`, `POST /auth/aadhaar/*`, `/mobile/*` | `/abha/api/v3/enrollment/*`, `/profile/login/*` (Parent's own ABHA; transient Aadhaar) | Sync HTTP | Mocked ABDM |
| **M1** | `POST /api/m1/children`, `/guardians/:id/children`, `POST /children/:id/guardians` | Local PostgreSQL child profiles & `guardian_child_links` (`guardianId` required; zero ABHA copied) | Sync HTTP | Locally tested (`PG 17`) |
| **M1** | `POST /api/m1/children/:id/abha/enrol`, `/sync-abha`, `/link-verified` | `/enrol/byAadhaar` (`authMethods: ["child"]`), `/enrollment/profile/children`, `/profile/account` | Sync HTTP | Gated (`403`) / Mocked ABDM |
| **M2** | `POST /api/m2/link-token/generate` | `/api/hiecm/v3/token/generate-token` + `/api/v3/hip/token/on-generate-token` | Async `202` | Mocked ABDM |
| **M2** | `POST /api/m2/link/carecontext`, `/context/notify`, `/sms/notify` | `/api/hiecm/hip/v3/link/carecontext`, `/link/context/notify`, `/link/patient/links/sms/notify2` | Async `202` | Mocked ABDM |
| **M2** | User Discovery, Init, Confirm & Encrypted Push | `/api/v3/hip/patient/care-context/discover`, `/init`, `/confirm`, `/consent/request/hip/notify`, `/hip/health-information/request` | Callbacks + Push | Mocked ABDM |
| **M2/M3** | `POST /api/m2/notifications/:txnId/retry`, `POST /api/m3/notifications/:txnId/retry` | `/api/hiecm/data-flow/v3/health-information/notify` (outbox retry) | Async `202` | Mocked ABDM |
| **M3** | `POST /api/m3/consent-requests`, `POST /consent-artefacts/:id/fetch` | `/api/hiecm/consent/v3/request/init`, `/fetch` + `/api/v3/hiu/*` callbacks | Async `202` | Mocked ABDM |
| **M3** | `POST /api/m3/health-information/request`, `POST /api/m3/data-push` | `/api/hiecm/data-flow/v3/health-information/request` + external encrypted push -> outbox notify | Async `202` + Push | Mocked ABDM |
| **M3** | `POST /api/m3/retention/cleanup` (Admin) or `npm run retention:cleanup` | Internal data-erasure sweep past `data_erase_at` | Sync / CLI | Locally tested (`PG 17`) |
| **M4** | `POST /api/m4/hpr/*`, `GET /lookup`, `GET /masters/:type` | NHPR `/aadhaar/generateLink`, `/v1/auth/authPassword`, `/register-professional-new`, `/masters/*` | Sync HTTP | Mocked NHPR |
| **M4** | `POST /api/m4/hfr/*`, `/deduplicate`, `/bridge-links` (Admin) | NHPR `/search/address/filter/deduplicate`, `/v1.5/facility/*`, `/v1/bridges/MutipleHRPAddUpdateServices` | Sync HTTP | Mocked NHPR |
| **M4** | `POST /api/m4/hfr/professional-links` | Local `professional_facility_links` clinic roster assignment only | Sync HTTP | Local-only |

---

## 3. Sequence Diagrams (M2, M3, M4)

*(See [`M1_ARCHITECTURE.md`](./M1_ARCHITECTURE.md) for M1 sequence diagrams.)*

### 3.1 M2 HIP Linking, ABDM Notifications & Encrypted Health Information Transfer

```mermaid
sequenceDiagram
  participant Staff as Clinic Staff
  participant HIP as CHIP M2 Service (recordService / hipService)
  participant DB as PostgreSQL (M2 + Outbox)
  participant GW as ABDM Gateway [Mocked Locally]
  participant HIU as External HIU [Mocked]

  Staff->>HIP: Create clinical record (POST /api/m2/records)
  HIP->>HIP: Build NRCeS FHIR R4 DocumentBundle (Patient=Child, RelatedPerson=Guardian)
  HIP->>DB: Persist care_contexts + health_records (validated offline)

  opt ABDM HIP Linking & Notifications [Mocked]
    HIP->>GW: POST /v3/token/generate-token -> Callback /v3/hip/token/on-generate-token
    HIP->>GW: POST /hip/v3/link/carecontext or /link/context/notify or /link/patient/links/sms/notify2
    Note right of HIP: User-init /link/care-context/init generates scrypt OTP locally; still sends /on-init even when SMS otpDeliveryFn is NOT configured
  end

  GW->>HIP: POST /api/v3/consent/request/hip/notify (GRANTED)
  HIP->>DB: Upsert hip_consents & record abdm_callback_deliveries
  HIP->>GW: Outbox POST /api/hiecm/consent/v3/request/hip/on-notify
  GW->>HIP: POST /api/v3/hip/health-information/request (dataPushUrl, keyMaterial)
  HIP->>HIP: Check SSRF dataPushUrl, GRANTED status, data_erase_at, dateRange, hiTypes
  HIP->>GW: Outbox POST /api/hiecm/data-flow/v3/health-information/on-request
  loop Per record page
    HIP->>HIP: Curve25519 ECDH + HKDF-SHA256 + AES-256-GCM encrypt
    HIP->>HIU: POST dataPushUrl (pageNumber, pageCount, timeout)
  end
  HIP->>GW: Outbox POST /health-information/notify (DELIVERED/ERRORED)
```

### 3.2 M3 HIU Consent, Encrypted Receipt (`/api/m3/data-push`) & Retention Erasure

```mermaid
sequenceDiagram
  participant Staff as Clinic Clinician / Staff
  participant HIU as CHIP M3 Service (hiuService / keyVault)
  participant GW as ABDM Gateway [Mocked Locally]
  participant HIP as External HIP [Mocked]
  participant DB as PostgreSQL (M3 + Outbox)

  Staff->>HIU: POST /api/m3/consent-requests (rejects guardian ABHA as child)
  HIU->>GW: POST /api/hiecm/consent/v3/request/init
  GW-->>HIU: Callback /api/v3/hiu/consent/request/on-init (consentRequestId)
  GW-->>HIU: Callback /api/v3/hiu/consent/request/notify (GRANTED + consentArtefacts)
  HIU->>GW: Outbox POST /api/hiecm/consent/v3/request/hiu/on-notify
  Note over HIU,GW: Polling consent/request/status (/on-status) is NOT implemented

  Staff->>HIU: POST /api/m3/health-information/request
  HIU->>HIU: Generate X25519 keypair + AES-256-GCM encrypt private key (keyVault.js)
  HIU->>GW: POST /api/hiecm/data-flow/v3/health-information/request (dataPushUrl)
  GW-->>HIU: Callback /api/v3/hiu/health-information/on-request

  HIP->>HIU: POST /api/m3/data-push (no caller JWT/facility auth middleware)
  HIU->>DB: Stage 1-8 Sync HTTP (Decrypt -> Optional MD5 Check -> Offline FHIR + Scope Check -> Store bundle_sha256 even if fhir_valid=FALSE)
  HIU->>GW: Outbox POST /api/hiecm/data-flow/v3/health-information/notify (RECEIVED/FAILED; manual retry)
  Note over HIU,DB: Admin POST /api/m3/retention/cleanup or CLI npm run retention:cleanup erases PHI & keys past data_erase_at
```

### 3.3 M4 HPR Practitioner, HFR 4-Step Onboarding, Local Roster & Bridge Link

```mermaid
sequenceDiagram
  participant Staff as Clinic Admin / Staff
  participant M4 as CHIP M4 Services (hprService / hfrService)
  participant NHPR as NHPR v4/int [Mocked Locally]
  participant DB as PostgreSQL (M4 Tables)

  Staff->>M4: HPR Aadhaar Link (/hpr/aadhaar/link) or Password Login (/hpr/auth/password)
  M4->>NHPR: POST /aadhaar/generateLink or /api/v1/auth/authPassword
  NHPR-->>M4: Server-side hprToken stored in hpr_auth_sessions
  Staff->>M4: Lookup Masters (/hpr/masters/:type) or Register Professional
  M4->>NHPR: GET /hpid/get/categories or /apis/v1/masters/* | POST /register-professional-new
  M4->>DB: Upsert hpr_professionals

  Staff->>M4: Search / Deduplicate Facility -> 4-Step Onboarding (basic -> additional -> detailed -> submit)
  M4->>NHPR: POST /search/address/filter/deduplicate -> /v1.5/facility/*
  M4->>DB: Upsert hfr_facilities

  Staff->>M4: Assign Practitioner to Clinic Facility (POST /api/m4/hfr/professional-links)
  M4->>DB: Insert professional_facility_links [Local CHIP PostgreSQL Only — No External NHPR Call]

  Staff->>M4: Admin-Only Link Facility to Bridge (POST /api/m4/hfr/bridge-links)
  M4->>NHPR: POST /v1/bridges/MutipleHRPAddUpdateServices [Mocked]
  M4->>DB: Upsert facility_bridge_links
```

---

## 4. Callback Authenticity, Middleware Isolation & Outbox Reliability

- **Router Scoping:** [`m2CallbackRoutes.js`](../backend/src/routes/m2CallbackRoutes.js) restricts its middleware to `['/v3/hip', '/v3/link', '/v3/consent/request/hip']`; [`m3CallbackRoutes.js`](../backend/src/routes/m3CallbackRoutes.js) handles `/v3/hiu/*` (`on-init`, `notify`, `on-fetch`, `on-request` — stale `on-status` removed).
- **Checks in [`callbackAuth.js`](../backend/src/services/abdm/callbackAuth.js):** Executes **synchronously inside the HTTP request** (no queue/worker). Requires `Authorization: Bearer <token>` presence; verifies cryptographic RS/ES JWT signatures **only when** `ABDM_CALLBACK_JWT_PUBLIC_KEY` or `ABDM_CALLBACK_JWKS_URL` is configured (without that config, a Bearer header alone does not authenticate the sender); enforces `X-HIP-ID` / `X-HIU-ID` when configured; correlates `response.requestId` on answer paths (`REQUEST-ID` header on inbound requests); suppresses duplicates via `uq_abdm_callback_processed`; and tracks failed outbound acknowledgements in `abdm_outbound_notifications` (`processed_status = 'ack_failed'`, `HTTP 502`, manual retry). Separate `POST /api/m3/data-push` does **not** use this middleware.
