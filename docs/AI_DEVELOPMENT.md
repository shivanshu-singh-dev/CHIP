# CHIP — AI-Assisted Development & Validation Record

This document records the verifiable AI tools, official documentation connections, manual corrections, and test/build checks used to develop and harden **CHIP**.

---

## 1. AI Tools & Authoritative Documentation Sources

- **AI Coding Environment:** Antigravity IDE / agentic workflow used to inspect existing source code, reconcile ABDM API contracts, implement Priority 1 security/reliability fixes, sanitize the React clinical UI, extend internal FHIR validation, update documentation, and verify automated tests.
- **Official ABDM Docs MCP Server (`abdm-docs`):** Connected to `https://docs.abdm.gov.in/mcp` (`catalogue_version: 2026.09.16`) to verify exact HTTP paths, headers (`on-discover` `X-HIU-ID`), `hiStatus`/`sessionStatus` enums, canonical `"Curve25519"` parameter, `hiecm.concept.callback-authenticity`, Child ABHA eligibility (`authMethods: ["child"]`, `BENEFIT_NAME`), M3 `on-status` scope, and NRCeS `DocumentBundle`/`ImmunizationRecord`/`WellnessRecord`/`OPConsultRecord` StructureDefinitions.
- **Published Standards Checked:** ABDM Milestone guides (`abdm-m1`, `abdm-gateway`), NRCeS ABDM FHIR Implementation Guide (`v6.5.0`, FHIR `4.0.1`, `https://nrces.in/ndhm/fhir/r4/6.5.0/`), and HL7 FHIR R4 (`https://hl7.org/fhir/R4/`).

*(Early scaffolding prompt logs outside workspace files are not stored in the repository and are not fabricated here.)*

---

## 2. How AI-Generated Code Was Validated & Corrected

1. **Automated Unit & Live PostgreSQL Integration Suites:**
   - Backend suite (`node --test tests/*.test.js` across `foundation.test.js`, `m1.test.js`, `m2.test.js`, `m3.test.js`, `m4.test.js`, `priority1.test.js`, `priority2.test.js`, `security.test.js`, `edit1Identity.test.js`, `edit2Coverage.test.js`) exercised against mocked external ABDM handlers (`fetchImpl`) and a real local Windows PostgreSQL 17 instance (`chip` database).
   - Frontend suite (`vitest run` in `frontend/src/App.test.jsx`) asserting clinical rendering, AuthGate setup flow, parent mobile sign-in without Aadhaar, independent child registration, and strict absence of IDs, passwords, tokens, and technical/milestone jargon across all 7 UI views and modals.
2. **Database & Housekeeping Verification:** `npm run migrate` (8 migrations: `001`–`008`), `npm run db:check` (all `26` tables present, `0` missing), and `npm run retention:cleanup` (idempotent erasure + `retention_cleanup_runs` persistence).
3. **Static & Build Checks:** `npm run check` (`node --check` across backend files + `vite build` production bundle) and live Chromium/webview UI inspection via browser verification.

---

## 3. Real Technical Bugs Identified & Manually/Agentically Fixed

- **Priority 1 Callback & Outbox Bugs:** Corrected `m2CallbackRoutes.js` `/v3` middleware stealing `/api/v3/hiu/*` callbacks, fixed `on-discover` sending caller `X-HIU-ID` instead of `X-HIP-ID`, replaced `.catch(() => null)` ack swallowing with `outboundOutbox.js` + `ack_failed` (`502`), enforced `"Curve25519"` and fail-closed `CHIP_KEY_ENCRYPTION_KEY`, added `migratePlaintextEphemeralKeys`, isolated all 8 M3 `handleDataPush` stages, and added anti-IDOR `created_by_operator_id` row scoping.
- **Latent `Patient.birthDate` Date-Object Bug Caught by FHIR Validator:** Running the upgraded NRCeS `v6.5.0` validator against live PostgreSQL tests caught `bundleBuilders.js` calling `String(child.date_of_birth).slice(0, 10)` on `pg` JS `Date` instances (producing invalid `"Sat May 14"` strings). Added `formatFhirDate()` to normalize `Date` objects cleanly to `YYYY-MM-DD`.
- **UI Sanitization & Lookup Bug:** Fixed `ProfessionalsView.jsx` reading top-level `lookupResult.name` instead of `lookupResult.profile`, added Back navigation in `FacilitiesView.jsx` onboarding wizard, and scrubbed all leaked IDs, Login IDs, ABHA addresses, FHIR JSON modals, and Settings diagnostics across the React UI.
