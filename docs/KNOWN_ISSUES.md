# CHIP — Known Issues, Limitations & Pending Integrations

---

## 1. Audit Issues Resolved in Corrective Phase

- **M2 Delivery Status (`hipService.js`):** Fixed `statusResponses` so failed data-push pages report `hiStatus: 'ERRORED'` and `sessionStatus: 'FAILED'` instead of `'DELIVERED'`.
- **M2 `on-discover` Header (`hipService.js` / `m2CallbackRoutes.js`):** Stopped sending `config.abdm.hipId` as `X-HIU-ID`; echoes caller `X-HIU-ID` when provided.
- **M2 User-Linking OTP (`hipService.js` / `hipRepository.js`):** Replaced static `'123456'` with `crypto.randomInt` generation, salted `scrypt` hash, 10-minute expiry, 5-attempt lockout, and atomic `FOR UPDATE` single-use consumption.
- **M2 Callback Idempotency (`m2CallbackRoutes.js`):** Removed `req.body?.transactionId` fallback and added malformed `requestId` rejection (`400`).
- **M3 Key-at-Rest Protection (`keyVault.js` / `hiuService.js`):** Encrypted `ephemeral_private_key_pem` with AES-256-GCM (`CHIP_KEY_ENCRYPTION_KEY`) and erased it after successful validation.
- **M3 Data-Push & Notify State (`hiuService.js`):** Separated FHIR validation (`hiStatus: 'ERRORED'` on invalid/unsupported bundles) from HTTP receipt, and separated `validated` state from ABDM notify outbox delivery (`notify_status`, `retryReceiptNotification`).
- **M3 Retention Cleanup (`hiuRepository.js` / `hiuService.js`):** Added idempotent `cleanupExpiredHealthInformation()` for records past `data_erase_at`.
- **Callback Correlation (`m2CallbackRoutes.js` / `m3CallbackRoutes.js`):** Enforced outbound `response.requestId` matching on answer callbacks.
- **M4 Frontend & OpenAPI (`M4RegistryPanel.jsx`, `openapi.js`):** Added HPR registration, 4-step HFR onboarding, and local professional-facility association UI; updated OpenAPI to M1–M4.
- **FHIR Validator (`bundleValidator.js`):** Added resource profile URL checks, ISO-8601 dateTime checks, enum checks, and explicit `validationLevels` reporting.
- **Operator Auth (`operatorAuth.js`, `operatorAuthRoutes.js`, `app.js`):** Added `scrypt`-hashed operator login with `HttpOnly` signed session cookie and rate limiting on `/api/m1/*`–`/api/m4/*`.

---

## 2. Remaining Prototype Limitations & Deferred Scope

- **No Live Sandbox Execution:** All ABDM/NHPR calls are verified locally with mocks only.
- **FHIR IG Terminology Server:** `bundleValidator.js` performs structural, profile-URL, cardinality, and core SNOMED CT checks (`validationLevels.fullIgConformance: false`), not full offline HL7 IG / ValueSet server validation.
- **M2 User-Linking SMS Delivery:** OTP generation is decoupled via `otpDeliveryFn`; no SMS gateway is integrated.
- **M1 Deferred Flows:** Find ABHA by mobile, Scan & Share, Forgot ABHA, biometric/demographic auth, and Child ABHA (`authMethods: ["child"]` returns `403`).
- **Production Infrastructure Future Work:** Redis-backed shared session store, automated cron scheduler for retention cleanup, cryptographic gateway JWT verification (once NHA publishes JWKS/onboarding keys), and TLS reverse proxy.
- **Visual Demo Artifacts:** `docs/evidence/local-demo/` screenshots/recording have not yet been captured in a live browser session.

---

## 3. External Dependencies (Pending WombTo18 / NHA)

1. `ABDM_CLIENT_ID` & `ABDM_CLIENT_SECRET`
2. `ABDM_INTEGRATOR_TYPE` (`private` vs `government` for final `abha-enrollment` consent text)
3. NHA Child ABHA approval (`ABDM_CHILD_ABHA_ENABLED`, `ABDM_BENEFIT_NAME`)
4. `ABDM_HIP_ID`, `ABDM_HFR_ID`, `ABDM_HIU_ID`, `ABDM_BRIDGE_ID`
5. Public HTTPS `ABDM_BRIDGE_CALLBACK_URL` and `ABDM_HIU_DATA_PUSH_URL` (`ABDM_REQUIRE_PUBLIC_HTTPS=true`)
6. Approved sandbox test identities (ABHA, HPID, HFR facilities) & external PHR/HIP/HIU test partners
7. GitHub repository push authorization (held locally per workspace policy)
