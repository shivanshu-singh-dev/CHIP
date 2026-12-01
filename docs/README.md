# CHIP Documentation Index (`docs/`)

This directory contains the technical documentation and visual evidence for **CHIP (Child Health Infrastructure Platform)**. All claims reflect the implemented codebase and local PostgreSQL 17 / mocked verification status.

- **[Deliverables Traceability](./DELIVERABLES.md)** — Mapping of the 12 assessment deliverables to actual files and verification status
- **[Project Requirements](./REQUIREMENTS.md)** — Functional, non-functional, security, and runtime requirements
- **[System Architecture](./CHIP_ARCHITECTURE.md)** — End-to-end architecture, trust boundaries, and M1–M4 component diagrams
- **[M1 Identity Architecture](./M1_ARCHITECTURE.md)** — Parent CHIP account, Parent ABHA, independent Child patient model, and eligibility rules
- **[Database Schema (`001`–`008`)](./DATABASE_SCHEMA.md)** — Complete 26-table PostgreSQL inventory, constraints, indexes, and full ER diagram
- **[PostgreSQL Setup Guide](./DATABASE_SETUP.md)** — Native Windows PostgreSQL 17 installation, bootstrap, migration, and troubleshooting
- **[Deployment Prerequisites](./DEPLOYMENT.md)** — Reverse proxy, TLS, separate callback/data-push routing, secrets, and operational prerequisites
- **[ABDM Endpoints, Callbacks & Workflows](./ABDM_WORKFLOWS.md)** — Internal vs. external M1–M4 API mapping, sequence diagrams, and verification matrix
- **[Known Issues & Limitations](./KNOWN_ISSUES.md)** — Current technical gaps, gated features, and external dependencies
- **[Technical Q&A](./TECHNICAL_QUESTIONS.md)** — Engineering answers grounded in current source code and schema
- **[AI-Assisted Development Disclosure](./AI_DEVELOPMENT.md)** — Verified AI tooling, MCP/skill usage, bugs caught, and manual fixes
- **[Authoritative References](./REFERENCES.md)** — Official ABDM, NHPR, NRCeS FHIR R4, and PostgreSQL references
- **[Demonstration Outline & Screenshots](./DEMO_OUTLINE.md)** — Walkthrough of the local application alongside clean synthetic evidence in [`evidence/ui-redesign/`](./evidence/ui-redesign/)
