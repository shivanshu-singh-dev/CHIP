# CHIP — ABDM Endpoints, Callbacks & Workflows

Internal CHIP operator APIs (`/api/m1/*`–`/api/m4/*`, except `/api/m3/data-push`) require authenticated operator sessions (`CHIP_OPERATOR_AUTH_ENABLED=true`) and are documented for developers in Swagger at `/api-docs` (kept separate from the healthcare UI). External ABDM callbacks (`/api/v3/*`) and `/api/m3/data-push` bypass operator cookie auth and enforce ABDM callback/cryptographic checks.

---

## 1. Internal CHIP Routes vs. External ABDM / NHPR Operations

| Area | Internal CHIP Route | External ABDM / NHPR Operation | Sync / Async | Local Verification Status |
| :--- | :--- | :--- | :--- | :--- |
| **Auth** | `POST /api/operator/register`, `/login`, `/logout`, `GET /me` | Local `scrypt` + `HttpOnly` cookie sessions (`admin\|clinician\|staff\|operator`) | Sync HTTP | Locally verified |
| **M1** | `POST /api/m1/account/register/*`, `/login/*`, `/recover/*`, `/link-abha` | Local Parent CHIP account (mandatory mobile + hashed ephemeral OTP, no Aadhaar) + optional Parent ABHA link | Sync HTTP | Locally verified (PG 17) |
| **M1** | `POST /api/m1/enrol/aadhaar/otp`, `/verify` | `/abha/api/v3/enrollment/request/otp`, `/enrol/byAadhaar` (Parent adult ABHA, transient Aadhaar) | Sync HTTP | Implemented, mocked ABDM |
| **M1** | `POST /api/m1/auth/aadhaar/*`, `/mobile/*` | `/abha/api/v3/profile/login/request/otp`, `/verify`, `/verify/user` (Parent existing ABHA) | Sync HTTP | Implemented, mocked ABDM |
| **M1** | `POST /api/m1/children`, `GET /children/:id`, `POST /children/:id/guardians` | Local independent child patient charts & multi-guardian/nominee links (no ABHA required) | Sync HTTP | Locally verified (PG 17) |
| **M1** | `POST /api/m1/children/:id/abha/enrol`, `/sync-abha`, `/link-verified` | `/enrol/byAadhaar` (`child`), `/enrollment/profile/children`, `/profile/account` (`403` unless NHA `government` + `BENEFIT_NAME`) | Sync HTTP | Gated / Mocked ABDM |
| **M2** | `POST /api/m2/link-token/generate` | `/api/hiecm/v3/token/generate-token` + `/api/v3/hip/token/on-generate-token` | Async `202` + Callback | Implemented, mocked ABDM |
| **M2** | `POST /api/m2/link/carecontext`, `/context/notify`, `/sms/notify`, `/notifications/:txnId/retry` | `/api/hiecm/hip/v3/link/carecontext`, `/link/context/notify`, `/link/patient/links/sms/notify2`, `/health-information/notify` | Async `202` + Outbox | Implemented, mocked ABDM |
| **M2** | User-Initiated Discovery & Link | `/api/v3/hip/patient/care-context/discover` (`X-HIU-ID`), `/init`, `/confirm` | Async Callbacks | Implemented, mocked ABDM |
| **M2** | Inbound Consent & Encrypted Push | `/api/v3/consent/request/hip/notify`, `/api/v3/hip/health-information/request` | Async Callbacks + `Curve25519` Push | Implemented, mocked ABDM |
| **M3** | `POST /api/m3/consent-requests` | `/api/hiecm/consent/v3/request/init` + `/api/v3/hiu/consent/request/on-init`, `/notify` | Async `202` + Callbacks | Implemented, mocked ABDM |
| **M3** | `POST /api/m3/consent-artefacts/:id/fetch` | `/api/hiecm/consent/v3/fetch` + `/api/v3/hiu/consent/on-fetch` | Async `202` + Callback | Implemented, mocked ABDM |
| **M3** | `POST /api/m3/health-information/request` | `/api/hiecm/data-flow/v3/health-information/request` + `/on-request` | Async `202` + Callback | Implemented, mocked ABDM |
| **M3** | `POST /api/m3/data-push`, `POST /notifications/:txnId/retry` | External HIP Push -> 8-Stage Processing -> Outbox `/health-information/notify` | Push + Outbox | Implemented, mocked ABDM |
| **M3** | `POST /api/m3/retention/cleanup` (Admin) or CLI `retention:cleanup` | Internal data-erasure sweep past `data_erase_at` | Sync / CLI | Locally verified (PG 17) |
| **M4** | `POST /api/m4/hpr/*`, `GET /lookup`, `GET /masters/:type` | NHPR `/aadhaar/generateLink`, `/api/v1/auth/authPassword`, `/register-professional-new`, `/v1/search/*` | Sync HTTP | Implemented, mocked NHPR |
| **M4** | `POST /api/m4/hfr/facilities/*`, `/deduplicate`, `/bridge-links` (Admin) | NHPR `/v1.5/facility/*`, `/search/address/filter/deduplicate`, `/v1/bridges/MutipleHRPAddUpdateServices` | Sync HTTP | Implemented, mocked NHPR |

---

## 2. Callback Authenticity, Middleware Isolation & Outbox Reliability

- **Router Scoping:** `m2CallbackRoutes.js` restricts its auth/idempotency middleware strictly to `['/v3/hip', '/v3/link', '/v3/consent/request/hip']`, keeping `/api/v3/hiu/*` isolated for `m3CallbackRoutes.js`.
- **Callback Checks ([`callbackAuth.js`](../backend/src/services/abdm/callbackAuth.js)):**
  1. `Authorization: Bearer <token>` required (`401` if absent). Validates RS256/RS384/RS512/ES256 JWT signatures, `alg !== 'none'`, `exp`/`nbf`/`iss`/`aud`, and JWKS `kid` rotation when `ABDM_CALLBACK_JWT_PUBLIC_KEY` or `ABDM_CALLBACK_JWKS_URL` is configured (and rejects expired 3-part JWT `exp` claims even unconfigured).
  2. `X-HIP-ID` / `X-HIU-ID` verified against configured facility ID (`403` on mismatch).
  3. Strict `requestId` correlation (`response.requestId` on answer callbacks; `REQUEST-ID` header on request callbacks; never falls back to `transactionId`; rejects missing/malformed IDs with `400`).
  4. Duplicate idempotency via `abdm_callback_deliveries`; mandatory outbound acknowledgement failures record `processed_status = 'ack_failed'` (`HTTP 502`) via [`outboundOutbox.js`](../backend/src/services/abdm/outboundOutbox.js) so failed deliveries are never marked `'processed'` and remain retryable.

---

## 3. Data-Receipt Endpoint Separation & Hosting Requirements

- **`ABDM_BRIDGE_CALLBACK_URL` vs `ABDM_HIU_DATA_PUSH_URL`:** Kept strictly separate (`validateConfiguredDataReceiptUrl` in [`validation.js`](../backend/src/utils/validation.js)).
- **Local vs External Mode:** In default `ABDM_INTEGRATION_MODE=local`, `http://localhost:4000/api/m3/data-push` is permitted for local development/testing. When `ABDM_INTEGRATION_MODE=external`, `ABDM_REQUIRE_PUBLIC_HTTPS=true`, or `NODE_ENV=production`, CHIP requires `https://`, rejects loopback/private/metadata hosts, enforces path `/api/m3/data-push`, forbids embedded URL credentials (`user:pass@`), and rejects collisions with `ABDM_BRIDGE_CALLBACK_URL`.
- **Reverse Proxy:** External peers must reach CHIP through a TLS-terminating reverse proxy (Nginx/Caddy/ALB) routing public `https://<host>/api/v3/*` and `https://<host>/api/m3/data-push` cleanly to Express.

---

## 4. Internal FHIR Validation & Retention Housekeeping

- **FHIR Validation Levels ([`bundleValidator.js`](../backend/src/services/fhir/bundleValidator.js)):** Both outgoing M2 records and incoming M3 `/api/m3/data-push` bundles report five explicit conformance flags (`jsonParsed`, `genericFhirValid`, `abdmProfileValid`, `terminologyValid`, `fullIgConformance: false`).
- **Retention Housekeeping ([`hiuRepository.js`](../backend/src/services/m3/hiuRepository.js), [`retentionCleanup.js`](../backend/src/db/retentionCleanup.js)):** Run via `npm run retention:cleanup` (or admin `POST /api/m3/retention/cleanup`). Runs atomically inside PostgreSQL to erase expired `hiu_received_records.fhir_bundle` (`{}`), clear `ephemeral_private_key_pem` (`[ERASED]`), scrub expired `hiu_consent_artefacts.raw_artefact` (`NULL`), expire consent statuses, avoid active or `notify_status='failed'` transfers, preserve non-PHI audit hashes, and log outcomes in `retention_cleanup_runs`.
