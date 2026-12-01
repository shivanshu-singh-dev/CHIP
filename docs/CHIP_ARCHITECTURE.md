# CHIP — Complete System Architecture (`M1–M4`)

This document describes the implemented **CHIP (Child Health Infrastructure Platform)** architecture across all four ABDM milestones (**M1–M4**). External ABDM endpoints marked `[External / Pending Sandbox]` are implemented in code and tested against local mocks, awaiting WombTo18 sandbox credentials and public HTTPS callback configuration.

---

## 1. High-Level Integration Architecture

```mermaid
flowchart LR
  UI["React 19 Frontend (Vite)\nM1 | M2 | M3 | M4 Tabs"] -->|"/api/* (HttpOnly Cookie Auth)"| API["Express 5 Backend\nhelmet, CORS, Rate Limiter, Operator Auth"]
  API --> DB[("PostgreSQL 17\n23 Tables (001-005)")]
  API --> ABDM_LAYER["Shared ABDM Layer\ngatewaySession, certificateService,\nrsaCrypto, httpClient, keyVault"]

  ABDM_LAYER -->|"client_credentials / v3 JSON\n[External / Pending Sandbox]"| GW["ABDM Gateway\ndev.abdm.gov.in"]
  ABDM_LAYER -->|"ABHA v3 Enrol/Login/Profile\n[External / Pending Sandbox]"| ABHA["ABDM ABHA v3\nabhasbx.abdm.gov.in"]
  ABDM_LAYER -->|"NHPR v4/int HPR/HFR/Bridge\n[External / Pending Sandbox]"| NHPR["NHPR Sandbox\napihspsbx.abdm.gov.in"]

  GW -->|"Async Callbacks\nBearer + X-HIP-ID / X-HIU-ID + requestId"| CB["M2/M3 Callback Routers\n/api/v3/* (Idempotent)"]
  CB --> API

  EXT_HIP["External HIP\n[External Partner]"] -->|"Encrypted FHIR Push"| DP["M3 Data Push Receiver\nPOST /api/m3/data-push"]
  DP --> API
  API -->|"Fidelius ECDH + AES-256-GCM Push"| EXT_HIU["External HIU dataPushUrl\n[External Partner]"]
  GW <-->|"Consent Approval\n[External]"| PHR["Citizen PHR App"]
```

---

## 2. Sequence Diagrams

### 2.1 M1 — ABHA Authentication (Aadhaar / Mobile OTP)

```mermaid
sequenceDiagram
  actor Operator
  participant UI as React UI
  participant BE as CHIP Backend (M1)
  participant ABDM as ABDM ABHA v3 [Mocked Locally]
  participant DB as PostgreSQL

  Operator->>UI: Enter Aadhaar/Mobile & Request OTP
  UI->>BE: POST /api/m1/auth/aadhaar|mobile/otp
  BE->>ABDM: GET /public/certificate (cached) + POST /login/request/otp (RSA-OAEP)
  ABDM-->>BE: 200 { txnId }
  BE-->>UI: 200 { authSessionId, maskedMessage }
  Operator->>UI: Submit 6-digit OTP
  UI->>BE: POST /api/m1/auth/aadhaar|mobile/verify
  BE->>ABDM: POST /login/verify (encrypted OTP)
  ABDM-->>BE: 200 { token (X-token) or T-token + accounts }
  BE->>DB: Upsert guardians (no Aadhaar/OTP stored)
  BE-->>UI: 200 Public session summary (tokens stay on backend)
```

### 2.2 M2 — HIP-Initiated Care Context Linking

```mermaid
sequenceDiagram
  participant BE as CHIP Backend (M2 HIP)
  participant GW as ABDM Gateway [Mocked Locally]
  participant DB as PostgreSQL

  BE->>GW: POST /api/hiecm/v3/token/generate-token (REQUEST-ID: R1)
  GW-->>BE: 202 Accepted
  GW->>BE: Callback POST /api/v3/hip/token/on-generate-token (response.requestId: R1, linkToken)
  BE->>DB: Store active link_token in hip_link_tokens
  BE->>GW: POST /api/hiecm/hip/v3/link/carecontext (X-LINK-TOKEN, REQUEST-ID: R2)
  GW-->>BE: 202 Accepted
  GW->>BE: Callback POST /api/v3/link/on_carecontext (response.requestId: R2)
  BE->>DB: Update care_contexts.link_status = 'linked'
```

### 2.3 M2 — Health Record Sharing (HIP)

```mermaid
sequenceDiagram
  participant GW as ABDM Gateway [Mocked Locally]
  participant BE as CHIP Backend (M2 HIP)
  participant DB as PostgreSQL
  participant HIU as External HIU dataPushUrl

  GW->>BE: POST /api/v3/consent/request/hip/notify (GRANTED)
  BE->>DB: Upsert hip_consents
  BE->>GW: POST /api/hiecm/consent/v3/request/hip/on-notify
  GW->>BE: POST /api/v3/hip/health-information/request (dataPushUrl, keyMaterial)
  BE->>BE: Validate dataPushUrl (SSRF), GRANTED, data_erase_at, dateRange, hi_types
  BE->>DB: Read matching FHIR DocumentBundles
  loop Per record page
    BE->>BE: Encrypt with Fidelius X25519 ECDH + HKDF-SHA256 + AES-256-GCM
    BE->>HIU: POST dataPushUrl (pageNumber, pageCount, keyMaterial)
  end
  BE->>GW: POST /api/hiecm/data-flow/v3/health-information/notify (TRANSFERRED/FAILED)
```

### 2.4 M3 — Consent & Health Information Retrieval (HIU)

```mermaid
sequenceDiagram
  participant BE as CHIP Backend (M3 HIU)
  participant GW as ABDM Gateway [Mocked Locally]
  participant PHR as Citizen PHR App [External]
  participant HIP as External HIP
  participant DB as PostgreSQL

  BE->>GW: POST /api/hiecm/consent/v3/request/init (REQUEST-ID: R1)
  GW-->>BE: 202 Accepted
  GW->>BE: Callback /on-init (consentRequestId)
  PHR-->>GW: Guardian grants consent
  GW->>BE: Callback /notify (GRANTED + artefactIds)
  BE->>GW: POST /api/hiecm/consent/v3/fetch & receive /on-fetch
  BE->>DB: Store encrypted ephemeral X25519 private key (AES-256-GCM via keyVault)
  BE->>GW: POST /api/hiecm/data-flow/v3/health-information/request (dataPushUrl, publicKey)
  GW->>BE: Callback /on-request (transactionId)
  HIP->>BE: POST /api/m3/data-push (encrypted entries)
  BE->>BE: Decrypt, verify MD5, validate NRCeS FHIR R4, store in hiu_received_records
  BE->>GW: POST /api/hiecm/data-flow/v3/health-information/notify (RECEIVED/FAILED)
```

### 2.5 M4 — HPR & HFR Registry & Bridge Linkage

```mermaid
sequenceDiagram
  participant BE as CHIP Backend (M4)
  participant NHPR as NHPR v4/int [Mocked Locally]
  participant DB as PostgreSQL

  BE->>NHPR: POST /aadhaar/generateLink or /api/v1/auth/authPassword
  NHPR-->>BE: hprToken (stored server-side in hpr_auth_sessions)
  BE->>NHPR: POST /apis/v1/doctors/register-professional-new (hprToken)
  BE->>DB: Upsert hpr_professionals
  BE->>NHPR: 4-step HFR (/basic -> /additional -> /detailed -> /submit with x-hprid-auth)
  BE->>DB: Upsert hfr_facilities (trackingId -> facilityId IN...)
  BE->>NHPR: POST /v1/bridges/MutipleHRPAddUpdateServices (facilityId, bridgeId, HIP/HIU)
  BE->>DB: Upsert facility_bridge_links
```
