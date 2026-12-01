# CHIP — M1 Architecture: Parent Account, Parent ABHA & Child Identity (`docs/M1_ARCHITECTURE.md`)

CHIP Milestone 1 enforces strict identity separation across three distinct concepts so that a **parent or guardian manages the account** while the **child remains the primary patient**:

1. **Parent/Guardian CHIP Account (`guardians` mobile-verified account):** Holds contact/login identity and manages dependent child charts.
2. **Parent/Guardian's Own ABHA (`guardians.abha_number`, `preferred_abha_address`, `abha_linked`):** Optional health identity belonging solely to the parent.
3. **Child Patient & Child's Own ABHA (`children`):** Independent pediatric patient record registered under a parent/guardian account; `child_abha_number` / `child_abha_address` remain `NULL` (`not_linked` / `unavailable`) until an eligible ABDM Child ABHA or verified existing-child operation succeeds.

> **Clinic Security Boundary:** Inside the current prototype, all M1 APIs (`/api/m1/account/*`, `/api/m1/enrol/*`, `/api/m1/auth/*`, `/api/m1/profile/*`, `/api/m1/guardians*`, `/api/m1/children*`) sit behind clinic operator session authentication (`AuthGate` / `requireOperator`).

---

## 1. Sequence Diagrams

### 1.1 Parent/Guardian CHIP Account Registration, Mobile Login & Recovery (No Aadhaar)

```mermaid
sequenceDiagram
  actor Operator as Clinic Staff / Parent (via Clinic UI)
  participant UI as LoginPanel.jsx
  participant API as parentAccountService.js
  participant SMS as SMS Provider [Not Configured]
  participant DB as PostgreSQL (guardians)

  Operator->>UI: Enter Name + Mandatory 10-digit Mobile (No Aadhaar)
  UI->>API: POST /api/m1/account/register/request-otp
  API->>API: Validate mobile + Check otpDeliveryFn configured
  alt SMS provider NOT configured (Current Prototype Default)
    API--xUI: 503 CHIP-SMS-DELIVERY-NOT-CONFIGURED
  else SMS provider injected (Verified in Unit/Service Tests)
    API->>SMS: Dispatch transient 6-digit OTP (SHA-256+salt hashed in RAM)
    API-->>UI: 200 { challengeId, mobileMasked } (Zero OTP returned)
    Operator->>UI: Enter 6-digit OTP
    UI->>API: POST /api/m1/account/register/verify
    API->>DB: Upsert guardians (mobile_verified=TRUE, abha_linked=FALSE)
    API-->>UI: 201 { accountSessionId, guardian, children }
  end
  Note over Operator,DB: Login (/account/login/*) & Recovery (/account/recover/*) use registered mobile + OTP without Aadhaar
```

### 1.2 Parent's Own ABHA Enrolment or Existing ABHA Authentication (Transient Aadhaar)

```mermaid
sequenceDiagram
  actor Operator as Clinic Staff / Parent
  participant UI as EnrolPanel / LoginPanel
  participant API as M1 Enrol / Auth / Profile Service
  participant ABDM as ABDM ABHA v3 [Mocked Locally]
  participant DB as PostgreSQL (guardians, consent_records)

  alt Parent Creates Own ABHA (Adult Aadhaar OTP)
    Operator->>UI: Accept abha-enrollment v1.4 consent + Enter Aadhaar
    UI->>API: POST /api/m1/enrol/aadhaar/otp (UI clears Aadhaar state immediately)
    API->>ABDM: RSA-OAEP SHA-1 encrypt Aadhaar -> POST /enrollment/request/otp
    ABDM-->>API: 200 { txnId }
    API->>DB: Insert consent_records (zero Aadhaar stored)
    Operator->>UI: Enter OTP
    UI->>API: POST /api/m1/enrol/aadhaar/verify
    API->>ABDM: POST /enrollment/enrol/byAadhaar (encrypted OTP)
    ABDM-->>API: 200 { ABHAProfile, tokens, isNew }
    API->>API: Clear encryptedAadhaar from server memory
    API->>DB: Upsert guardians / link to guardianId (abha_linked=TRUE)
  else Parent Authenticates Existing ABHA
    UI->>API: POST /api/m1/auth/aadhaar/* or /api/m1/auth/mobile/*
    API->>ABDM: POST /profile/login/request/otp -> /verify -> /verify/user
    API->>API: Retain X-token/R-token in userSessionStore; clear encryptedLoginId
    UI->>API: POST /api/m1/account/link-abha or GET /api/m1/profile/abha
    API->>DB: Associate verified parent ABHA with guardians row
  end
```

### 1.3 Child Patient Registration, Guardian Association & Eligibility-Gated Child ABHA

```mermaid
sequenceDiagram
  actor Staff as Clinic Staff
  participant UI as ProfileAndChildPanel.jsx
  participant API as profileService.js
  participant ABDM as ABDM Child ABHA APIs [Gated / Mocked]
  participant DB as PostgreSQL (children, guardian_child_links)

  Staff->>UI: Select Registered Parent (or redirect to Register Parent) + Child Name/DOB/Gender
  UI->>API: POST /api/m1/guardians/:guardianId/children (or POST /api/m1/children)
  Note over API,DB: Guardian/parent required (CHIP-GUARDIAN-REQUIRED if omitted); Parent ABHA NOT required and NEVER copied
  API->>DB: Insert children (child_abha_number=NULL, abha_status='not_linked', abha_verified=FALSE)
  API->>DB: Insert guardian_child_links (relationship, nominee_role, verification_status, consent_status)
  API-->>UI: 201 Child Registered in CHIP

  opt Additional Authorised Guardian Association
    UI->>API: POST /api/m1/children/:childId/guardians
    API->>DB: Upsert secondary guardian link in guardian_child_links
  end

  opt Attempt Child ABHA Creation (Check Child ABHA)
    UI->>API: POST /api/m1/children/:childId/abha/enrol
    API->>API: checkChildAbhaEligibility() (Requires integratorType='government' + BENEFIT_NAME + Parent X-token + Age >= 18)
    alt Ineligible (private or unconfirmed or missing BENEFIT_NAME)
      API->>DB: Mark children.abha_status = 'unavailable' (Never calls restricted ABDM API)
      API--xUI: 403 CHIP-CHILD-ABHA-UNAVAILABLE (Child stays active in CHIP)
    else NHA Government Integrator Approved
      API->>ABDM: POST /enrollment/enrol/byAadhaar (authMethods=["child"], BENEFIT_NAME, Parent X-token)
      ABDM-->>API: Child ABHAProfile
      API->>DB: Guard against guardian ABHA reuse -> Update child_abha_number & abha_verified=TRUE
    end
  end

  opt Existing Child ABHA Association
    UI->>API: POST /api/m1/children/:childId/abha/link-verified
    alt No verified child ABDM X-token provided
      API--xUI: 400 CHIP-CHILD-ABHA-VERIFICATION-REQUIRED
    else Child X-token verified
      API->>ABDM: GET /profile/account (Child X-token)
      API->>DB: Reject if ABHA matches any guardian -> Save child_abha_number (abha_verified=TRUE)
    end
  end
```

---

## 2. Database Model (`001_m1_foundation.sql`, `006`, `008_edit1_child_identity_model.sql`)

| Table | Key Columns & Separation Rules |
| :--- | :--- |
| **`guardians`** (`001`, `006`, `008`) | Parent/guardian CHIP account & optional parent ABHA: `id`, `mobile_number` (`UNIQUE`), `mobile_verified`, `mobile_verified_at`, `email`, `chip_account_status`, `abha_number` (`UNIQUE`, formatted `NN-NNNN-NNNN-NNNN`), `preferred_abha_address`, `full_name`, `gender`, `date_of_birth`, `mobile_masked`, `kyc_verified`, `abha_linked`, `abha_linked_at`, `recovery_verified_at`, `created_by_operator_id` (`FK -> chip_operators`). **Never stores Aadhaar or OTPs.** |
| **`children`** (`001`, `006`, `008`) | Primary pediatric patient profile: `id`, `chip_patient_code` (`UNIQUE`), `full_name`, `date_of_birth`, `gender`, `child_abha_number` (`UNIQUE`, `NULL` until legitimately linked), `child_abha_address` (`UNIQUE`), `abha_status` (`not_linked \| unavailable \| pending_verification \| linked \| verified`), `abha_verified`, `abha_linked_at`, `abha_verification_method`, `blood_group`, `notes`, `created_by_operator_id` (`FK -> chip_operators`). |
| **`guardian_child_links`** (`001`, `008`) | Explicit many-to-many family/nominee association (`UNIQUE(guardian_id, child_id)`): `guardian_id` (`FK -> guardians`), `child_id` (`FK -> children`), `relationship`, `nominee_role`, `verification_status` (`unverified \| pending \| verified \| rejected`), `consent_status` (`pending \| granted \| revoked`), `consent_record_id` (`FK -> consent_records`), `is_primary`, `verified_at`. |
| **`consent_records`** (`001`) | Immutable `abha-enrollment` `v1.4` consent audit: `id`, `guardian_id` (`FK -> guardians`), `abdm_txn_id`, `consent_code`, `consent_version`, `integrator_classification`, `declarations_accepted` (`JSONB`). |
| **`abdm_transactions`** (`001`) | Sanitized outbound ABDM call status tracking (`abdm_request_id`, `abdm_txn_id`, `milestone`, `operation_type`, `status`, `http_status`, `error_code`, `guardian_id` `FK`). |
| **`identity_remediation_audit`** (`008`) | Auditable migration log (`table_name`, `record_id`, `issue_type`, `details`, `remediated_at`) clearing any misattributed guardian ABHA fields on children safely without data loss. |

---

## 3. Backend Endpoints & Frontend Entry Points

- **Backend Routes:** [`m1AccountRoutes.js`](../backend/src/routes/m1AccountRoutes.js), [`m1EnrolRoutes.js`](../backend/src/routes/m1EnrolRoutes.js), [`m1AuthRoutes.js`](../backend/src/routes/m1AuthRoutes.js), [`m1ProfileRoutes.js`](../backend/src/routes/m1ProfileRoutes.js), [`m1StatusRoutes.js`](../backend/src/routes/m1StatusRoutes.js).
- **Frontend UI:** [`PatientsIdentityView.jsx`](../frontend/src/components/PatientsIdentityView.jsx), [`LoginPanel.jsx`](../frontend/src/components/LoginPanel.jsx), [`EnrolPanel.jsx`](../frontend/src/components/EnrolPanel.jsx), [`ProfileAndChildPanel.jsx`](../frontend/src/components/ProfileAndChildPanel.jsx).
- **Current M1 Limitations:** Parent mobile OTP requests return `503 CHIP-SMS-DELIVERY-NOT-CONFIGURED` when no SMS provider is connected; Child ABHA creation/sync returns `403 CHIP-CHILD-ABHA-UNAVAILABLE` until NHA approval; optional flows (Find ABHA, Scan & Share, Biometric/Demographic auth) remain unimplemented.
