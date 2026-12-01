# CHIP — WombTo18 Deliverable Traceability (`docs/DELIVERABLES.md`)

This matrix maps the 12 deliverables requested in the WombTo18 assessment to actual artifacts in the repository and states the verified status of each item.

### Status Definitions

| Status Label | Definition |
| :--- | :--- |
| **Locally tested** | Executed against the local application and/or local PostgreSQL 17 database. |
| **Mocked** | External HTTP interactions (ABDM HIE-CM v3 / NHPR) simulated using local test HTTP handlers. |
| **Pending / Not supplied** | Not implemented, blocked by external eligibility/credentials, or intentionally not supplied in this submission. |

*(No functionality in this assessment is marked **Sandbox-tested**.)*

---

## Deliverable Matrix

| # | Deliverable | Repository Artifact(s) | What Is Supplied | Status | Limitation / Scope Note |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **1** | **Complete source code for four modules** | [`backend/src/services/`](../backend/src/services/), [`backend/src/routes/`](../backend/src/routes/), [`frontend/src/`](../frontend/src/) | Full implementation across M1 (`m1/`), M2 (`m2/` + `fhir/`), M3 (`m3/`), M4 (`m4/`), shared `abdm/` transport/outbox, operator RBAC, and React 19 clinical UI | Implemented (`Locally tested` + `Mocked`) | Child ABHA creation gated (`403`); SMS OTP delivery (`otpDeliveryFn`) unimplemented; M4 prof-facility link local-only |
| **2** | **GitHub repository & commit history** | Root repo, [`.gitignore`](../.gitignore), commit log (`git log`) | Clean workspace, tracked `README.md` & `docs/`, excluded `.env`, local credentials, and internal workspace tool configs | Supplied locally (ready for review) | No automated commits/pushes performed by agent; user manages Git publishing |
| **3** | **Working local prototype** | [`package.json`](../package.json), [`backend/`](../backend/), [`frontend/`](../frontend/), [`seedDemo.js`](../backend/src/db/seedDemo.js) | Express 5 backend (`:4000`), Vite/React UI (`:5173`), PostgreSQL 17 persistence, synthetic demo seeder | `Locally tested` | Clinic-staff operator gate covers `/api/m1/*`–`/api/m4/*`; external ABDM calls require mock handlers or sandbox credentials |
| **4** | **Database schema & models** | [`backend/src/db/migrations/`](../backend/src/db/migrations/) (`001`–`008`), [`DATABASE_SCHEMA.md`](./DATABASE_SCHEMA.md) | 8 transactional SQL migrations creating `26` PostgreSQL tables, FKs, check constraints, unique indexes, and complete ER diagram | `Locally tested` | Verified against live local Windows PostgreSQL 17 (`npm run db:check`) |
| **5** | **API documentation** | [`backend/src/docs/openapi.js`](../backend/src/docs/openapi.js), `/api-docs` & `/api-docs.json` | OpenAPI 3.0.3 spec documenting Operator Auth, M1–M4 endpoints, admin-only guards, and M2/M3 `/api/v3/*` callbacks | `Locally tested` | Swagger JSON validated (`foundation.test.js`, `priority2.test.js`) |
| **6** | **Architecture diagram** | [`README.md`](../README.md), [`CHIP_ARCHITECTURE.md`](./CHIP_ARCHITECTURE.md), [`M1_ARCHITECTURE.md`](./M1_ARCHITECTURE.md) | System architecture diagram, trust boundaries, and M1–M4 Mermaid sequence diagrams | Reviewed against code | Clearly separates local modules from external `[Mocked]` ABDM/NHPR peers |
| **7** | **Sandbox testing evidence** | N/A | **Not performed / not supplied** | `Pending / Not supplied` | **No live ABDM/NHPR sandbox transactions were executed**; awaiting client credentials, bridge IDs, and public HTTPS hosting |
| **8** | **Screenshots or screen-recorded demo** | [`docs/evidence/ui-redesign/`](./evidence/ui-redesign/) (`01`–`08`), [`DEMO_OUTLINE.md`](./DEMO_OUTLINE.md) | 8 clean synthetic desktop (`1440×900`) and mobile (`390×844`) UI screenshots; screen recording supplied separately | `Locally tested` | Recording and screenshots cover local CHIP UI/DB flows, not live external sandbox peers |
| **9** | **API endpoints, callbacks & workflows** | [`ABDM_WORKFLOWS.md`](./ABDM_WORKFLOWS.md) | Full M1–M4 endpoint mapping, callback verification rules, correlation, retry/outbox, and milestone status matrix | Reconciled with code | All external calls marked `Mocked` / `Not sandbox-tested` |
| **10** | **Known issues & limitations** | [`KNOWN_ISSUES.md`](./KNOWN_ISSUES.md) | Current honest inventory of unimplemented flows, eligibility gates, operational gaps, and deferred tooling | Current | Priority 1/2/Edit 1–2 resolved defects removed; open blockers documented explicitly |
| **11** | **Setup & deployment documentation** | [`README.md`](../README.md), [`DATABASE_SETUP.md`](./DATABASE_SETUP.md), [`DEPLOYMENT.md`](./DEPLOYMENT.md), [`.env.example`](../.env.example) | Reproducible Windows setup commands (`npm ci`, `migrate`, `db:check`, `seed:demo`) and external deployment prerequisites | Setup verified on Windows | Deployment guide documents prerequisites only (not deployed publicly) |
| **12** | **AI tools, workflows, & manual corrections** | [`AI_DEVELOPMENT.md`](./AI_DEVELOPMENT.md), [`TECHNICAL_QUESTIONS.md`](./TECHNICAL_QUESTIONS.md) | Factual disclosure of Antigravity IDE/agent, `abdm-docs` MCP, ABDM skills, manual fixes, and validation suites | Complete (with history note) | Early scaffolding prompt transcripts outside workspace are unavailable and explicitly noted |
