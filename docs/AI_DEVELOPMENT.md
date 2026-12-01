# CHIP — AI-Assisted Development & Validation Record

This document records the AI tooling, official ABDM documentation integration, validation workflow, and manual engineering decisions used to build and harden **CHIP**.

---

## 1. AI Tools & Official ABDM Knowledge Sources

- **AI Coding Environment:** Antigravity IDE / coding agent used for multi-milestone implementation, security auditing, test authoring, and documentation synchronization.
- **Official ABDM Docs MCP Server:** Connected to `https://docs.abdm.gov.in/mcp` (`catalogue_version: 2026.09.16`) to query exact HIE-CM v3, ABHA v3, and NHPR v4 endpoint paths, headers, enums (`hiStatus`, `sessionStatus`, `curve25519`), and callback authenticity rules directly from NHA specifications rather than relying on model memory.
- **Official ABDM Milestone Skills:** Referenced NHA's published `abdm-gateway` and `abdm-m1`–`abdm-m4` skill specifications alongside NRCeS ABDM FHIR IG `v6.5.0` (`https://nrces.in/ndhm/fhir/r4/6.5.0/`).

*(Note: Individual chat prompt transcripts from early M1–M3 scaffolding outside the current corrective session are not stored in the repository and are marked not recorded.)*

---

## 2. Validation Process for AI-Generated Code

1. **Contract-First Verification:** Before editing ABDM integration logic, endpoints, headers, and enums were verified against `abdm-docs` MCP (`search` / `get` operations).
2. **Automated Testing:** Every module has unit and API integration tests under `backend/tests/*.test.js` (`node --test`) and `frontend/src/App.test.jsx` (`vitest`), plus live PostgreSQL 17 persistence tests.
3. **Static & Build Checks:** `npm run check` (`node --check` + `vite build`), `npm run db:check` (verifying all 23 tables), and `npm audit --workspaces` (0 CVEs).

---

## 3. Technical Issues Identified & Resolved Through Validation

- **M2 Multi-Record Fidelius Key Overwrite:** Corrected `handleHealthInfoRequest` to encrypt and push one ABDM page per record so each entry has a matching ephemeral X25519 keypair + nonce.
- **M2 Guardian vs. Child ABHA Policy Bug:** Replaced comparison against nonexistent `child.abha_address` with `child.guardian_abha_address` check matching M3.
- **M2 Delivery Status & Headers:** Fixed `statusResponses` reporting `DELIVERED` on failed push (`ERRORED`), removed `X-HIU-ID: hipId` on `on-discover`, and replaced static `'123456'` OTP with salted `scrypt` + atomic PostgreSQL `FOR UPDATE` consumption.
- **M3 Key-at-Rest, Data-Push Validation & Outbox Notify:** Added AES-256-GCM encryption for `ephemeral_private_key_pem`, separated FHIR validation (`ERRORED` on invalid bundles) from HTTP receipt, and separated `validated` state from ABDM notify outbox delivery.
- **Operator Auth Express Prefix Bug:** Caught by `security.test.js` when mounting `requireOperator` on `/api` intercepted `/api/v3/*` callbacks; fixed by scoping middleware to `/api/m1/enrol`, `/api/m1/auth`, `/api/m1/profile`, `/api/m1/guardians`, `/api/m2`, `/api/m3` (excluding `/api/m3/data-push`), and `/api/m4`.
