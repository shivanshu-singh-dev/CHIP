# CHIP — Deployment Prerequisites & Operational Architecture (`docs/DEPLOYMENT.md`)

> **Important Status Notice:** This document specifies the infrastructure prerequisites and deployment procedure required to operate **CHIP** outside a local development workstation. CHIP is currently an **ABDM sandbox prototype** verified locally only; no cloud deployment has been performed and CHIP is not production-certified.

---

## 1. Deployment Topology

```mermaid
flowchart TB
  Browser["Clinic Staff Browser"] -->|"HTTPS :443"| Proxy["TLS Reverse Proxy (Nginx / Caddy / ALB)"]
  ABDM_GW["ABDM HIE-CM v3 Gateway [External]"] -->|"HTTPS /api/v3/*"| Proxy
  Ext_HIP["External HIP Partner [External]"] -->|"HTTPS /api/m3/data-push"| Proxy

  Proxy -->|"Static Bundle (dist/)"| FE["Frontend Build Assets"]
  Proxy -->|"HTTP + X-Forwarded-Proto :4000"| API["Express 5 Backend (Node v22)"]
  API -->|"TLS PostgreSQL (PG_SSL=true)"| PG[("PostgreSQL 17")]
  Scheduler["OS Cron / Task Scheduler"] -->|"npm run retention:cleanup"| API
```

---

## 2. Backend & Frontend Hosting Requirements

- **Frontend (`frontend/`):** Build static production assets via `npm run build` (outputs `frontend/dist/`). Serve `dist/` behind a CDN or the same TLS reverse proxy on port `443`, setting `FRONTEND_ORIGIN` on the backend to the exact public frontend origin.
- **Backend (`backend/src/server.js`):** Run on **Node.js `v22.x`** (`v22.16.0` tested). Run as a single stateful process initially (see §6 on in-memory sessions) with a process supervisor (PM2, systemd, or Windows Service). Do **not** expose `/api-docs` on public internet routes unless restricted by VPN/allowlist.

---

## 3. PostgreSQL Requirements

- **Version:** PostgreSQL 17 with TLS enabled (`PG_SSL=true`).
- **Bootstrap & Migrations:** Provision a dedicated least-privilege application role (`chip_app`) and run `npm run migrate` (applies `001`–`008` in order) followed by `npm run db:check` before starting the API server.
- **Backups:** Schedule automated daily `pg_dump` snapshots and WAL archiving with encrypted off-host storage; verify restoration into a staging DB prior to applying schema migrations.

---

## 4. HTTPS, Reverse Proxy & Endpoint Separation

When `NODE_ENV=production`, `ABDM_INTEGRATION_MODE=external`, or `ABDM_REQUIRE_PUBLIC_HTTPS=true`:

1. **TLS Termination:** Reverse proxy must terminate TLS 1.2/1.3 and pass standard forwarding headers without altering `Authorization`, `X-HIP-ID`, `X-HIU-ID`, `REQUEST-ID`, or `TIMESTAMP`.
2. **Gateway Callback Routing (`ABDM_BRIDGE_CALLBACK_URL`):** Public `https://<host>/api/v3` mapped to Express `/api/v3/*` (handles `/api/v3/hip/*`, `/api/v3/link/*`, `/api/v3/consent/*`, `/api/v3/hiu/*`).
3. **Dedicated Data-Push Route (`ABDM_HIU_DATA_PUSH_URL`):** Must be a distinct `https://<host>/api/m3/data-push` URL — `validation.js` explicitly rejects configurations where `ABDM_HIU_DATA_PUSH_URL` equals or shares the same base path as `ABDM_BRIDGE_CALLBACK_URL`, or uses `http://`, loopback, private RFC1918/metadata IPs, or embedded credentials (`user:pass@`).

---

## 5. Environment & Secret Management

Never commit `.env` or embed secrets in images/builds. Inject via a vault or host secret manager (refer to [`.env.example`](../.env.example)):

- **Mandatory in production:**
  - `DATABASE_URL` (PostgreSQL 17 connection string with TLS)
  - `CHIP_OPERATOR_SESSION_SECRET` (high-entropy HMAC signing key for `HttpOnly` operator cookies)
  - `CHIP_KEY_ENCRYPTION_KEY` (64-character hex 32-byte AES-256-GCM master key for `keyVault.js`; outside `NODE_ENV=production`, `env.js` falls back to a deterministic workspace-local SHA-256 key when unset, whereas `NODE_ENV=production` fails closed with `KEY_ENCRYPTION_KEY_MISSING`; automated key rotation and KMS integration are not implemented)
- **External ABDM / NHPR onboarding variables:**
  - `ABDM_CLIENT_ID`, `ABDM_CLIENT_SECRET`, `ABDM_HIP_ID`, `ABDM_HFR_ID`, `ABDM_HIU_ID`, `ABDM_BRIDGE_ID`
  - `ABDM_INTEGRATOR_TYPE` (`private` or `government`), plus `ABDM_CHILD_ABHA_ENABLED` and `ABDM_BENEFIT_NAME` if approved by NHA
  - `ABDM_CALLBACK_JWT_PUBLIC_KEY` or `ABDM_CALLBACK_JWKS_URL`, `ABDM_CALLBACK_JWT_ISSUER`, `ABDM_CALLBACK_JWT_AUDIENCE`

---

## 6. Known Operational Prerequisites Before Live Traffic

1. **Shared Session Store:** M1 ABHA enrolment/login sessions (`enrolmentSessionStore.js`, `userSessionStore.js`) and parent OTP challenges (`parentAccountService.js`) currently reside in in-memory `Map` objects bounded to a single Node process. Replace with a shared store (e.g., Redis) before running multi-instance horizontal scaling.
2. **Retention Cleanup Scheduler:** Schedule `npm run retention:cleanup` periodically (e.g., hourly via cron or Task Scheduler) to erase expired received FHIR payloads and ephemeral private keys past `data_erase_at` and record runs in `retention_cleanup_runs`.
3. **SMS OTP Delivery Provider:** Connect an authorised SMS gateway into `otpDeliveryFn`. Until connected, M1 Parent CHIP mobile OTP requests fail with `503 CHIP-SMS-DELIVERY-NOT-CONFIGURED`, whereas M2 `handleUserLinkInit` still stores/hashes an OTP and dispatches `/on-init` (`sms/notify2` is a separate gateway deep-link notification, not CHIP OTP delivery). Fix M2 `/on-init` blocking before live traffic (`KNOWN_ISSUES.md`).
4. **External FHIR IG Validation & Data-Push Sender Auth:** Local `bundleValidator.js` runs offline checks (`fullIgConformance: false`). Before exposing `POST /api/m3/data-push` externally, add caller authentication on `/api/m3/data-push` and remediate the consent-default and post-failure persistence items in [`KNOWN_ISSUES.md`](./KNOWN_ISSUES.md).
5. **Logging, Callbacks & Monitoring:** Callbacks process synchronously inside HTTP requests with manual outbox retry (no queue/worker). `logger.js` redacts exact matched sensitive keys and DB URIs (not arbitrary free-text PII). Monitor `/api/health`, `/api/health/db`, `abdm_outbound_notifications` (`status = 'failed'`), and `abdm_callback_deliveries` (`processed_status = 'ack_failed'`).

---

## 7. Pre-Cutover Checklist & Rollback

1. **Checklist:** Run `npm ci` -> `npm run check` -> `npm run migrate` -> `npm run db:check` -> `npm test` -> verify `/api/health`, `/api/health/db`, `/api/m1/capabilities`, TLS certificates, callback reachability, and initial admin bootstrap via `AuthGate`.
2. **Rollback:** Because database migrations (`001`–`008`) are additive and non-destructive, stop the application service, restore the pre-deployment PostgreSQL snapshot (`pg_restore`) if rolling back schema state, redeploy the prior application artifact, and verify `/api/health/db`.
