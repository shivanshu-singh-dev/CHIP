# CHIP — ABDM Endpoints, Callbacks & Workflows

All internal CHIP operator APIs (`/api/m1/*`–`/api/m4/*`) are protected by operator session auth (`CHIP_OPERATOR_AUTH_ENABLED`) and documented in Swagger at `/api-docs`. External ABDM callbacks (`/api/v3/*`) and `/api/m3/data-push` are isolated from operator auth and enforce ABDM callback/cryptographic checks.

---

## 1. Internal CHIP Routes vs. External ABDM APIs

| Milestone | CHIP Route | External ABDM / NHPR Endpoint | Sync / Async | Local Status |
|---|---|---|---|---|
| **M1** | `POST /api/m1/enrol/aadhaar/otp`, `/verify` | `/abha/api/v3/enrollment/request/otp`, `/enrol/byAadhaar` | Sync HTTP | Implemented, mocked ABDM |
| **M1** | `POST /api/m1/auth/aadhaar/*`, `/mobile/*` | `/abha/api/v3/profile/login/request/otp`, `/verify`, `/verify/user` | Sync HTTP | Implemented, mocked ABDM |
| **M1** | `GET /api/m1/profile/abha` | `/abha/api/v3/profile/account` | Sync HTTP | Implemented, mocked ABDM |
| **M2** | `POST /api/m2/link-token/generate` | `/api/hiecm/v3/token/generate-token` + `/api/v3/hip/token/on-generate-token` | Async `202` + Callback | Implemented, mocked ABDM |
| **M2** | `POST /api/m2/link/carecontext` | `/api/hiecm/hip/v3/link/carecontext` + `/api/v3/link/on_carecontext` | Async `202` + Callback | Implemented, mocked ABDM |
| **M2** | Inbound User Linking | `/api/v3/hip/patient/care-context/discover`, `/link/care-context/init`, `/confirm` | Async Callbacks | Implemented, mocked ABDM |
| **M2** | Inbound Consent & HI Request | `/api/v3/consent/request/hip/notify`, `/api/v3/hip/health-information/request` | Async Callbacks + Push | Implemented, mocked ABDM |
| **M3** | `POST /api/m3/consent-requests` | `/api/hiecm/consent/v3/request/init` + `/api/v3/hiu/consent/request/on-init`, `/notify` | Async `202` + Callbacks | Implemented, mocked ABDM |
| **M3** | `POST /api/m3/consent-artefacts/:id/fetch` | `/api/hiecm/consent/v3/fetch` + `/api/v3/hiu/consent/on-fetch` | Async `202` + Callback | Implemented, mocked ABDM |
| **M3** | `POST /api/m3/health-information/request` | `/api/hiecm/data-flow/v3/health-information/request` + `/on-request` | Async `202` + Callback | Implemented, mocked ABDM |
| **M3** | `POST /api/m3/data-push` | External HIP Push → `/api/hiecm/data-flow/v3/health-information/notify` | Push + Outbox Notify | Implemented, mocked ABDM |
| **M4** | `POST /api/m4/hpr/*`, `GET /api/m4/hpr/lookup` | NHPR `/aadhaar/generateLink`, `/api/v1/auth/authPassword`, `/register-professional-new`, `/v1/search/*` | Sync HTTP | Implemented, mocked NHPR |
| **M4** | `POST /api/m4/hfr/facilities/*`, `/bridge-links` | NHPR `/v1.5/facility/*`, `/v1/bridges/MutipleHRPAddUpdateServices` | Sync HTTP | Implemented, mocked NHPR |

---

## 2. Callback Authenticity, Correlation & Idempotency

Per official ABDM HIE-CM v3 guidance (`callback-authenticity`), ABDM does not publish JWKS keys for callback Bearer tokens. CHIP enforces all three documented checks in `m2CallbackRoutes.js` and `m3CallbackRoutes.js`:
1. **`Authorization: Bearer <token>`** required (`401` if missing).
2. **`X-HIP-ID` / `X-HIU-ID`** must match CHIP's configured facility ID (`403` if mismatched).
3. **Outbound `response.requestId` correlation** on answer callbacks (`on-generate-token`, `on_carecontext`, `on-init`, `on-fetch`, `on-request`) verified against `abdm_transactions`, `hip_link_requests`, `hiu_consent_requests`, and `hiu_data_requests` (`403` if unknown).
4. **Idempotency** via `abdm_callback_deliveries(path, request_id)` returning `200 { status: "duplicate_ignored" }` on repeat deliveries.

---

## 3. Data Retention & Outbox Retry

- **Outbox Notification Tracking (`notify_status`):** Both M2 (`hip_data_requests`) and M3 (`hiu_data_requests`) record data validation/push outcomes separately from ABDM `/health-information/notify` delivery (`pending` / `sent` / `failed`), preventing premature `'notified'` status. M3 exposes `POST /api/m3/notifications/:transactionId/retry`.
- **Consent-Driven Retention (`dataEraseAt`):** `POST /api/m3/retention/cleanup` irreversibly erases `fhir_bundle` payloads (`{}`) and sets `erased_at` on `hiu_received_records` past `data_erase_at` (excluding in-flight transactions) and wipes `ephemeral_private_key_pem` (`[ERASED]`), preserving non-PHI audit hashes (`bundle_sha256`).
