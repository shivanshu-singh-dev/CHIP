# CHIP — Known Issues, Limitations & External Dependencies (`docs/KNOWN_ISSUES.md`)

This document records the current genuine technical limitations, unimplemented features, and external dependencies of **CHIP** based on the implemented codebase. Previously resolved issues are no longer listed here.

---

## 1. Zero Live ABDM / NHPR Sandbox Verification
- **Status:** No live ABDM or NHPR sandbox requests have been executed; **no live sandbox evidence is supplied**.
- **Scope:** All external gateway, ABHA v3, HIP/HIU data-flow, and NHPR endpoints were verified against mocked HTTP handlers and real local PostgreSQL 17 persistence.
- **Dependency:** Requires WombTo18 sandbox `ABDM_CLIENT_ID`, `ABDM_CLIENT_SECRET`, `ABDM_HIP_ID`, `ABDM_HFR_ID`, `ABDM_HIU_ID`, `ABDM_BRIDGE_ID`, and approved test fixtures.

---

## 2. Parent Account & M2 User-Linking SMS OTP Delivery Unimplemented
- **Parent CHIP Account (`parentAccountService.js`):** Mobile OTP registration, login, and recovery reject requests with `503 CHIP-SMS-DELIVERY-NOT-CONFIGURED` whenever no external SMS gateway (`otpDeliveryFn`) is wired, preventing false "OTP sent" confirmations.
- **M2 User-Initiated Care Context Linking (`hipService.js`):** OTP generation, `scrypt` hashing, expiry, and attempt limits are implemented locally, but live SMS delivery requires connecting an authorised clinic SMS provider into `otpDeliveryFn`.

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

## 8. Production Operations & Infrastructure Prerequisites
- **In-Memory Session Stores:** M1 ABHA enrolment/login stores (`enrolmentSessionStore.js`, `userSessionStore.js`) and parent OTP challenges are process-local in-memory Maps; multi-instance hosting requires migrating them to a shared store (e.g., Redis).
- **Retention Scheduling:** `npm run retention:cleanup` (or admin `POST /api/m3/retention/cleanup`) must be invoked by an OS cron/scheduler in deployment.
- **Public HTTPS & JWT Keys:** Live external mode requires a TLS reverse proxy routing separate `ABDM_BRIDGE_CALLBACK_URL` (`/api/v3/*`) and `ABDM_HIU_DATA_PUSH_URL` (`/api/m3/data-push`), plus NHA-issued callback JWT/JWKS keys (`ABDM_CALLBACK_JWT_*`).
