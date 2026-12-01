# CHIP — System Architecture

This document describes the implemented **CHIP (Child Health Infrastructure Platform)** architecture across the React UI, Express 5 backend, native Windows PostgreSQL 17 database (`25` tables across migrations `001`–`007`), internal NRCeS FHIR R4 `v6.5.0` layer, and ABDM HIE-CM v3 / NHPR integration modules. External ABDM endpoints marked `[External / Pending Sandbox]` are implemented and verified locally against mocks, awaiting WombTo18 sandbox credentials and public HTTPS reverse-proxy hosting.

---

## 1. High-Level Architecture

```mermaid
flowchart LR
  UI["React 19 Clinical UI (Vite)\nOverview | Patients | Records | Consent |\nProfessionals | Facilities | Settings"] -->|"/api/* (HttpOnly Cookie Session)"| API["Express 5 Backend\nhelmet, CORS, Rate Limiter, Operator RBAC & Anti-IDOR"]
  API --> DB[("PostgreSQL 17\n25 Tables (001-007)")]
  API --> FHIR["Internal FHIR R4 v6.5.0 Layer\nbundleBuilders & 5-Level bundleValidator"]
  API --> ABDM_LAYER["Shared ABDM Layer\ngatewaySession, certificateService, rsaCrypto,\nhttpClient, outboundOutbox, callbackAuth, keyVault"]

  ABDM_LAYER -->|"client_credentials / v3 JSON\n[External / Pending Sandbox]"| GW["ABDM Gateway\ndev.abdm.gov.in"]
  ABDM_LAYER -->|"ABHA v3 Enrol/Login/Profile\n[External / Pending Sandbox]"| ABHA["ABDM ABHA v3\nabhasbx.abdm.gov.in"]
  ABDM_LAYER -->|"NHPR v4/int HPR/HFR/Bridge\n[External / Pending Sandbox]"| NHPR["NHPR Sandbox\napihspsbx.abdm.gov.in"]

  RP["TLS Reverse Proxy\n(Nginx / Caddy — Required in External Mode)"] -->|"Internal HTTP + X-Forwarded-Proto"| CB["Gateway Callback Routers\n/api/v3/hip/*, /api/v3/link/*, /api/v3/consent/*,\n/api/v3/hiu/* (Isolated Bearer/JWT + Facility + requestId)"]
  RP -->|"Separate /api/m3/data-push Route"| DP["M3 Data Push Receiver\nPOST /api/m3/data-push"]
  GW -->|"Async Callbacks"| RP
  EXT_HIP["External HIP\n[External Partner]"] -->|"Curve25519 Encrypted FHIR Push"| RP
  CB --> API
  DP --> API
  API -->|"Curve25519 ECDH + AES-256-GCM Push"| EXT_HIU["External HIU dataPushUrl\n[External Partner]"]
  GW <-->|"Patient Consent Approval\n[External]"| PHR["Citizen PHR App"]
```

---

## 2. Boundary Separation & Unverified External Configuration

| Boundary | Status | Notes |
| :--- | :--- | :--- |
| **React Clinical UI (`frontend/src/`)** | Local / Clean Healthcare UX | Exposes only clinical operations (`Overview`, `Patients & Identity`, `Health Records`, `Consent & Access`, `Healthcare Professionals`, `Healthcare Facilities`, `Settings`). Never renders database IDs, ABHA/HPID/HFR/transaction/login IDs, passwords, tokens, raw FHIR JSON, or developer diagnostics. |
| **Internal OpenAPI Docs (`/api-docs`)** | Backend Developer Only | Served by Express (`backend/src/docs/openapi.js`) and detached from healthcare UI navigation. |
| **Operator Session & Anti-IDOR (`operatorAuth.js`)** | Verified Locally | `scrypt` password hashing, `HttpOnly` HMAC-signed cookies, `admin \| clinician \| staff \| operator` roles, and `created_by_operator_id` row scoping across non-admin requests. |
| **External ABDM / NHPR Gateways** | Pending Sandbox Onboarding | Gateway credentials (`ABDM_CLIENT_ID`/`SECRET`), integrator classification (`private` vs `government`), facility/HIU/bridge IDs, public HTTPS reverse proxy (`ABDM_BRIDGE_CALLBACK_URL`, `ABDM_HIU_DATA_PUSH_URL`), and optional onboarding callback JWT keys (`ABDM_CALLBACK_JWT_*`) remain unconfigured locally. |

---

## 3. Core Sequence Diagrams

### 3.1 Guardian Identity Verification & Child Charting (`M1`)

```mermaid
sequenceDiagram
  actor Staff as Clinic Operator
  participant UI as Patients UI (Masked Input)
  participant BE as CHIP Backend (M1)
  participant ABDM as ABDM ABHA v3 [Mocked Locally]
  participant DB as PostgreSQL

  Staff->>UI: Enter 12-digit Aadhaar (masked) & consent
  UI->>BE: POST /api/m1/auth/aadhaar/otp
  BE->>ABDM: GET /public/certificate + POST /login/request/otp (RSA-OAEP SHA-1)
  ABDM-->>BE: 200 { txnId }
  BE-->>UI: 200 { authSessionId, maskedMessage }
  Staff->>UI: Enter 6-digit OTP (masked)
  UI->>BE: POST /api/m1/auth/aadhaar/verify
  BE->>ABDM: POST /login/verify (encrypted OTP)
  ABDM-->>BE: 200 { token (X-token) / T-token }
  BE->>DB: Upsert guardians (zero Aadhaar/OTP stored)
  BE-->>UI: Verified status (tokens & IDs withheld from UI)
  Staff->>UI: Add child demographics + guardian relationship
  UI->>BE: POST /api/m1/guardians/:guardianId/children
  BE->>DB: Insert children (child_abha_number=NULL) + guardian_child_links
```

### 3.2 Clinical Record Creation & HIP Data Transfer (`M2`)

```mermaid
sequenceDiagram
  participant GW as ABDM Gateway [Mocked Locally]
  participant BE as CHIP Backend (M2 HIP + Outbox)
  participant DB as PostgreSQL
  participant HIU as External HIU dataPushUrl

  GW->>BE: POST /api/v3/consent/request/hip/notify (GRANTED)
  BE->>DB: Upsert hip_consents & record abdm_callback_deliveries
  BE->>GW: Outbox POST /api/hiecm/consent/v3/request/hip/on-notify
  GW->>BE: POST /api/v3/hip/health-information/request (dataPushUrl, keyMaterial)
  BE->>BE: Validate dataPushUrl (SSRF), GRANTED, data_erase_at, dateRange, hi_types
  BE->>GW: Outbox POST /api/hiecm/data-flow/v3/health-information/on-request
  BE->>DB: Fetch NRCeS FHIR v6.5.0 DocumentBundles
  loop Per record page
    BE->>BE: Curve25519 ECDH + HKDF-SHA256 + AES-256-GCM encryption
    BE->>HIU: POST dataPushUrl (pageNumber, pageCount, timeout AbortSignal)
  end
  BE->>GW: Outbox POST /api/hiecm/data-flow/v3/health-information/notify (TRANSFERRED/FAILED)
```

### 3.3 Consent Request, Encrypted Receipt & Retention Cleanup (`M3`)

```mermaid
sequenceDiagram
  participant BE as CHIP Backend (M3 HIU + Outbox)
  participant GW as ABDM Gateway [Mocked Locally]
  participant PHR as Citizen PHR App [External]
  participant HIP as External HIP
  participant DB as PostgreSQL

  BE->>GW: POST /api/hiecm/consent/v3/request/init (consentExpiry, dataEraseAt)
  GW-->>BE: 202 Accepted
  GW->>BE: Callback /api/v3/hiu/consent/request/on-init (consentRequestId)
  PHR-->>GW: Guardian grants consent
  GW->>BE: Callback /api/v3/hiu/consent/request/notify (GRANTED + consentArtefacts)
  BE->>GW: Outbox POST /api/hiecm/consent/v3/request/hiu/on-notify
  BE->>DB: Generate Curve25519 keypair + encrypt private key via keyVault (AES-256-GCM)
  BE->>GW: POST /api/hiecm/data-flow/v3/health-information/request (dataPushUrl)
  HIP->>BE: POST /api/m3/data-push (encrypted entries)
  BE->>BE: 8-Stage Processing (Decrypt -> MD5 -> Parse -> FHIR Validate -> Consent Scope -> Persist)
  BE->>GW: Outbox POST /api/hiecm/data-flow/v3/health-information/notify (RECEIVED/FAILED)
  Note over BE,DB: Scheduled/CLI npm run retention:cleanup erases PHI & keys past data_erase_at -> retention_cleanup_runs
```

### 3.4 Clinician Verification, Facility Onboarding & Local vs External Assignment (`M4`)

```mermaid
sequenceDiagram
  participant BE as CHIP Backend (M4)
  participant NHPR as NHPR v4/int [Mocked Locally]
  participant DB as PostgreSQL

  BE->>NHPR: POST /aadhaar/generateLink or /api/v1/auth/authPassword
  NHPR-->>BE: hprToken (retained server-side in hpr_auth_sessions)
  BE->>NHPR: POST /apis/v1/doctors/register-professional-new
  BE->>DB: Upsert hpr_professionals (confirmed NHPR submission)
  BE->>NHPR: 4-step Facility Flow (/basic -> /additional -> /detailed -> /submit)
  BE->>DB: Upsert hfr_facilities (draft -> additional_saved -> detailed_saved -> submitted)
  BE->>DB: Insert professional_facility_links (local CHIP roster assignment only)
  BE->>NHPR: Admin-only POST /v1/bridges/MutipleHRPAddUpdateServices
  BE->>DB: Upsert facility_bridge_links
```
