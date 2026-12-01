# CHIP — Local Application Demonstration Outline (`docs/DEMO_OUTLINE.md`)

> **Demonstration Materials Notice:** A **screen-recorded demonstration has been created and is supplied separately** alongside this submission. The public repository includes clean synthetic screenshots captured from the local application in [`docs/evidence/ui-redesign/`](./evidence/ui-redesign/). Both the recording and screenshots demonstrate **local CHIP functionality** (real Express 5 API + PostgreSQL 17 persistence with mocked external ABDM/NHPR interactions where applicable) and **do not contain live ABDM sandbox transactions**.

---

## 1. Repository UI Screenshots (`docs/evidence/ui-redesign/`)

| File | Viewport | Verified View |
| :--- | :--- | :--- |
| `01-overview-desktop.png` | `1440×900` | Overview summary cards, recent health records, and consent activity |
| `02-patients-desktop.png` | `1440×900` | Patients & Identity directory showing separated child ABHA vs. guardian relationship statuses |
| `03-health-records-desktop.png` | `1440×900` | Pediatric health records list (`ImmunizationRecord`, `WellnessRecord`, `OPConsultRecord`) |
| `04-consent-access-desktop.png` | `1440×900` | Consent & Access new request form (including `16×16` clinical category checkboxes) |
| `05-professionals-desktop.png` | `1440×900` | Healthcare Professionals directory & local clinic roster assignments |
| `06-facilities-desktop.png` | `1440×900` | Healthcare Facilities directory |
| `07-settings-desktop.png` | `1440×900` | Account, Organisation & Preferences, and Team Access settings |
| `08-overview-mobile.png` | `390×844` | Responsive mobile drawer navigation and single-column overview layout |

---

## 2. Recorded Walkthrough Structure (M1–M4 Local Flow)

1. **Clinic Operator Sign-In (`AuthGate.jsx`):**
   - Clinic administrator/staff sign-in protecting `/api/m1/*`–`/api/m4/*`. No internal IDs or passwords are displayed.
2. **Overview:**
   - Displays pediatric chart counts, health records, consent activity, and directory totals persisted in PostgreSQL 17.
3. **M1 — Patients & Identity (`PatientsIdentityView`):**
   - **Patient Directory:** Search child charts (`Aarav Rao`, `Ananya Verma`, `Kabir Nair`, `Diya Sharma`) and inspect details showing guardian relationship separately from `ABHA Not Linked` / `ABHA Unavailable` status.
   - **Parent Sign In / Register / ABHA Connection:** Demonstrates mandatory mobile-based parent account forms (no Aadhaar on routine login; returns honest `503` when SMS gateway is unconfigured) separately from optional parent adult ABHA authentication/enrolment (`Create Parent ABHA` with transient masked Aadhaar).
   - **Parent Account & Children:** Demonstrates selecting a registered parent (`Select Registered Parent / Guardian` dropdown or **Register New Parent** redirect), registering a child patient directly under the parent without requiring any ABHA, and demonstrating the honest `403 CHIP-CHILD-ABHA-UNAVAILABLE` guard on **Check Child ABHA**.
4. **M2 — Health Records (`HealthRecordsView`):**
   - View `"BCG Childhood Immunisation"` clinical summary via **View Record** (no raw FHIR JSON or resource UUIDs exposed), and create a new synthetic pediatric record backed by NRCeS `v6.5.0` FHIR `DocumentBundle` validation (`Patient` = child, `RelatedPerson` = guardian).
5. **M3 — Consent & Access (`ConsentExchangeView`):**
   - Review consent requests, authorisations, received clinical summaries, and the new access request form (with `Immunisation Record`, `Child Wellness Check`, `Outpatient Consultation` checkboxes).
6. **M4 — Healthcare Professionals & Healthcare Facilities:**
   - Review seeded practitioners, local clinic roster assignment (`professional_facility_links`), seeded clinic facilities, and the 4-step facility onboarding wizard (**Back** / **Next**).
7. **Settings, Responsive Mobile View & Developer OpenAPI (`/api-docs`):**
   - Inspect **Settings** (`Account`, `Organisation & Preferences`, `Team Access`), toggle mobile viewport (`390×844`), and inspect `/api-docs` separately outside clinical navigation.
