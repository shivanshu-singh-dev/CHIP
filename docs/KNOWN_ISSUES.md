# CHIP — Known Issues, Limitations & Pending Integrations

---

## 1. Defects Resolved Across Priority 1 & Priority 2

- **M2/M3 Callback Isolation & Authenticity (`callbackAuth.js`, `m2CallbackRoutes.js`, `m3CallbackRoutes.js`):** Scoped M2 middleware away from `/api/v3/hiu/*`; enforced Bearer presence + optional RSA/ECDSA JWT & JWKS verification, facility header checks, strict `requestId` correlation (`response.requestId` / `REQUEST-ID`, no `transactionId` fallback), and `ack_failed` (`502`) tracking on failed mandatory acknowledgements.
- **M2 Delivery, `on-discover` & Outbox Reliability (`hipService.js`, `outboundOutbox.js`):** Fixed `on-discover` headers (`X-HIU-ID`, no `X-HIP-ID`), `matchedBy` enums, paged `DELIVERED`/`ERRORED` + timeout reporting, `retryHealthInfoNotification`, CSPRNG `scrypt`-hashed single-use linking OTP, and removed `.catch(() => null)` ack swallowing.
- **M3 Security, Curve & 8-Stage Processing (`hiuService.js`, `hiuRepository.js`, `keyVault.js`):** Standardized `"Curve25519"`, split `consent_expiry` and `data_erase_at`, failed closed on invalid `CHIP_KEY_ENCRYPTION_KEY`, added `migratePlaintextEphemeralKeys`, isolated all 8 `handleDataPush` stages, protected active/failed transfers during retention cleanup, and added `retention_cleanup_runs` + `npm run retention:cleanup`.
- **FHIR Builder `Date` Bug & Validator Upgrade (`bundleBuilders.js`, `bundleValidator.js`):** Fixed `pg` JS `Date` serialization of `Patient.birthDate` into `YYYY-MM-DD`, and upgraded validation across 5 explicit levels against NRCeS `v6.5.0` StructureDefinitions, extensions, cardinalities, Composition constraints, and core terminologies (`fullIgConformance: false`).
- **Operator Auth, RBAC & Anti-IDOR (`operatorAuth.js`, M1–M4 Services/Routes):** Enforced `admin | clinician | staff | operator` roles, Bearer revocation on logout, production `CHIP_SESSION_SECRET` guard, `created_by_operator_id` row scoping, and admin guards on retention cleanup and bridge links.
- **Clean Healthcare Application UI (`frontend/src/`):** Removed all internal/database/ABHA/HPID/HFR/transaction/login IDs, raw FHIR JSON views, developer diagnostics, Bridge/retention admin forms, and milestone/technical terminology from user-facing pages; added patient search/details, facility wizard Back/Next navigation + profile viewer, and ordinary Settings tabs.
- **M3 Data-Receipt Separation & OpenAPI (`validation.js`, `env.js`, `openapi.js`):** Enforced separate `ABDM_HIU_DATA_PUSH_URL` vs `ABDM_BRIDGE_CALLBACK_URL`, forbade credentials in URLs, enforced HTTPS/non-private hosts in `ABDM_INTEGRATION_MODE=external`, and added Operator Auth, M2 retry, `HPR masters`, and `HFR deduplicate` docs in Swagger.

---

## 2. Genuine Remaining Limitations & Unresolved Scope

- **No Live Sandbox Execution:** All external ABDM/NHPR gateway endpoints are verified locally against mocked HTTP handlers and real local PostgreSQL 17 persistence; live end-to-end sandbox transactions have not yet been executed.
- **External FHIR IG Terminology Server (`fullIgConformance: false`):** Local validation (`bundleValidator.js`) enforces structural, profile canonical URL, cardinality, extension, Composition, reference, and core SNOMED/LOINC/CVX/UCUM checks offline, rather than invoking the external Java HL7 FHIR IG Validator or full ValueSet terminology server.
- **M2 User-Linking SMS Delivery Hook:** OTP generation, hashing, expiry, and verification are complete and decoupled via `otpDeliveryFn`; an external clinic SMS provider has not yet been connected.
- **M1 Deferred Flows:** Find ABHA by mobile, Scan & Share, Forgot ABHA, biometric/demographic auth, and Child ABHA creation/listing (`403 CHIP-CHILD-ABHA-UNAVAILABLE` unless `ABDM_INTEGRATOR_TYPE=government` and `ABDM_BENEFIT_NAME` are approved by NHA) remain unavailable/deferred without NHA approval.
- **M1 Parent Account SMS Delivery Hook:** Parent CHIP registration/login/recovery OTP challenges are hashed in-memory with a 5-minute TTL and decoupled via `otpDeliveryFn`; an external SMS gateway is not yet connected for live parent SMS delivery.
- **Production Operations Still Required Before Live Deployment:** Redis-backed shared session store (replacing single-instance in-memory session maps), scheduled OS/cron invocation of `npm run retention:cleanup`, NHA-issued callback JWT/JWKS keys configured in `.env`, and a public TLS reverse proxy forwarding `/api/v3/*` and `/api/m3/data-push`.
- **Demonstration Video Recording:** Interactive live recordings against external ABDM sandbox peers are unavailable locally; clean synthetic screenshots across all 7 application pages (`docs/evidence/ui-redesign/`) and a local walkthrough outline are provided instead.

---

## 3. External Dependencies (Pending WombTo18 / NHA)

1. `ABDM_CLIENT_ID` & `ABDM_CLIENT_SECRET`
2. `ABDM_INTEGRATOR_TYPE` (`private` vs `government` for final `abha-enrollment` consent text)
3. NHA Child ABHA approval (`ABDM_CHILD_ABHA_ENABLED`, `ABDM_BENEFIT_NAME`)
4. `ABDM_HIP_ID`, `ABDM_HFR_ID`, `ABDM_HIU_ID`, `ABDM_BRIDGE_ID`
5. Public HTTPS reverse proxy (`ABDM_BRIDGE_CALLBACK_URL` and `ABDM_HIU_DATA_PUSH_URL` with `ABDM_INTEGRATION_MODE=external`)
6. Optional NHA onboarding callback JWT verification public key / JWKS URL (`ABDM_CALLBACK_JWT_*`)
7. Approved synthetic sandbox test accounts and external HIP/HIU/PHR sandbox peers
