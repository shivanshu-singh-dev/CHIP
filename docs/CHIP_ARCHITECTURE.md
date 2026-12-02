# CHIP — Complete System Architecture (`docs/CHIP_ARCHITECTURE.md`)

**CHIP (Child Health Infrastructure Platform)** separates a healthcare-only React frontend from an Express 5 backend, native PostgreSQL 17 persistence (`26` tables across migrations `001`–`008`), an internal NRCeS FHIR R4 `v6.5.0` layer, and modular ABDM HIE-CM v3 / NHPR integration services.

> **Verification Boundary:** Internal backend logic, cryptography, FHIR DocumentBundle validation, operator RBAC, and PostgreSQL persistence are **locally tested**. All external ABDM Gateway, ABHA v3, NHPR `/v4/int`, and external HIP/HIU interactions are **mocked locally** and have **not** been executed against the live ABDM sandbox.

---

## 1. End-to-End Architecture & Trust Boundaries

```mermaid
flowchart TB
  subgraph LocalBrowser ["Client Browser (Local UI Boundary)"]
    UI["React 19.3.1 Clinical UI (Vite 8.4.0 :5173)\nOverview | Patients & Identity | Health Records |\nConsent & Access | Professionals | Facilities | Settings\nZero IDs, Zero ABHA Numbers, Zero Passwords"]
  end

  subgraph ChipHost ["CHIP Application Host (:4000 Express 5)"]
    OP_AUTH["Operator Auth & RBAC\nscrypt + HttpOnly Signed Cookie\nadmin | clinician | staff | operator\nAnti-IDOR created_by_operator_id"]
    M1["M1 Identity Services\nparentAccountService, enrolmentService,\nauthService, profileService (Transient Aadhaar)"]
    M2["M2 HIP Service\nrecordService, hipService,\nfideliusCrypto (Curve25519)"]
    M3["M3 HIU Service\nhiuService, keyVault (AES-256-GCM),\n8-Stage Push Receiver, retentionCleanup"]
    M4["M4 Registry Services\nhprService, hfrService,\nnhprCrypto (PKCS#1)"]
    FHIR["FHIR R4 v6.5.0 Layer\nbundleBuilders (Patient + RelatedPerson)\n5-Level Offline bundleValidator"]
    ABDM_CORE["Shared ABDM Layer\ngatewaySession, certificateService, rsaCrypto,\nhttpClient, transactionStore, outboundOutbox, callbackAuth"]
    CB_ROUTER["Callback Middleware (/api/v3/*)\nSync HTTP Handler (No Queue)\nBearer + Optional JWT + X-HIP/HIU-ID + requestId"]
    DP_ROUTE["Dedicated Data-Push Route\nPOST /api/m3/data-push (No Callback JWT Auth)"]
    PG[("Native PostgreSQL 17\n26 Tables (Migrations 001–008)")]
  end

  subgraph ExternalPeers ["External ABDM & Health Ecosystem [Mocked Locally / Not Sandbox-Tested]"]
    ABHA["ABDM ABHA v3\nabhasbx.abdm.gov.in"]
    GW["ABDM HIE-CM v3 Gateway\ndev.abdm.gov.in"]
    NHPR["NHPR v4/int (HPR / HFR / Bridge)\napihspsbx.abdm.gov.in"]
    EXT_PEER["External HIP / HIU / PHR App"]
  end

  UI -->|"HttpOnly Cookie + JSON /api/*"| OP_AUTH
  OP_AUTH --> M1
  OP_AUTH --> M2
  OP_AUTH --> M3
  OP_AUTH --> M4
  M1 --> PG
  M2 --> FHIR
  M2 --> PG
  M3 --> FHIR
  M3 --> PG
  M4 --> PG
  M1 --> ABDM_CORE
  M2 --> ABDM_CORE
  M3 --> ABDM_CORE
  M4 --> ABDM_CORE
  ABDM_CORE --> PG

  ABDM_CORE -.->|"RSA-OAEP SHA-1 [Mocked]"| ABHA
  ABDM_CORE -.->|"Gateway Bearer + Outbox [Mocked]"| GW
  ABDM_CORE -.->|"PKCS#1 Mobile + HPR Token [Mocked]"| NHPR
  M2 -.->|"Curve25519 Encrypted Push [Mocked]"| EXT_PEER

  GW -.->|"Public HTTPS Proxy -> /api/v3/*"| CB_ROUTER
  EXT_PEER -.->|"Public HTTPS Proxy -> /api/m3/data-push"| DP_ROUTE
  CB_ROUTER --> M2
  CB_ROUTER --> M3
  DP_ROUTE --> M3
```

---

## 2. Core Architectural Subsystems

| Subsystem | Source Location | Implemented Responsibilities |
| :--- | :--- | :--- |
| **React Clinical UI** | [`frontend/src/`](../frontend/src/) | Renders clinical navigation without exposing DB UUIDs, ABHA numbers/addresses, Aadhaar, OTPs, passwords, tokens, or Swagger links. |
| **OpenAPI Docs** | [`backend/src/docs/openapi.js`](../backend/src/docs/openapi.js) | Serves Swagger UI at `/api-docs` (`/api-docs.json`) for backend integration reference only. |
| **Operator Auth & Security** | [`operatorAuth.js`](../backend/src/services/auth/operatorAuth.js), [`validation.js`](../backend/src/utils/validation.js), [`logger.js`](../backend/src/utils/logger.js) | Protects `/api/m1/*`–`/api/m4/*` (except public health checks, `/api/v3/*`, and `/api/m3/data-push`), enforces role checks (`admin` for retention cleanup & bridge links), validates UUID params and SSRF-safe URLs, and redacts matched secret/credential keys + DB URIs (`sanitizeForLog` does not detect arbitrary free-text PII). |
| **M1 Identity Separation** | [`backend/src/services/m1/`](../backend/src/services/m1/) | Separates Parent CHIP Account (`guardians` mobile-verified), Parent's own ABHA (`abha_linked`), and Child Patient (`children`) + `guardian_child_links`. Rejects child registration without a parent/guardian (`CHIP-GUARDIAN-REQUIRED`), returns `503 CHIP-SMS-DELIVERY-NOT-CONFIGURED` when no SMS provider is configured, and gates Child ABHA creation (`403`). |
| **Shared ABDM Transport & Outbox** | [`backend/src/services/abdm/`](../backend/src/services/abdm/) | Manages short-lived `client_credentials` tokens, X.509 RSA encryption, `REQUEST-ID` + UTC `TIMESTAMP` headers, bounded retries, `abdm_transactions`, synchronous in-request `callbackAuth.js` (Bearer required; JWT signature checked only if key/JWKS configured; facility match when configured), and PostgreSQL `outboundOutbox.js` (`ack_failed` `502`; manual retry endpoints, no background worker). |
| **M2 HIP & FHIR Layer** | [`backend/src/services/fhir/`](../backend/src/services/fhir/), [`m2/`](../backend/src/services/m2/) | Builds NRCeS `v6.5.0` `DocumentBundle` JSON (`Patient` = child, `RelatedPerson` = guardian when present), validates across 5 offline levels (`fullIgConformance: false`), handles HIP linking/discovery/consent (defaults missing notify status to `GRANTED`; user-linking sends `/on-init` even without `otpDeliveryFn`), and encrypts paged transfers via `Curve25519` + MD5 plaintext checksum. |
| **M3 HIU & Retention** | [`backend/src/services/m3/`](../backend/src/services/m3/), [`keyVault.js`](../backend/src/utils/keyVault.js), [`retentionCleanup.js`](../backend/src/db/retentionCleanup.js) | Manages consent requests (`consent_expiry` vs `data_erase_at`; fetch defaults missing status to `GRANTED`), AES-256-GCM encrypted ephemeral X25519 keys (`env.js` deterministic dev fallback outside production; no rotation/KMS), unauthenticated `/api/m3/data-push` receipt (checks MD5 when provided, stores `bundle_sha256`, persists failed FHIR/assoc rows with `fhir_valid = FALSE`), and idempotent erasure past `data_erase_at`. |
| **M4 HPR & HFR** | [`backend/src/services/m4/`](../backend/src/services/m4/) | Handles Aadhaar redirect, PKCS#1 mobile encryption, HPR onboarding/masters, HFR search/deduplication, 4-step facility onboarding, **local-only** CHIP professional-facility linking, and admin-only bridge service updates. |
