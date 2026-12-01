# CHIP — Local Application Demonstration Outline

*(A video recording was not created locally; use this synthetic walkthrough outline to demonstrate the live local application cleanly.)*

---

## 1. Prerequisites (Synthetic Local Setup Only)

1. Ensure native PostgreSQL 17 is running and run `npm run migrate` + `npm run db:check`.
2. Start backend (`npm run dev:backend`) and frontend (`npm run dev:frontend`).
3. Confirm `.env` uses synthetic/local settings only (`ABDM_INTEGRATION_MODE=local`, no real Aadhaar/patient records).

---

## 2. Healthcare Application Walkthrough (`http://localhost:5173`)

1. **Administrator Setup & Sign-In (`AuthGate`):**
   - On first launch, create an administrator operator account with a strong password (masked input, no credentials displayed).
2. **Overview:**
   - Review clinical metric cards (`Registered Children`, `Clinical Health Records`, `Record Access Consents`, `Clinical Directory`) and recent healthcare activity.
3. **Patients & Identity:**
   - Inspect **Patient Directory** search and **View Details** modal (demographics, guardian relationship, ABHA linkage status, related records — zero chart IDs or ABHA numbers/addresses shown).
   - Walk through parent mobile sign-in / registration (no Aadhaar required), separate parent ABHA connection (`Create Parent ABHA`), and independent child patient charting (`Parent Account & Children`) showing distinct child ABHA vs. guardian relationship status badges.
4. **Health Records:**
   - Add a synthetic paediatric immunisation, wellness check, or outpatient consultation record and open **View Record** to show clean clinical summaries (no FHIR JSON or resource IDs).
5. **Consent & Access:**
   - Show submitted access requests (`Approved` / `Awaiting approval` / `Declined` / `Expired`), consent authorisations, received clinical summaries, and new masked access request form.
6. **Healthcare Professionals & Healthcare Facilities:**
   - Demonstrate practitioner directory, masked lookup, local clinic roster assignment by name, facility directory & profile view, and the 4-step facility onboarding wizard with Back/Next navigation.
7. **Settings:**
   - Review ordinary **Account**, **Organisation & Preferences**, and **Team Access** screens (no developer diagnostics, credentials, or IDs).
8. **Responsive Mobile Check & Backend OpenAPI (`http://localhost:4000/api-docs`):**
   - Switch browser viewport to mobile (`390x844`) to show the responsive sidebar drawer and single-column cards.
   - Open `http://localhost:4000/api-docs` separately as developer documentation to verify Swagger UI loads cleanly outside the clinical navigation.
