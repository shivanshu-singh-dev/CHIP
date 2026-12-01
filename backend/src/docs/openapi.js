/**
 * OpenAPI 3.0.3 specification for the internal CHIP backend API.
 * Intended strictly for backend developers and API integration testing at /api-docs.
 * External ABDM/NHPR gateway contracts are documented separately in docs/ABDM_WORKFLOWS.md.
 */
export function buildOpenApiSpec() {
  return {
    openapi: '3.0.3',
    info: {
      title: 'CHIP — Child Health Infrastructure Platform Internal API',
      version: '1.0.0',
      description:
        'Internal CHIP backend API for local clinical operations, PostgreSQL persistence, FHIR R4 Bundle preparation/validation, and mediated ABDM HIE-CM v3 / NHPR sandbox workflows. All /api/m1–/api/m4 endpoints (except /api/m3/data-push) require an authenticated operator session when CHIP_OPERATOR_AUTH_ENABLED=true.'
    },
    servers: [
      {
        url: 'http://localhost:4000',
        description: 'Local development server'
      }
    ],
    components: {
      securitySchemes: {
        cookieAuth: {
          type: 'apiKey',
          in: 'cookie',
          name: 'chip_operator_session',
          description: 'HttpOnly signed operator session cookie issued by POST /api/operator/login'
        },
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description: 'Bearer session token (operator auth or ABDM Gateway callback token on /api/v3/*)'
        }
      },
      schemas: {
        ErrorResponse: {
          type: 'object',
          properties: {
            error: { type: 'string', example: 'Validation failed for request payload.' },
            code: { type: 'string', example: 'VALIDATION_ERROR' }
          }
        }
      }
    },
    tags: [
      { name: 'Health', description: 'Service and PostgreSQL readiness endpoints' },
      { name: 'Operator Auth', description: 'Internal operator authentication, bootstrap, and session management' },
      { name: 'M1 Capabilities', description: 'Identity configuration and readiness metadata' },
      { name: 'M1 Enrolment', description: 'Guardian Aadhaar OTP ABHA enrolment workflows' },
      { name: 'M1 Authentication', description: 'Aadhaar OTP and Mobile OTP login and token refresh' },
      { name: 'M1 Profile & Child Link', description: 'ABHA profile sync and guardian-child linkage' },
      { name: 'M2 Clinical Records & FHIR', description: 'Care contexts, child clinical records, and NRCeS FHIR R4 v6.5.0 validation' },
      { name: 'M2 HIP Linking', description: 'Link token generation, HIP-initiated linking, context notify, SMS notify, and notification retry' },
      { name: 'M2 ABDM Callbacks', description: 'Inbound ABDM Gateway v3 callbacks for linking, discovery, consent, and data flow' },
      { name: 'M3 HIU Consent & Data Flow', description: 'Consent requests, artefacts, health-info requests, data-push receiver, retention cleanup, and received records' },
      { name: 'M3 HIU Callbacks', description: 'Inbound ABDM Gateway v3 callbacks for HIU consent and health-information flows' },
      { name: 'M4 HPR & HFR Registries', description: 'Professional verification/registration, masters lookup, facility deduplication/4-step onboarding, and bridge linkage' }
    ],
    paths: {
      '/api/operator/me': {
        get: {
          tags: ['Operator Auth'],
          summary: 'Inspect current operator authentication state and whether first-time bootstrap is needed',
          responses: {
            200: {
              description: 'Authentication and operator role summary',
              content: {
                'application/json': {
                  example: {
                    authEnabled: true,
                    authenticated: true,
                    needsBootstrap: false,
                    operator: { id: '00000000-0000-4000-8000-000000000001', username: 'clinic.staff', role: 'admin' }
                  }
                }
              }
            }
          }
        }
      },
      '/api/operator/register': {
        post: {
          tags: ['Operator Auth'],
          summary: 'Bootstrap initial admin operator or create additional staff/admin operator (admin only)',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['username', 'password'],
                  properties: {
                    username: { type: 'string', minLength: 3, example: 'clinic.nurse' },
                    password: { type: 'string', minLength: 8, format: 'password', example: 'SyntheticPass#2026' },
                    role: { type: 'string', enum: ['admin', 'clinician', 'staff', 'operator'], example: 'staff' }
                  }
                }
              }
            }
          },
          responses: {
            201: { description: 'Operator account created' },
            400: { description: 'Validation error (invalid username, password < 8 chars, or invalid role)' },
            403: { description: 'Admin session required once initial admin exists' }
          }
        }
      },
      '/api/operator/login': {
        post: {
          tags: ['Operator Auth'],
          summary: 'Authenticate clinic operator and issue HttpOnly session cookie',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['username', 'password'],
                  properties: {
                    username: { type: 'string', example: 'clinic.admin' },
                    password: { type: 'string', format: 'password', example: 'SyntheticPass#2026' }
                  }
                }
              }
            }
          },
          responses: {
            200: { description: 'Authenticated; HttpOnly cookie set' },
            401: { description: 'Invalid credentials' }
          }
        }
      },
      '/api/operator/logout': {
        post: {
          tags: ['Operator Auth'],
          summary: 'Revoke active operator session cookie and Bearer token',
          responses: { 200: { description: 'Signed out' } }
        }
      },
      '/api/health': {
        get: {
          tags: ['Health'],
          summary: 'Backend liveness check',
          responses: {
            200: {
              description: 'Backend process is running',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      status: { type: 'string', example: 'ok' },
                      service: { type: 'string', example: 'chip-backend' },
                      environment: { type: 'string', example: 'development' },
                      timestamp: { type: 'string', format: 'date-time' }
                    }
                  }
                }
              }
            }
          }
        }
      },
      '/api/health/db': {
        get: {
          tags: ['Health'],
          summary: 'PostgreSQL connectivity check',
          responses: {
            200: {
              description: 'PostgreSQL connection succeeded',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      status: { type: 'string', example: 'connected' },
                      configured: { type: 'boolean', example: true },
                      database: { type: 'string', example: 'chip' },
                      user: { type: 'string', example: 'chip_app' }
                    }
                  }
                }
              }
            },
            503: {
              description: 'PostgreSQL is not configured or unreachable',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      status: { type: 'string', example: 'unavailable' },
                      configured: { type: 'boolean' },
                      reason: { type: 'string' }
                    }
                  }
                }
              }
            }
          }
        }
      },
      '/api/m1/capabilities': {
        get: {
          tags: ['M1 Capabilities'],
          summary: 'M1 implementation and sandbox configuration readiness',
          responses: {
            200: {
              description: 'Sanitized M1 configuration and workflow status',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      milestone: { type: 'string', example: 'M1' },
                      prototypeMode: { type: 'string', example: 'sandbox' },
                      identityStrategy: { type: 'string', example: 'guardian_fallback' },
                      integratorClassification: {
                        type: 'string',
                        enum: ['unconfirmed', 'private', 'government']
                      },
                      consentWordingsFinalized: { type: 'boolean' },
                      childAbhaEnabled: { type: 'boolean' },
                      sandboxCredentialsConfigured: { type: 'boolean' },
                      databaseConfigured: { type: 'boolean' }
                    }
                  }
                }
              }
            }
          }
        }
      },
      '/api/abdm/foundation/status': {
        get: {
          tags: ['M1 Capabilities'],
          summary: 'Sanitized ABDM gateway session and certificate cache status',
          responses: {
            200: {
              description: 'Non-secret ABDM foundation status (never exposes tokens or client secrets)',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      environment: { type: 'string', example: 'sandbox' },
                      gatewayBaseUrl: { type: 'string', example: 'https://dev.abdm.gov.in' },
                      abhaBaseUrl: { type: 'string', example: 'https://abhasbx.abdm.gov.in' },
                      cmId: { type: 'string', example: 'sbx' },
                      gatewaySession: { type: 'object' },
                      certificate: { type: 'object' }
                    }
                  }
                }
              }
            }
          }
        }
      },
      '/api/m1/enrol/consent': {
        get: {
          tags: ['M1 Enrolment'],
          summary: 'Retrieve ABHA enrolment Terms & Conditions (v1.4) and classification consent status',
          responses: { 200: { description: 'Consent template metadata' } }
        }
      },
      '/api/m1/enrol/aadhaar/otp': {
        post: {
          tags: ['M1 Enrolment'],
          summary: 'Validate consent & Aadhaar number, then request Aadhaar OTP from ABDM',
          responses: {
            200: { description: 'OTP sent; returns CHIP enrolmentId and masked mobile message' },
            400: { description: 'Missing consent or invalid Aadhaar format' }
          }
        }
      },
      '/api/m1/enrol/aadhaar/resend-otp': {
        post: {
          tags: ['M1 Enrolment'],
          summary: 'Resend Aadhaar OTP reusing the active txnId (60s cooldown, max 2 resends)',
          responses: {
            200: { description: 'OTP resent' },
            429: { description: 'Cooldown active or max 2 resends exceeded' }
          }
        }
      },
      '/api/m1/enrol/aadhaar/verify': {
        post: {
          tags: ['M1 Enrolment'],
          summary: 'Verify Aadhaar OTP (`enrol/byAadhaar`), handle isNew true/false, and upsert Guardian',
          responses: {
            200: { description: 'Guardian ABHA created or existing ABHA returned' },
            422: { description: 'Invalid OTP; keeps txnId active for retry' }
          }
        }
      },
      '/api/m1/enrol/mobile/request-otp': {
        post: {
          tags: ['M1 Enrolment'],
          summary: 'Optional: send OTP to verify a non-Aadhaar communication mobile number',
          responses: { 200: { description: 'Communication mobile OTP requested' } }
        }
      },
      '/api/m1/enrol/mobile/verify': {
        post: {
          tags: ['M1 Enrolment'],
          summary: 'Optional: verify communication mobile OTP (`enrollment/auth/byAbdm`)',
          responses: { 200: { description: 'Communication mobile verified' } }
        }
      },
      '/api/m1/enrol/abha-address/suggestions': {
        get: {
          tags: ['M1 Enrolment'],
          summary: 'Fetch ABHA address suggestions for an active enrolmentId',
          parameters: [{ name: 'enrolmentId', in: 'query', required: true, schema: { type: 'string' } }],
          responses: { 200: { description: 'Suggested ABHA addresses' } }
        }
      },
      '/api/m1/enrol/abha-address': {
        post: {
          tags: ['M1 Enrolment'],
          summary: 'Validate and claim preferred ABHA address for an active enrolmentId',
          responses: { 200: { description: 'Preferred ABHA address assigned and saved' } }
        }
      },
      '/api/m1/enrol/child': {
        post: {
          tags: ['M1 Enrolment'],
          summary: 'Dedicated Child ABHA endpoint (disabled pending NHA Government-integrator approval)',
          responses: { 403: { description: 'Disabled pending WombTo18/NHA eligibility confirmation' } }
        }
      },
      '/api/m1/auth/aadhaar/otp': {
        post: {
          tags: ['M1 Authentication'],
          summary: 'Initiate Aadhaar OTP login',
          responses: { 200: { description: 'OTP sent; returns authSessionId and abdmTxnId' } }
        }
      },
      '/api/m1/auth/aadhaar/verify': {
        post: {
          tags: ['M1 Authentication'],
          summary: 'Verify Aadhaar OTP and establish server-side X-token session',
          responses: {
            200: { description: 'Authenticated' },
            404: { description: 'ABDM-1114: No ABHA linked to Aadhaar' },
            422: { description: 'ABDM-1204: Invalid OTP' }
          }
        }
      },
      '/api/m1/auth/mobile/otp': {
        post: {
          tags: ['M1 Authentication'],
          summary: 'Initiate Mobile OTP login',
          responses: { 200: { description: 'OTP sent; returns authSessionId and abdmTxnId' } }
        }
      },
      '/api/m1/auth/mobile/verify': {
        post: {
          tags: ['M1 Authentication'],
          summary: 'Verify Mobile OTP and return ABHA account choices (stores T-token server-side)',
          responses: { 200: { description: 'Account selection required (step: select_account)' } }
        }
      },
      '/api/m1/auth/mobile/select-user': {
        post: {
          tags: ['M1 Authentication'],
          summary: 'Complete Mobile OTP login by selecting ABHA account (`login/verify/user`)',
          responses: { 200: { description: 'Authenticated with server-side X-token' } }
        }
      },
      '/api/m1/auth/resend-otp': {
        post: {
          tags: ['M1 Authentication'],
          summary: 'Resend login OTP reusing txnId (60s cooldown, max 2 resends)',
          responses: { 200: { description: 'OTP resent' }, 429: { description: 'Cooldown or limit reached' } }
        }
      },
      '/api/m1/auth/refresh': {
        post: {
          tags: ['M1 Authentication'],
          summary: 'Refresh user X-token using server-side R-token',
          responses: { 200: { description: 'User token refreshed' } }
        }
      },
      '/api/m1/profile/abha': {
        get: {
          tags: ['M1 Profile & Child Link'],
          summary: 'Fetch ABHA profile from ABDM and sync unique guardian record in PostgreSQL',
          parameters: [
            { name: 'authSessionId', in: 'query', schema: { type: 'string' } },
            { name: 'enrolmentId', in: 'query', schema: { type: 'string' } }
          ],
          responses: { 200: { description: 'Sanitized guardian profile and linked children' } }
        }
      },
      '/api/m1/guardians/{guardianId}': {
        get: {
          tags: ['M1 Profile & Child Link'],
          summary: 'Retrieve guardian identity and linked internal child records',
          parameters: [{ name: 'guardianId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { 200: { description: 'Guardian and linked children' }, 404: { description: 'Not found' } }
        }
      },
      '/api/m1/guardians/{guardianId}/children': {
        post: {
          tags: ['M1 Profile & Child Link'],
          summary: 'Register or link a child patient record to a parent/guardian account (never copies guardian ABHA)',
          parameters: [{ name: 'guardianId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { 201: { description: 'Child created and linked' }, 200: { description: 'Existing child linked' } }
        }
      },
      '/api/m1/guardians/{guardianId}/children/sync-abha': {
        post: {
          tags: ['M1 Profile & Child Link'],
          summary: 'Sync child ABHA accounts from parent ABHA (requires NHA government + BENEFIT_NAME eligibility)',
          parameters: [{ name: 'guardianId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { 200: { description: 'Matched children synced' }, 403: { description: 'Unavailable under current integrator eligibility' } }
        }
      },
      '/api/m1/account/register/request-otp': {
        post: {
          tags: ['M1 Profile & Child Link'],
          summary: 'Request mobile OTP to register a Parent/Guardian CHIP account (no Aadhaar required)',
          responses: { 200: { description: 'Verification challenge created' }, 400: { description: 'Missing or invalid mobile/name' } }
        }
      },
      '/api/m1/account/register/verify': {
        post: {
          tags: ['M1 Profile & Child Link'],
          summary: 'Verify mobile OTP and activate Parent/Guardian CHIP account',
          responses: { 201: { description: 'Parent CHIP account registered' }, 400: { description: 'Invalid OTP' } }
        }
      },
      '/api/m1/account/login/request-otp': {
        post: {
          tags: ['M1 Profile & Child Link'],
          summary: 'Request mobile OTP to sign in to a registered Parent CHIP account',
          responses: { 200: { description: 'Login OTP challenge created' }, 404: { description: 'Account not found' } }
        }
      },
      '/api/m1/account/login/verify': {
        post: {
          tags: ['M1 Profile & Child Link'],
          summary: 'Verify mobile OTP and sign in to Parent CHIP account',
          responses: { 200: { description: 'Authenticated parent session' } }
        }
      },
      '/api/m1/account/recover/request-otp': {
        post: {
          tags: ['M1 Profile & Child Link'],
          summary: 'Request mobile OTP for Parent CHIP account recovery',
          responses: { 200: { description: 'Recovery OTP challenge created' } }
        }
      },
      '/api/m1/account/recover/verify': {
        post: {
          tags: ['M1 Profile & Child Link'],
          summary: 'Verify mobile OTP and recover Parent CHIP account',
          responses: { 200: { description: 'Account recovered' } }
        }
      },
      '/api/m1/account/link-abha': {
        post: {
          tags: ['M1 Profile & Child Link'],
          summary: 'Link an authenticated parent ABHA profile to an existing Parent CHIP account',
          responses: { 200: { description: 'Parent ABHA linked' }, 409: { description: 'ABHA already linked to another guardian' } }
        }
      },
      '/api/m1/children': {
        post: {
          tags: ['M1 Profile & Child Link'],
          summary: 'Register a child patient profile under a parent/guardian account in CHIP (no ABHA required)',
          responses: { 201: { description: 'Child patient registered' } }
        }
      },
      '/api/m1/children/{childId}': {
        get: {
          tags: ['M1 Profile & Child Link'],
          summary: 'Get child patient profile and authorised guardians',
          parameters: [{ name: 'childId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { 200: { description: 'Child profile and guardians' }, 404: { description: 'Child not found' } }
        }
      },
      '/api/m1/children/{childId}/guardians': {
        post: {
          tags: ['M1 Profile & Child Link'],
          summary: 'Associate an additional authorised guardian/nominee with a child',
          parameters: [{ name: 'childId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { 200: { description: 'Guardian linked' } }
        }
      },
      '/api/m1/children/{childId}/abha/enrol': {
        post: {
          tags: ['M1 Profile & Child Link'],
          summary: 'Attempt Child ABHA enrolment (403 CHIP-CHILD-ABHA-UNAVAILABLE unless NHA government + BENEFIT_NAME eligible)',
          parameters: [{ name: 'childId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { 201: { description: 'Child ABHA created' }, 403: { description: 'Unavailable under current eligibility' } }
        }
      },
      '/api/m1/children/{childId}/abha/link-verified': {
        post: {
          tags: ['M1 Profile & Child Link'],
          summary: 'Link an existing child ABHA only after official ABDM X-token verification',
          parameters: [{ name: 'childId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { 200: { description: 'Verified child ABHA linked' }, 400: { description: 'Verification required or guardian ABHA mismatch' } }
        }
      },
      '/api/m2/readiness': {
        get: {
          tags: ['M2 HIP Linking'],
          summary: 'Check M2 HIP facility ID and callback URL readiness',
          responses: { 200: { description: 'Readiness status with blockers and warnings' } }
        }
      },
      '/api/m2/dashboard': {
        get: {
          tags: ['M2 HIP Linking'],
          summary: 'Fetch M2 link tokens, link requests, consents, data transfer requests, and callback audit',
          responses: { 200: { description: 'M2 dashboard state' } }
        }
      },
      '/api/m2/children': {
        get: {
          tags: ['M2 Clinical Records & FHIR'],
          summary: 'List registered children eligible for M2 care contexts and clinical records',
          responses: { 200: { description: 'Registered children' } }
        }
      },
      '/api/m2/care-contexts': {
        get: {
          tags: ['M2 Clinical Records & FHIR'],
          summary: 'List care contexts and their linking status',
          responses: { 200: { description: 'Care contexts' } }
        }
      },
      '/api/m2/records': {
        get: {
          tags: ['M2 Clinical Records & FHIR'],
          summary: 'List clinical health records (metadata and FHIR validation status)',
          responses: { 200: { description: 'Health records' } }
        },
        post: {
          tags: ['M2 Clinical Records & FHIR'],
          summary: 'Create a child clinical record (ImmunizationRecord, WellnessRecord, OPConsultRecord), generate & validate FHIR R4 bundle',
          responses: { 201: { description: 'Care context and validated FHIR record stored' }, 400: { description: 'Validation error' } }
        }
      },
      '/api/m2/records/{id}': {
        get: {
          tags: ['M2 Clinical Records & FHIR'],
          summary: 'Inspect a single health record including its full FHIR R4 DocumentBundle',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { 200: { description: 'Health record and FHIR bundle' }, 404: { description: 'Not found' } }
        }
      },
      '/api/m2/fhir/validate': {
        post: {
          tags: ['M2 Clinical Records & FHIR'],
          summary: 'Validate an NRCeS FHIR R4 v6.5.0 DocumentBundle',
          responses: { 200: { description: 'Valid FHIR DocumentBundle' }, 400: { description: 'Validation errors' } }
        }
      },
      '/api/m2/link-token/generate': {
        post: {
          tags: ['M2 HIP Linking'],
          summary: 'Generate or reuse a 6-month ABDM HIP link token (/api/hiecm/v3/token/generate-token)',
          responses: { 200: { description: 'Existing valid link token reused' }, 202: { description: 'Accepted by ABDM; awaiting callback' } }
        }
      },
      '/api/m2/link/carecontext': {
        post: {
          tags: ['M2 HIP Linking'],
          summary: 'Initiate HIP-initiated care context linking (/api/hiecm/hip/v3/link/carecontext)',
          responses: { 202: { description: 'Accepted by ABDM; awaiting /v3/link/on_carecontext' } }
        }
      },
      '/api/m2/notifications/{transactionId}/retry': {
        post: {
          tags: ['M2 HIP Linking'],
          security: [{ cookieAuth: [] }, { bearerAuth: [] }],
          summary: 'Retry pending or failed ABDM HIP transfer status notification (/health-information/notify)',
          parameters: [{ name: 'transactionId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: {
            202: { description: 'Notification retried' },
            401: { description: 'Operator authentication required' },
            404: { description: 'Unknown transactionId' },
            502: { description: 'Outbound gateway notification failed' }
          }
        }
      },
      '/api/m2/link/context/notify': {
        post: {
          tags: ['M2 HIP Linking'],
          summary: 'Notify CM of new HI types on an already linked care context',
          responses: { 202: { description: 'Accepted' } }
        }
      },
      '/api/m2/link/sms/notify': {
        post: {
          tags: ['M2 HIP Linking'],
          summary: 'Send deep-link SMS notification to patient',
          responses: { 202: { description: 'Accepted' } }
        }
      },
      '/api/v3/hip/token/on-generate-token': {
        post: {
          tags: ['M2 ABDM Callbacks'],
          summary: 'ABDM callback delivering HIP linkToken',
          responses: { 202: { description: 'Processed' }, 401: { description: 'Missing Bearer token' } }
        }
      },
      '/api/v3/link/on_carecontext': {
        post: {
          tags: ['M2 ABDM Callbacks'],
          summary: 'ABDM callback confirming HIP-initiated care context link',
          responses: { 202: { description: 'Processed' } }
        }
      },
      '/api/v3/hip/patient/care-context/discover': {
        post: {
          tags: ['M2 ABDM Callbacks'],
          summary: 'ABDM callback for user-initiated care context discovery',
          responses: { 202: { description: 'Discovery answered' } }
        }
      },
      '/api/v3/hip/link/care-context/init': {
        post: {
          tags: ['M2 ABDM Callbacks'],
          summary: 'ABDM callback initiating user-initiated care context linking',
          responses: { 202: { description: 'Init answered' } }
        }
      },
      '/api/v3/hip/link/care-context/confirm': {
        post: {
          tags: ['M2 ABDM Callbacks'],
          summary: 'ABDM callback confirming user-initiated care context linking',
          responses: { 202: { description: 'Confirm answered' } }
        }
      },
      '/api/v3/consent/request/hip/notify': {
        post: {
          tags: ['M2 ABDM Callbacks'],
          summary: 'ABDM callback delivering consent GRANTED/REVOKED/EXPIRED notification to HIP',
          responses: { 202: { description: 'Consent persisted and acknowledged' } }
        }
      },
      '/api/v3/hip/health-information/request': {
        post: {
          tags: ['M2 ABDM Callbacks'],
          summary: 'ABDM callback requesting encrypted FHIR bundle push to HIU dataPushUrl',
          responses: { 202: { description: 'Acknowledged and encrypted transfer initiated' } }
        }
      },
      '/api/m3/readiness': {
        get: {
          tags: ['M3 HIU Consent & Data Flow'],
          summary: 'Check M3 HIU ID, dataPushUrl, and callback readiness',
          responses: { 200: { description: 'Readiness status with blockers, warnings, purpose codes, and HI types' } }
        }
      },
      '/api/m3/dashboard': {
        get: {
          tags: ['M3 HIU Consent & Data Flow'],
          summary: 'Fetch M3 consent requests, artefacts, health-info requests, and received records',
          responses: { 200: { description: 'M3 dashboard state' } }
        }
      },
      '/api/m3/consent-requests': {
        post: {
          tags: ['M3 HIU Consent & Data Flow'],
          summary: 'Initiate an ABDM HIU consent request (/api/hiecm/consent/v3/request/init)',
          responses: { 202: { description: 'Accepted by ABDM; awaiting /api/v3/hiu/consent/request/on-init' } }
        }
      },
      '/api/m3/consent-artefacts/{artefactId}/fetch': {
        post: {
          tags: ['M3 HIU Consent & Data Flow'],
          summary: 'Fetch consent artefact details (/api/hiecm/consent/v3/fetch)',
          parameters: [{ name: 'artefactId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { 202: { description: 'Accepted; awaiting /api/v3/hiu/consent/on-fetch' } }
        }
      },
      '/api/m3/health-information/request': {
        post: {
          tags: ['M3 HIU Consent & Data Flow'],
          summary: 'Request health information using a validated GRANTED consent artefact',
          responses: { 202: { description: 'Accepted; awaiting /api/v3/hiu/health-information/on-request' } }
        }
      },
      '/api/m3/data-push': {
        post: {
          tags: ['M3 HIU Consent & Data Flow'],
          summary: 'HIU dataPushUrl endpoint receiving Curve25519+AES-GCM encrypted FHIR bundles directly from HIP',
          responses: { 202: { description: 'Decrypted, validated, persisted, and receipt notified to ABDM' } }
        }
      },
      '/api/m3/received-records': {
        get: {
          tags: ['M3 HIU Consent & Data Flow'],
          summary: 'List decrypted and FHIR-validated health records received by CHIP HIU',
          responses: { 200: { description: 'Received records' } }
        }
      },
      '/api/m3/received-records/{id}': {
        get: {
          tags: ['M3 HIU Consent & Data Flow'],
          summary: 'Inspect a single decrypted received FHIR DocumentBundle',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
          responses: { 200: { description: 'Received record with FHIR bundle' }, 400: { description: 'Invalid UUID' }, 404: { description: 'Not found' } }
        }
      },
      '/api/m3/notifications/{transactionId}/retry': {
        post: {
          tags: ['M3 HIU Consent & Data Flow'],
          summary: 'Retry pending or failed ABDM HIU receipt notification',
          parameters: [{ name: 'transactionId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { 202: { description: 'Notification retried' }, 404: { description: 'Unknown transaction' } }
        }
      },
      '/api/m3/retention/cleanup': {
        post: {
          tags: ['M3 HIU Consent & Data Flow'],
          summary: 'Admin only: erase expired received FHIR bundles and ephemeral keys past dataEraseAt',
          security: [{ cookieAuth: [] }, { bearerAuth: [] }],
          responses: {
            200: { description: 'Retention cleanup summary' },
            403: { description: 'Forbidden: admin role required' }
          }
        }
      },
      '/api/v3/hiu/consent/request/on-init': {
        post: {
          tags: ['M3 HIU Callbacks'],
          summary: 'ABDM callback returning consentRequest.id',
          responses: { 202: { description: 'Processed' } }
        }
      },
      '/api/v3/hiu/consent/request/notify': {
        post: {
          tags: ['M3 HIU Callbacks'],
          summary: 'ABDM callback delivering GRANTED/DENIED/REVOKED/EXPIRED decision and consentArtefacts',
          responses: { 202: { description: 'Processed and acknowledged' } }
        }
      },
      '/api/v3/hiu/consent/on-fetch': {
        post: {
          tags: ['M3 HIU Callbacks'],
          summary: 'ABDM callback delivering full consent artefact scope and permissions',
          responses: { 202: { description: 'Processed' } }
        }
      },
      '/api/v3/hiu/health-information/on-request': {
        post: {
          tags: ['M3 HIU Callbacks'],
          summary: 'ABDM callback returning health-information transactionId',
          responses: { 202: { description: 'Processed' } }
        }
      },
      '/api/m4/readiness': {
        get: {
          tags: ['M4 HPR & HFR Registries'],
          summary: 'Check M4 NHPR credentials and Bridge ID readiness',
          responses: { 200: { description: 'M4 readiness status' } }
        }
      },
      '/api/m4/dashboard': {
        get: {
          tags: ['M4 HPR & HFR Registries'],
          summary: 'Fetch M4 HPR auth sessions, professionals, HFR facilities, and Bridge links',
          responses: { 200: { description: 'M4 dashboard state' } }
        }
      },
      '/api/m4/hpr/aadhaar/link': {
        post: {
          tags: ['M4 HPR & HFR Registries'],
          summary: 'Generate 5-minute external Aadhaar authentication redirect URL (/aadhaar/generateLink)',
          responses: { 200: { description: 'Returns txnId and redirectUrl' } }
        }
      },
      '/api/m4/hpr/aadhaar/status': {
        post: {
          tags: ['M4 HPR & HFR Registries'],
          summary: 'Poll external Aadhaar authentication completion (/aadhaar/isAuthenticated)',
          responses: { 200: { description: 'Boolean authenticated state' }, 410: { description: '5-minute redirect link expired' } }
        }
      },
      '/api/m4/hpr/aadhaar/verify': {
        post: {
          tags: ['M4 HPR & HFR Registries'],
          summary: 'Verify Aadhaar session and check if HP-ID already exists',
          responses: { 200: { description: 'KYC profile and HP-ID existence status' } }
        }
      },
      '/api/m4/hpr/hpid/create': {
        post: {
          tags: ['M4 HPR & HFR Registries'],
          summary: 'Verify mobile via PKCS1 and create 14-digit HP-ID',
          responses: { 201: { description: 'HP-ID created and hprToken stored server-side' } }
        }
      },
      '/api/m4/hpr/auth/password': {
        post: {
          tags: ['M4 HPR & HFR Registries'],
          summary: 'Returning professional login via HP-ID and password',
          responses: { 200: { description: 'Authenticated; hprToken stored server-side' } }
        }
      },
      '/api/m4/hpr/professionals': {
        post: {
          tags: ['M4 HPR & HFR Registries'],
          summary: 'Register HPR professional profile (Doctor/Nurse/Pharmacist)',
          responses: { 201: { description: 'Professional registered and persisted' } }
        }
      },
      '/api/m4/hpr/lookup': {
        get: {
          tags: ['M4 HPR & HFR Registries'],
          summary: 'Lookup registered professional by 14-digit HP-ID or mobile number',
          parameters: [
            { name: 'hprId', in: 'query', schema: { type: 'string' } },
            { name: 'mobile', in: 'query', schema: { type: 'string' } }
          ],
          responses: { 200: { description: 'Lookup result' } }
        }
      },
      '/api/m4/hpr/masters/{type}': {
        get: {
          tags: ['M4 HPR & HFR Registries'],
          security: [{ cookieAuth: [] }, { bearerAuth: [] }],
          summary: 'Fetch HPR master reference data (categories, states, councils, systemsOfMedicine)',
          parameters: [
            {
              name: 'type',
              in: 'path',
              required: true,
              schema: { type: 'string', enum: ['categories', 'states', 'medicalCouncils', 'nurseCouncils', 'systemsOfMedicine'] }
            }
          ],
          responses: {
            200: {
              description: 'Master data values',
              content: {
                'application/json': {
                  example: { type: 'categories', data: [{ id: 1, name: 'Doctor' }, { id: 2, name: 'Nurse' }] }
                }
              }
            },
            400: { description: 'Unsupported master type or missing sandbox credentials' },
            401: { description: 'Operator authentication required' }
          }
        }
      },
      '/api/m4/hfr/search': {
        post: {
          tags: ['M4 HPR & HFR Registries'],
          security: [{ cookieAuth: [] }, { bearerAuth: [] }],
          summary: 'Search HFR facilities (/FacilityManagement/v1.5/facility/search)',
          requestBody: {
            required: false,
            content: {
              'application/json': {
                example: { facilityName: 'Sunrise Child Health Clinic', page: 1, resultsPerPage: 10 }
              }
            }
          },
          responses: { 200: { description: 'Matching facilities' }, 400: { description: 'Invalid search filter format' }, 401: { description: 'Operator authentication required' } }
        }
      },
      '/api/m4/hfr/deduplicate': {
        post: {
          tags: ['M4 HPR & HFR Registries'],
          security: [{ cookieAuth: [] }, { bearerAuth: [] }],
          summary: 'Check HFR address/facility deduplication before onboarding',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    name: { type: 'string', example: 'Sunrise Child Health Clinic' },
                    address: { type: 'string', example: '14 MG Road' },
                    district: { type: 'string', example: 'Bengaluru Urban' },
                    subDistrict: { type: 'string', example: 'Bengaluru North' },
                    village: { type: 'string' },
                    geolocation: { type: 'string' },
                    facilityId: { type: 'string' }
                  }
                }
              }
            }
          },
          responses: {
            200: { description: 'Deduplication check results' },
            400: { description: 'Validation error or missing credentials' },
            401: { description: 'Operator authentication required' }
          }
        }
      },
      '/api/m4/hfr/facilities/basic': {
        post: {
          tags: ['M4 HPR & HFR Registries'],
          summary: 'HFR onboarding step 1: basic facility info (returns trackingId)',
          responses: { 201: { description: 'Draft facility created' } }
        }
      },
      '/api/m4/hfr/facilities/additional': {
        post: {
          tags: ['M4 HPR & HFR Registries'],
          summary: 'HFR onboarding step 2: additional info & linked program IDs',
          responses: { 200: { description: 'Additional info saved' } }
        }
      },
      '/api/m4/hfr/facilities/detailed': {
        post: {
          tags: ['M4 HPR & HFR Registries'],
          summary: 'HFR onboarding step 3: specialities & infrastructure',
          responses: { 200: { description: 'Detailed info saved' } }
        }
      },
      '/api/m4/hfr/facilities/submit': {
        post: {
          tags: ['M4 HPR & HFR Registries'],
          summary: 'HFR onboarding step 4: submit facility out of Draft status',
          responses: { 200: { description: 'Facility submitted' } }
        }
      },
      '/api/m4/hfr/professional-links': {
        post: {
          tags: ['M4 HPR & HFR Registries'],
          summary: 'Associate a registered HPR professional with a registered HFR facility locally in CHIP',
          responses: { 201: { description: 'Local workplace association created' } }
        }
      },
      '/api/m4/hfr/bridge-links': {
        post: {
          tags: ['M4 HPR & HFR Registries'],
          summary: 'Admin only: link a submitted Facility ID (IN...) to HIP/HIU Bridges (/v1/bridges/MutipleHRPAddUpdateServices)',
          security: [{ cookieAuth: [] }, { bearerAuth: [] }],
          responses: {
            200: { description: 'Bridge services linked' },
            403: { description: 'Forbidden: admin role required' }
          }
        }
      }
    }
  };
}
