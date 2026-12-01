# CHIP — Authoritative References (`docs/REFERENCES.md`)

This document tracks the authoritative references, observed versions, and source conflict resolutions used across **CHIP**. Update this file whenever documentation versions, external URLs, or project requirements change.

Last verified: **2026-12-01**

---

## 1. Project Requirements & Governance

| Source | Status / Version | Purpose in CHIP |
| :--- | :--- | :--- |
| User Project System Instructions & M1 Scope | Active (2026-11-27) | Persistent rules in [AGENTS.md](../AGENTS.md); M1 approved for Aadhaar OTP enrolment, Aadhaar OTP & Mobile OTP login, Parent/Guardian fallback strategy, native Windows PostgreSQL, and deferred optional list. |
| Assessment & WombTo18 External Dependencies | Pending confirmation from WombTo18 | Sandbox credentials, integrator classification (private vs. government for consent wording), and Child ABHA (`BENEFIT_NAME` / NHA approval) are unconfirmed and tracked as external dependencies. |

---

## 2. ABDM Documentation & AI Developer Tooling

| Source | URL | Observed Version / Details | Purpose in CHIP |
| :--- | :--- | :--- | :--- |
| ABDM Developer Portal — HIE-CM v3 | https://docs.abdm.gov.in/docs/hiecm/v3/ | Catalogue `2026.09.16` (built `2026-09-16`), HTTP 200 | Primary authoritative guide for HIE-CM v3 architecture, gateway sessions, encryption, callbacks, and onboarding. |
| ABDM Build with AI Guide | https://docs.abdm.gov.in/docs/hiecm/v3/getting-started/build-with-ai | Last updated `2026-10-24`; Markdown available via `/index.md` | Defines official Docs MCP server, agent setup prompt (`/agent-setup/prompt.md`), and milestone skills. |
| ABDM Milestone Overviews (M1–M4) | https://docs.abdm.gov.in/docs/hiecm/v3/milestones/m1<br>https://docs.abdm.gov.in/docs/hiecm/v3/milestones/m2<br>https://docs.abdm.gov.in/docs/hiecm/v3/milestones/m3<br>https://docs.abdm.gov.in/docs/hiecm/v3/milestones/m4 | Live HTTP 200 (also accessible as `/index.md`) | Defines required and optional flows across Identity (M1), HIP (M2), HIU (M3), and HPR/HFR (M4), including `abha-enrollment` v1.4 consent text and Child ABHA restrictions. |
| ABDM HIE-CM v3 Gateway & M1 API References | https://docs.abdm.gov.in/docs/hiecm/v3/api<br>https://docs.abdm.gov.in/docs/hiecm/v3/api/gateway<br>https://docs.abdm.gov.in/docs/hiecm/v3/api/m1<br>https://docs.abdm.gov.in/docs/hiecm/v3/api/m1/errors<br>https://docs.abdm.gov.in/docs/hiecm/v3/concepts/gateway<br>https://docs.abdm.gov.in/docs/hiecm/v3/concepts/encryption<br>https://docs.abdm.gov.in/docs/hiecm/v3/reference/authentication<br>https://docs.abdm.gov.in/docs/hiecm/v3/troubleshooting/everything-returns-401 | Live HTTP 200; M1 index at `.../api/m1/llms.txt`; Gateway index at `.../api/gateway/llms.txt` | Exact HTTP methods, paths, hosts (`dev.abdm.gov.in` gateway vs `abhasbx.abdm.gov.in` ABHA sandbox), headers (`REQUEST-ID`, `TIMESTAMP`, `X-CM-ID`, `X-token`, `T-token`, `R-token`, `BENEFIT_NAME`), RSA-OAEP SHA-1 encryption rules, auth failure handling, schemas, and error codes. |
| ABDM Official M1 & Gateway Skills | https://docs.abdm.gov.in/skills/abdm-m1.tar.gz<br>https://docs.abdm.gov.in/skills/abdm-gateway/ | Catalogue `2026.09.16` (installed locally in `.agents/skills/abdm-m1/` and `.agents/skills/abdm-gateway/`) | Official M1 (`SKILL.md`, `references/foundations.md`, `references/functionalities/*.md`, `references/errors.md`) and Gateway (`SKILL.md`, `references/scaffold.md`, `integrate.md`, `debug.md`) guides used for M1 design and verification. |
| ABDM Sandbox Onboarding Guide | https://docs.abdm.gov.in/docs/hiecm/v3/getting-started/sandbox | Live HTTP 200 | Sandbox registration stages, client ID/secret issuance, and bridge callback requirements. |
| ABDM Docs MCP Server | https://docs.abdm.gov.in/mcp | Verified live via JSON-RPC `initialize` (Streamable HTTP `2025-03-26`); configured locally in `.agents/mcp_config.json` (`serverUrl`) | Live documentation lookup, request/FHIR validation, and error decoding; global `~/.gemini/config/mcp_config.json` left untouched. |
| Antigravity MCP Documentation | https://antigravity.google/docs/mcp.md | Live HTTP 200 | Verified workspace `.agents/mcp_config.json` path and `serverUrl` Streamable HTTP schema. |
| ABDM Official Agent Skills Index | https://docs.abdm.gov.in/skills/index.json | Catalogue `2026.09.16` | Verified skill manifests; only `abdm-m1` and `abdm-gateway` installed in `.agents/skills/` (other skills deferred). |
| PostgreSQL for Windows (Official Downloads) | https://www.postgresql.org/download/windows/<br>Package `PostgreSQL.PostgreSQL.17` (`winget`) | PostgreSQL `17.12-2` (`2026-11-19`), PostgreSQL Global Development Group | Official Windows native installer reference documented in [DATABASE_SETUP.md](./DATABASE_SETUP.md). |
| NHA Developer Sandbox | https://sandbox.nha.gov.in/ (redirected from https://sandbox.abdm.gov.in/) | Live HTTP 200 | Sandbox portal for credentials, bridge registration, and live sandbox testing. |

---

## 3. FHIR & Health Data Standards

| Source | URL | Observed Version / Details | Purpose in CHIP |
| :--- | :--- | :--- | :--- |
| NRCeS FHIR Implementation Guide for ABDM | https://nrces.in/ndhm/fhir/r4/6.5.0/<br>Root alias: https://nrces.in/ndhm/fhir/r4/ | **v6.5.0 (Release)**, draft/published date `2025-05-08`, Package ID `ndhm.in#6.5.0`, Official URL `https://nrces.in/ndhm/fhir/r4/ImplementationGuide/ndhm.in`, FHIR `4.0.1` | Authoritative ABDM FHIR profiles, extensions, ValueSets, CodeSystems, examples, and bundle conformance rules for M2/M3. |
| NRCeS IG Version History | https://nrces.in/ndhm/fhir/r4/history.html | Lists `6.5.0` (`2025-05-08`, `current: true`, `status: release`) | Confirms published release status vs CI-build entries. |
| HL7 FHIR R4 Core Specification | https://hl7.org/fhir/R4/ | **FHIR v4.0.1** (HTTP 200) | Base FHIR R4 resource definitions, Bundle referencing (`urn:uuid`), and data types underlying NRCeS profiles. |

---

## 4. Observed Discrepancies & Resolutions

1. **ABDM Docs Mirror (`abdm-docs.dev.eka.care` vs `docs.abdm.gov.in`):**
   - Requests to `https://abdm-docs.dev.eka.care/docs/hiecm/v3/...` failed DNS resolution (`getaddrinfo failed`) on 2026-11-27.
   - **Resolution:** Use the official NHA developer portal `https://docs.abdm.gov.in/docs/hiecm/v3/...` as the active equivalent until/unless the assessment specifies otherwise.

2. **ABDM Sandbox URL Redirect:**
   - `https://sandbox.abdm.gov.in/` resolves via redirect to `https://sandbox.nha.gov.in/` ("NHA Developer Sandbox").
   - **Resolution:** Reference `https://sandbox.nha.gov.in/` alongside `https://sandbox.abdm.gov.in/`.

3. **NRCeS FHIR IG `package-list.json` vs Published Site (`v6.0.0` vs `v6.5.0`):**
   - `https://nrces.in/ndhm/fhir/r4/package-list.json` currently stops at `6.0.0` (`2024-01-24`, `current: true`), whereas `https://nrces.in/ndhm/fhir/r4/`, `https://nrces.in/ndhm/fhir/r4/6.5.0/`, `downloads.html`, and `history.html` (`pageJSON`) publish **v6.5.0 (`2025-05-08`)** as the active release.
   - **Resolution:** Target **NRCeS ABDM FHIR IG v6.5.0** (`https://nrces.in/ndhm/fhir/r4/6.5.0/`) and verify any `ndhm.in` NPM package download directly from `downloads.html` before FHIR validator setup.

4. **M1 `BENEFIT_NAME` vs `Benefit-Name` Header Naming in Official Docs:**
   - The `Create Child ABHA` (`m1-child-abha`) and `Create ABHA - verify Aadhaar OTP` (`m1-create-abha-aadhaar-otp`) pages list `Benefit-Name` in prose/header tables while their `curl` examples and `abdm-m1` `foundations.md` use `BENEFIT_NAME`.
   - **Resolution:** Treat as unresolved until Child ABHA / Benefit Program access and exact sandbox header acceptance are confirmed with the user and verified against sandbox.

5. **M1 `abdm-m1` Skill Mandatory Set vs Approved CHIP M1 Scope:**
   - The official `abdm-m1` skill marks *Find ABHA by mobile* (`VRFY_ABHA_301`–`308`), *ABHA address login* (`VRFY_ABHA_102`, `202`), *ABHA number login* (`VRFY_ABHA_101`, `201`), *Aadhaar OTP login* (`VRFY_ABHA_401`–`405`), and *Scan and Share* (`SHARE_PATIENT_PROFILE_701`–`702`) as mandatory NHA certification cases.
   - **Resolution:** Per approved project scope, CHIP M1 implements **Aadhaar OTP enrolment**, **Aadhaar OTP login**, and **Mobile OTP login** (using the Parent/Guardian ABHA fallback until Child ABHA eligibility is confirmed), while keeping *Find ABHA by mobile*, *Scan and Share*, and other optional operations in the separate deferred list.

6. **Antigravity Workspace MCP Schema (`serverUrl` vs `url`):**
   - Bundled `agy-customizations/docs/mcp_servers.md` documented `url` (marking `serverUrl` legacy) and omitted workspace `.agents/mcp_config.json`, whereas current live documentation (`https://antigravity.google/docs/mcp.md`) explicitly specifies `<workspace>/.agents/mcp_config.json` and `serverUrl` (with `url` also accepted).
   - **Resolution:** Used `S:\CHIP\.agents\mcp_config.json` with `"serverUrl": "https://docs.abdm.gov.in/mcp"`.

7. **Consent Language Dependence on Integrator Classification:**
   - `abdm-m1` (`create-abha-aadhaar-otp.md`, `CRT_ABHA_102`) states that private entities omit the word `"government"` from the facility consent language declarations, whereas government entities show it as written; `enrol/byAadhaar` uses `consent.code: "abha-enrollment"` and `consent.version: "1.4"`.
   - **Resolution:** Consent variant selection remains unfinalised until WombTo18 confirms private vs. government integrator classification.

8. **M2 HIP Onboarding & FHIR Scope (`abdm-m2`, `abdm-fhir`, `ndhm.in#6.5.0`):**
   - Verified `https://docs.abdm.gov.in/docs/hiecm/v3/milestones/m2/index.md`, `https://docs.abdm.gov.in/docs/hiecm/v3/api/m2/llms.txt`, `https://docs.abdm.gov.in/skills/abdm-m2.tar.gz`, and `https://docs.abdm.gov.in/skills/abdm-fhir/SKILL.md` on 2026-11-30.
   - Core M2 FHIR scope implements `ImmunizationRecord` (`41000179103`), `WellnessRecord`, and `OPConsultRecord` (`371530004`) against `https://nrces.in/ndhm/fhir/r4/6.5.0/` (`DocumentBundle` + `Composition` + internal `urn:uuid:` references).
   - Live ABDM M2 sandbox calls require an HFR Facility ID (`ABDM_HIP_ID`) mapped to `clientId` and a public HTTPS callback URL (`ABDM_BRIDGE_CALLBACK_URL`); until WombTo18 provides those, M2 is verified locally via unit/mocked HTTP tests and live PostgreSQL persistence tests.

9. **M3 HIU Consent & Data Exchange (`abdm-m3`):**
   - Verified `https://docs.abdm.gov.in/docs/hiecm/v3/api/m3/llms.txt`, `https://docs.abdm.gov.in/skills/abdm-m3.tar.gz`, and all 12 M3 endpoint/callback markdown specs on 2026-11-30.
   - Implements HIU consent request initiation (`/api/hiecm/consent/v3/request/init`), `GRANTED`/`DENIED`/`REVOKED`/`EXPIRED` notification & acknowledgement (`/api/hiecm/consent/v3/request/hiu/on-notify`), multi-artefact storage, artefact fetch (`/api/hiecm/consent/v3/fetch`), health-information request (`/api/hiecm/data-flow/v3/health-information/request`), separate `dataPushUrl` receipt with Curve25519+HKDF-SHA256+AES-256-GCM decryption & NRCeS FHIR R4 validation, and receipt notification (`/api/hiecm/data-flow/v3/health-information/notify`).
   - Live ABDM M3 sandbox calls remain pending until WombTo18 provides NHPR/HIU registration (`ABDM_HIU_ID`), sandbox credentials, and a public HTTPS callback/dataPush URL.

10. **M4 HPR & HFR Registry Integration (`abdm-m4`, NHPR `/v4/int`):**
   - Verified `https://docs.abdm.gov.in/docs/hiecm/v3/milestones/m4/index.md`, `https://docs.abdm.gov.in/docs/hiecm/v3/api/m4/llms.txt`, and `https://docs.abdm.gov.in/skills/abdm-m4.tar.gz` on 2026-11-30.
   - Implements HP-ID external Aadhaar link redirect (5-min TTL, bare-boolean `/aadhaar/isAuthenticated` check), `RSA/ECB/PKCS1Padding` mobile encryption (`/api/v1/auth/cert`), returning password login, HPR registration & lookup (`Doctor`, `Nurse`, `Pharmacist`), 4-step HFR facility onboarding (`basic` → `additional` → `detailed` → `submit`), professional-facility association, and Facility-to-Bridge linkage (`/v1/bridges/MutipleHRPAddUpdateServices`).
   - Note: `abdm-m4/references/test-matrix.md` references `v15SearchFacilitiesFuzzyPost` with no matching path; CHIP uses documented `POST /FacilityManagement/v1.5/facility/search` and `POST /v1.0/facility/search-facilities`.
   - Live NHPR sandbox testing remains pending until WombTo18 provides sandbox credentials, `ABDM_BRIDGE_ID`, and approved synthetic professional/facility test identities.

11. **ABHA Address Creation Response Shape (`enrol/abha-address`):**
   - `08-m1-post-v3-enrollment-enrol-abha-address-create-abha-aadhaar-otp` lists `txnId`, `abhaAddress`, `preferred` in its schema bullet list, whereas its 200 example response and `abdm-m1` skill exit condition show `txnId`, `healthIdNumber`, `preferredAbhaAddress`.
   - **Resolution:** CHIP parses both `preferredAbhaAddress || abhaAddress` and `healthIdNumber || ABHANumber` defensively.

12. **Gateway Callback Authenticity, Fidelius Curve & `on-discover` Headers (`2026.09.16` MCP Verification):**
   - Verified via `abdm-docs` MCP (`hiecm.concept.callback-authenticity`, `shared.concept.fidelius-ecdh-interop`, `m2_post_user_initiated_linking_v3_patient_care_context_on_8c9340`, and `fhir:DocumentBundle` / `ImmunizationRecord` / `WellnessRecord` / `OPConsultRecord`).
   - Confirmed `on-discover` sends `X-HIU-ID` (never `X-HIP-ID`), Fidelius `curve` is `"Curve25519"`, and gateway JWT signing keys are shared out-of-band during NHA onboarding (`ABDM_CALLBACK_JWT_PUBLIC_KEY` / `ABDM_CALLBACK_JWKS_URL`) rather than an unpublished gateway endpoint.
