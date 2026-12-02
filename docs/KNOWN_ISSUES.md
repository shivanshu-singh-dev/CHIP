# CHIP — Known Issues, Limitations & External Dependencies (`docs/KNOWN_ISSUES.md`)

This document records the current genuine technical limitations, unimplemented features, and external dependencies of **CHIP** based on the implemented codebase. Previously resolved issues are no longer listed here.

---

## 1. Zero Live ABDM / NHPR Sandbox Verification
- **Status:** No live ABDM or NHPR sandbox requests have been executed; **no live sandbox evidence is supplied**.
- **Scope:** All external gateway, ABHA v3, HIP/HIU data-flow, and NHPR endpoints were verified against mocked HTTP handlers and real local PostgreSQL 17 persistence.
- **Dependency:** Requires WombTo18 sandbox `ABDM_CLIENT_ID`, `ABDM_CLIENT_SECRET`, `ABDM_HIP_ID`, `ABDM_HFR_ID`, `ABDM_HIU_ID`, `ABDM_BRIDGE_ID`, and approved test fixtures.

---

## 2. OTP Delivery Boundaries (Parent Account, M2 User-Linking & `sms/notify2`)
- **Parent CHIP Account (`parentAccountService.js`):** Mobile OTP registration, login, and recovery reject requests with `503 CHIP-SMS-DELIVERY-NOT-CONFIGURED` whenever no external SMS gateway (`otpDeliveryFn`) is wired, preventing false "OTP sent" confirmations.
- **M2 User-Initiated Care Context Linking (`hipService.js`):** `handleUserLinkInit` generates and `scrypt`-hashes an OTP locally, checks `typeof otpDeliveryFn === 'function'`, and sets `otpDeliveryConfigured: false` when absent — **however, it still stores the pending link request and dispatches `/api/hiecm/user-initiated-linking/v3/link/care-context/on-init` to ABDM even when no OTP was delivered.**
- **`sms/notify2` Distinction:** Outbound `POST /api/hiecm/hip/v3/link/patient/links/sms/notify2` (`POST /api/m2/sms/notify`) is a gateway deep-link SMS notification call to ABDM and is **not** evidence of a working CHIP SMS OTP delivery provider. End-to-end OTP delivery is not operational without an external SMS gateway.

---

## 3. Child ABHA Creation & Parent Child-List Eligibility Gate
- **ABDM Eligibility Rule:** `POST /abha/api/v3/enrollment/enrol/byAadhaar` (`authMethods: ["child"]`) and `GET /abha/api/v3/enrollment/profile/children` are restricted by NHA to approved **government** integrators with an assigned `BENEFIT_NAME`.
- **Current Behaviour:** Because WombTo18 integrator classification is unconfirmed (`ABDM_INTEGRATOR_TYPE=unconfirmed`) and `ABDM_BENEFIT_NAME` is unset, CHIP blocks Child ABHA creation/sync (`403 CHIP-CHILD-ABHA-UNAVAILABLE`), marks unlinked children as usable CHIP patients without ABHA, and rejects unverified manual child ABHA entry (`400 CHIP-CHILD-ABHA-VERIFICATION-REQUIRED`).

---

## 4. Single Clinic-Operator Security Boundary
- All UI screens require clinic staff/admin authentication (`AuthGate.jsx`), and all M1–M4 internal endpoints (including `/api/m1/account/*` and `/api/m1/children*`) sit behind `requireOperator` middleware.
- There is currently no standalone public Parent Portal login separate from clinic-assisted onboarding.

---

## 5. Offline FHIR Validation Only (`fullIgConformance: false`)
- [`bundleValidator.js`](../backend/src/services/fhir/bundleValidator.js) validates JSON structure, canonical NRCeS `v6.5.0` profile URLs, extensions, cardinalities, Composition/Patient/RelatedPerson references, and core SNOMED/LOINC/CVX/UCUM bindings locally in Node.js.
- It does **not** invoke the external Java HL7 FHIR IG Validator or a full ValueSet expansion terminology server.

---

## 6. Local-Only M4 Professional-Facility Association
- `POST /api/m4/hfr/professional-links` records practitioner-to-facility roster assignments in local PostgreSQL (`professional_facility_links`) rather than calling an external NHPR workplace linking registry API.

---

## 7. Deferred / Unimplemented M1 & M3 Operations
- **Unimplemented M1 flows:** Find ABHA by mobile, Scan & Share counter QR sharing, biometric/face/demographic ABHA creation, and child ABHA profile patching (`PATCH /abha/api/v3/profile/account`).
- **Unimplemented M3 polling:** Outbound `POST /consent/v3/request/status` (and its `/v3/hiu/consent/request/on-status` callback) is not implemented; CHIP relies on `/consent/request/notify` webhooks.

---

## 8. Callback, Security, Validation & Key-Management Limitations
- **Unauthenticated M3 Data-Push Receiver (`app.js`, `m3Routes.js`, `hiuService.js`):** `POST /api/m3/data-push` intentionally bypasses clinic operator cookie auth (`requireOperator`) and does **not** use `createCallbackAuthMiddleware` (no Bearer/JWT verification or facility-ID check). Looking up `transactionId`, checking `artefact.status === 'GRANTED'`, and AES-GCM decryption do not authenticate the HTTP caller identity.
- **Synchronous In-Request Callback Execution (`m2CallbackRoutes.js`, `m3CallbackRoutes.js`, `outboundOutbox.js`):** While ABDM gateway messaging is request/callback asynchronous at the protocol level, CHIP executes callback validation, PostgreSQL writes, and outbound acknowledgements synchronously inside each inbound HTTP request handler. No background callback worker or message queue exists; failed outbox notifications require manual retry (`POST /api/m2|m3/notifications/:transactionId/retry`).
- **Conditional Callback JWT Verification (`callbackAuth.js`):** Bearer header presence is always enforced (`401`), and 3-part JWT payloads have `exp`/JSON syntax checked, **but cryptographic JWT signature verification (`verifyGatewayJwt`) executes only when `ABDM_CALLBACK_JWT_PUBLIC_KEY` or `ABDM_CALLBACK_JWKS_URL` is configured**. Similarly, `X-HIP-ID` / `X-HIU-ID` matching applies only when the corresponding facility ID is configured. Without a trusted key/JWKS URL, a Bearer header alone does not prove cryptographic sender authenticity.
- **Consent Status Defaults (`hipService.js`, `hiuService.js`):**
  - M2 `handleConsentNotify` defaults missing `notification.status` to `'GRANTED'`.
  - M3 `handleConsentOnFetch` defaults missing `body.consent.status` to `'GRANTED'`.
- **Post-Failure Record Persistence (`hiuService.js`):** During `/api/m3/data-push` processing, if Stage 5 FHIR validation or Stage 6 consent-association checks fail, Stage 7 still inserts the row into `hiu_received_records` with `fhir_valid = FALSE` instead of rejecting before database persistence.
- **Transfer Checksum Behavior (`fideliusCrypto.js`, `hiuService.js`):** Transfer integrity uses an **MD5** checksum of the decrypted plaintext (distinct from the **SHA-256** digest `bundle_sha256` computed separately during Stage 7 storage). Moreover, `hiuService.js` checks `entry.checksum ? ... : true`, so omitting `entry.checksum` bypasses checksum comparison rather than failing.
- **Key-Name Log Redaction Scope (`logger.js`):** `sanitizeForLog()` redacts exact matched object keys (`SENSITIVE_KEY_PATTERN`) and Postgres connection-string credentials (`CONNECTION_STRING_PATTERN`), and does **not** detect or scrub arbitrary free-text PII or unmatched ABHA/mobile field names.
- **Non-Production Key Fallback & No Rotation (`env.js`, `keyVault.js`):** When `NODE_ENV !== 'production'` and `CHIP_KEY_ENCRYPTION_KEY` is unset or a placeholder, `env.js` derives a deterministic workspace-local fallback key (`sha256('chip-local-dev-' + REPO_ROOT)`). Production (`NODE_ENV=production`) fails closed (`null` -> `KEY_ENCRYPTION_KEY_MISSING`), and no automated key rotation or KMS integration exists.
- **In-Memory Session Stores:** M1 ABHA enrolment/login stores (`enrolmentSessionStore.js`, `userSessionStore.js`), operator sessions (`operatorAuth.js`), and parent OTP challenges (`parentAccountService.js`) reside in process-local in-memory `Map` objects; multi-instance hosting requires a shared store (e.g., Redis).
- **Retention Scheduling & Public TLS:** `npm run retention:cleanup` (or admin `POST /api/m3/retention/cleanup`) must be invoked by an OS cron/scheduler; external operation requires TLS reverse proxy routing separate `ABDM_BRIDGE_CALLBACK_URL` (`/api/v3/*`) and `ABDM_HIU_DATA_PUSH_URL` (`/api/m3/data-push`).

---

## 9. Security Remediation Roadmap (Pending Implementation & Regression Testing)

The following findings are documented for a dedicated follow-up engineering and regression-testing task (not implemented in this documentation pass):

1. **Authenticate External Senders on `/api/m3/data-push`:** Add gateway/sender authentication (e.g., callback JWT/mTLS/signed sender verification) instead of relying solely on `transactionId` lookup, `GRANTED` check, and payload decryption.
2. **Reject Missing or Invalid Consent Statuses:** Remove `'GRANTED'` fallback defaults in M2 `handleConsentNotify` and M3 `handleConsentOnFetch` and reject missing or unrecognized statuses.
3. **Reject Failed FHIR / Consent-Association Payloads Pre-Persistence:** Update `hiuService.js` acceptance logic so records failing consent-association or FHIR validation (per acceptance policy) are rejected before `insertReceivedRecord` rather than persisted with `fhir_valid = FALSE`.
4. **Require Transfer Checksum & Verify ABDM Contract:** Reject `/api/m3/data-push` entries missing `entry.checksum` instead of defaulting `checksumVerified` to `true`, and verify the authoritative ABDM HIE-CM v3 checksum specification before changing from MD5.
5. **Block M2 User-Linking `on-init` Without OTP Delivery:** Update `hipService.js` `handleUserLinkInit` so OTP-based linking does not acknowledge `/link/care-context/on-init` to ABDM when `otpDeliveryFn` is not configured or OTP dispatch fails.
