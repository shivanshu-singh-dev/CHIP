# CHIP — Authoritative Technical References (`docs/REFERENCES.md`)

This document tracks the public ABDM, NHPR, FHIR, and infrastructure specifications consulted during the design and verification of **CHIP**.

Last verified: **2026-12-01**

---

## 1. ABDM HIE-CM v3 & NHPR Specifications

| Source | Official URL | Observed Version / Details | Purpose in CHIP |
| :--- | :--- | :--- | :--- |
| **ABDM Developer Portal — HIE-CM v3** | https://docs.abdm.gov.in/docs/hiecm/v3/ | Catalogue `2026.09.16` | Primary reference for HIE-CM v3 architecture, gateway sessions, RSA/Fidelius encryption, callbacks, and sandbox onboarding. |
| **ABDM Build with AI & MCP Server** | https://docs.abdm.gov.in/docs/hiecm/v3/getting-started/build-with-ai<br>https://docs.abdm.gov.in/mcp | MCP Catalogue `2026.09.16` | Official ABDM Docs MCP server and milestone specifications used to verify endpoint contracts and error codes. |
| **ABDM Milestone Guides (M1–M4)** | https://docs.abdm.gov.in/docs/hiecm/v3/milestones/m1<br>https://docs.abdm.gov.in/docs/hiecm/v3/milestones/m2<br>https://docs.abdm.gov.in/docs/hiecm/v3/milestones/m3<br>https://docs.abdm.gov.in/docs/hiecm/v3/milestones/m4 | HIE-CM v3 | Mandatory/optional workflows across ABHA Identity (M1), HIP (M2), HIU (M3), and HPR/HFR (M4), including `abha-enrollment` `v1.4` consent text and Child ABHA NHA eligibility rules. |
| **ABDM Gateway & M1–M4 API Docs** | https://docs.abdm.gov.in/docs/hiecm/v3/api<br>https://docs.abdm.gov.in/docs/hiecm/v3/api/gateway<br>https://docs.abdm.gov.in/docs/hiecm/v3/api/m1<br>https://docs.abdm.gov.in/docs/hiecm/v3/concepts/gateway<br>https://docs.abdm.gov.in/docs/hiecm/v3/concepts/encryption | HIE-CM v3 / NHPR `/v4/int` | HTTP methods, hosts (`dev.abdm.gov.in`, `abhasbx.abdm.gov.in`, `apihspsbx.abdm.gov.in`), required headers (`REQUEST-ID`, `TIMESTAMP`, `X-CM-ID`, `X-HIP-ID`, `X-HIU-ID`, `X-token`), RSA-OAEP SHA-1 / PKCS#1 encryption, and callback verification concepts. |
| **NHA Developer Sandbox** | https://sandbox.nha.gov.in/ (redirected from https://sandbox.abdm.gov.in/) | Official NHA Sandbox | Sandbox onboarding portal for client credentials and Bridge configuration (not yet executed against live sandbox). |

---

## 2. FHIR & Health Data Standards

| Source | Official URL | Observed Version / Details | Purpose in CHIP |
| :--- | :--- | :--- | :--- |
| **NRCeS FHIR IG for ABDM** | https://nrces.in/ndhm/fhir/r4/6.5.0/ | **v6.5.0** (`2025-05-08`), Package `ndhm.in#6.5.0`, FHIR `4.0.1` | Official Indian profiles for `DocumentBundle`, `ImmunizationRecord`, `WellnessRecord`, `OPConsultRecord`, and `Patient` used by CHIP's offline builder/validator. |
| **NRCeS IG Version History** | https://nrces.in/ndhm/fhir/r4/history.html | Confirms `6.5.0` release | Distinguishes published `v6.5.0` release from older `package-list.json` (`v6.0.0`). |
| **HL7 FHIR R4 Core Specification** | https://hl7.org/fhir/R4/ | **FHIR v4.0.1** | Base FHIR R4 resources (`Bundle`, `Composition`, `Patient`, `RelatedPerson` with `v3-RoleCode`, references, data types). |

---

## 3. Runtime & Database Technologies

| Technology | Official Reference | Version Used in CHIP |
| :--- | :--- | :--- |
| **Node.js & `node:test`** | https://nodejs.org/ | `v22.16.0` (native ESM, `fetch`, `node:crypto`, built-in test runner) |
| **PostgreSQL 17 (Windows)** | https://www.postgresql.org/download/windows/ | PostgreSQL `17` (`17.12-2`, native Windows service) |
| **Express & React / Vite** | https://expressjs.com/<br>https://react.dev/<br>https://vite.dev/ | Express `5.3.0`, React `19.3.1`, Vite `8.4.0`, Vitest `5.1.2` |

---

## 4. Documented Spec Discrepancies & External Dependencies

1. **ABDM Docs Host Reachability:** External mirror `abdm-docs.dev.eka.care` failed DNS resolution during verification; CHIP relies strictly on official `https://docs.abdm.gov.in/`.
2. **Child ABHA Eligibility & Header Consistency:** ABDM docs restrict `POST /abha/api/v3/enrollment/enrol/byAadhaar` (`authMethods: ["child"]`) and `GET /abha/api/v3/enrollment/profile/children` to NHA-approved government integrators with an approved `BENEFIT_NAME` programme header (`BENEFIT_NAME` in `curl` / code examples vs. `Benefit-Name` in prose). CHIP enforces `403 CHIP-CHILD-ABHA-UNAVAILABLE` unless `ABDM_INTEGRATOR_TYPE=government` and `ABDM_BENEFIT_NAME` are explicitly configured.
3. **Integrator Consent Wording:** Facility consent declarations differ between `private` and `government` integrators under `abha-enrollment` `v1.4` and remain configurable via `ABDM_INTEGRATOR_TYPE` (`unconfirmed` until confirmed).
4. **ABHA Address Response Fields:** Some `enrol/abha-address` docs reference `abhaAddress` while 200 examples return `preferredAbhaAddress` and `healthIdNumber`. CHIP parses both defensively.
5. **Callback JWT Keys & `on-discover` Headers:** Verified via ABDM Docs MCP that `on-discover` expects caller `X-HIU-ID` (never `X-HIP-ID`), Fidelius curve is `"Curve25519"`, and gateway callback signing keys (`ABDM_CALLBACK_JWT_PUBLIC_KEY` / `ABDM_CALLBACK_JWKS_URL`) are distributed out-of-band during NHA sandbox onboarding.
