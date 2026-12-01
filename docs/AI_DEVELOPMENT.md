# CHIP — AI-Assisted Development & Validation Disclosure (`docs/AI_DEVELOPMENT.md`)

This document provides a factual disclosure of the AI tools, official documentation connections, review workflows, bugs resolved, and verification steps used during the hardening and completion of **CHIP**.

---

## 1. AI Tooling & Authoritative Connections

- **IDE & Agent Workflow:** **Antigravity IDE** coding agent used for codebase auditing, M1–M4 service/route refinement, PostgreSQL migration authoring, React UI sanitization, OpenAPI alignment, and automated test creation.
- **ABDM Documentation MCP (`abdm-docs`):** Connected to `https://docs.abdm.gov.in/mcp` (`catalogue_version: 2026.09.16`) to verify HIE-CM v3 and ABHA v3 endpoints, headers (`on-discover` `X-HIU-ID`), `hiStatus`/`sessionStatus` enums, canonical `"Curve25519"` parameter, Child ABHA `authMethods: ["child"]` & `BENEFIT_NAME` eligibility rules, M3 `on-status` scope, and NRCeS `DocumentBundle` profiles.
- **Official Guides & Standards Referenced:** NHA ABDM HIE-CM v3 portal (`docs.abdm.gov.in`), NRCeS ABDM FHIR Implementation Guide (`v6.5.0`, FHIR `4.0.1`), and HL7 FHIR R4.

### Historical Prompt & Authorship Note
- Early initial-scaffolding prompt transcripts from outside the current repository history are **not stored in the repository and are not reconstructed or fabricated here**.
- Git commit history (`54f7e13`, `5002e4f`, `222f8b9`, `9a83cc8`, `e4364bd`, `72eb754`, `86d1615`, `6d3d359`) reflects both developer-authored commits/adjustments (such as manual PostgreSQL/Git workflows and UX acceptance reviews including guardian-mandatory child registration and dropdown restoration) and verified AI-assisted corrective passes across Edits 1–3. Where exact line-by-line historical authorship prior to those passes cannot be established from workspace artifacts, it is left unattributed rather than guessed.

---

## 2. Review Process & Verified Technical Corrections

1. **Identity-Model Correction (Edit 1):** Replaced the earlier guardian-ABHA fallback approach with explicit 3-tier separation (`guardians` mobile-verified CHIP account, separate optional `guardians.abha_number`, and independent `children` primary patient records linked via `guardian_child_links` + FHIR `RelatedPerson`), added migration `008_edit1_child_identity_model.sql` with auditable remediation, and enforced `GUARDIAN_CHILD_ABHA_MISMATCH` across M1, M2, and M3.
2. **SMS OTP Delivery Honesty:** Updated `parentAccountService.js` so parent CHIP mobile OTP requests fail with `503 CHIP-SMS-DELIVERY-NOT-CONFIGURED` whenever no `otpDeliveryFn` SMS provider is wired, preventing false "OTP sent" messages.
3. **Callback, Encryption & Status Fixes:** Resolved M2/M3 `/v3` middleware collision, fixed `on-discover` `X-HIU-ID` header, added durable `outboundOutbox.js` + `ack_failed` (`502`), removed stale `/consent/request/on-status` reference in `m3CallbackRoutes.js`, fixed `AbdmApiError.httpStatus` propagation in `app.js`, and enforced `"Curve25519"` + AES-256-GCM key storage (`keyVault.js`).
4. **FHIR Date & Validator Bugs:** Caught and fixed `pg` JS `Date` serialization breaking `Patient.birthDate` via `formatFhirDate()` and added 5-level offline NRCeS `v6.5.0` validation + `RelatedPerson` reference checks in `bundleValidator.js`.
5. **Frontend Clinical UI Fixes:** Fixed `ProfessionalsView.jsx` lookup nesting, added wizard Back navigation in `FacilitiesView.jsx`, fixed `check-pill` `16×16` checkbox CSS in `styles.css`, restored the parent selector dropdown in `ProfileAndChildPanel.jsx`, removed unused helpers from `client.js`, and scrubbed exposed IDs, ABHA numbers, passwords, raw JSON, and diagnostic links.

---

## 3. Automated Validation Suites Executed

Every code correction was validated locally using:
- **Migrations & DB Health:** `npm run migrate` (`001`–`008`), `npm run db:check` (`26` tables present, `0` missing), `npm run retention:cleanup` (live PostgreSQL 17).
- **Syntax & Build:** `npm run check` (`node --check` on backend modules + Vite `8.4.0` production build).
- **Automated Tests (`npm test`):** Backend `node --test tests/*.test.js` (`foundation`, `abdmFoundation`, `m1`, `m2`, `m3`, `m4`, `priority1`, `priority2`, `security`, `edit1Identity`, `edit2Coverage`) using mocked HTTP handlers + live local PostgreSQL 17, and frontend `vitest run` (`App.test.jsx`) + interactive Playwright/Chromium visual inspection (`docs/evidence/ui-redesign/`).
