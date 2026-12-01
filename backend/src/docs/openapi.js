/**
 * OpenAPI 3.0.3 specification for the internal CHIP backend API.
 * Served separately for backend developers at /api-docs (/api-docs.json).
 * External ABDM/NHPR gateway contracts are documented in docs/ABDM_WORKFLOWS.md.
 */

const OPERATOR_SECURITY = [{ cookieAuth: [] }, { bearerAuth: [] }];

function jsonSchema(schema, example) {
  return {
    'application/json': {
      schema,
      ...(example !== undefined ? { example } : {})
    }
  };
}

function callbackHeaders(facilityHeader) {
  return [
    { name: 'Authorization', in: 'header', required: true, schema: { type: 'string' }, description: 'Bearer gateway/JWT token' },
    { name: facilityHeader, in: 'header', required: true, schema: { type: 'string' }, description: 'Configured facility identifier matching server config' },
    { name: 'REQUEST-ID', in: 'header', required: false, schema: { type: 'string', format: 'uuid' }, description: 'Required on inbound request/notify callbacks' },
    { name: 'TIMESTAMP', in: 'header', required: false, schema: { type: 'string', format: 'date-time' } }
  ];
}

export function buildOpenApiSpec() {
  return {
    openapi: '3.0.3',
    info: {
      title: 'CHIP — Child Health Infrastructure Platform Internal API',
      version: '1.0.0',
      description:
        'Internal CHIP backend API for clinic operations, PostgreSQL persistence, NRCeS FHIR R4 v6.5.0 Bundle preparation/validation, and mediated ABDM HIE-CM v3 / NHPR sandbox workflows. Operator-protected endpoints require an HttpOnly session cookie or Bearer token when CHIP_OPERATOR_AUTH_ENABLED=true.'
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
          description: 'Operator Bearer token or ABDM Gateway callback Bearer/JWT token on /api/v3/*'
        }
      },
      schemas: {
        ErrorResponse: {
          type: 'object',
          properties: {
            error: { type: 'string', example: 'Validation failed for request payload.' },
            code: { type: 'string', example: 'VALIDATION_ERROR' },
            abdmCode: { type: 'string', nullable: true }
          }
        },
        UuidParam: {
          type: 'string',
          format: 'uuid'
        }
      }
    },
    tags: [
      { name: 'Health', description: 'Service and PostgreSQL readiness endpoints (public)' },
      { name: 'Operator Auth', description: 'Clinic operator authentication, bootstrap, and session management' },
      { name: 'M1 Capabilities', description: 'Identity configuration and readiness metadata (public)' },
      { name: 'M1 Parent Account', description: 'Parent/guardian CHIP account registration, mobile OTP login, recovery, and parent ABHA linking (operator-protected)' },
      { name: 'M1 Enrolment', description: 'Parent/adult Aadhaar OTP ABHA enrolment workflows (operator-protected)' },
      { name: 'M1 Authentication', description: 'Existing ABHA Aadhaar/Mobile OTP authentication and token refresh (operator-protected)' },
      { name: 'M1 Profile & Child Link', description: 'Parent profile sync, child patient registration, multi-guardian links, and eligibility-gated child ABHA (operator-protected)' },
      { name: 'M2 Clinical Records & FHIR', description: 'Care contexts, child clinical records, and NRCeS FHIR R4 v6.5.0 validation (operator-protected)' },
      { name: 'M2 HIP Linking', description: 'Link token generation, HIP linking, context/SMS notifications, and retry (operator-protected)' },
      { name: 'M2 ABDM Callbacks', description: 'Inbound ABDM Gateway v3 callbacks for HIP linking, discovery, consent, and data flow (Bearer + X-HIP-ID)' },
      { name: 'M3 HIU Consent & Data Flow', description: 'Consent requests, artefacts, health-info requests, public encrypted data-push receiver, retention cleanup, and received records' },
      { name: 'M3 HIU Callbacks', description: 'Inbound ABDM Gateway v3 callbacks for HIU consent and health-information flows (Bearer + X-HIU-ID)' },
      { name: 'M4 HPR & HFR Registries', description: 'Practitioner verification/registration, masters lookup, facility deduplication/4-step onboarding, local assignment, and admin bridge linkage' }
    ],
    paths: {
      '/api/operator/me': {
        get: {
          tags: ['Operator Auth'],
          summary: '[Sync] Inspect current operator authentication state and whether first-time bootstrap is required',
          responses: {
            200: {
              description: 'Authentication and operator role summary',
              content: jsonSchema({
                type: 'object',
                properties: {
                  authEnabled: { type: 'boolean' },
                  authenticated: { type: 'boolean' },
                  needsBootstrap: { type: 'boolean' },
                  operator: { type: 'object', nullable: true }
                }
              }, {
                authEnabled: true,
                authenticated: true,
                needsBootstrap: false,
                operator: { id: '00000000-0000-4000-8000-000000000001', username: 'clinic.staff', role: 'admin' }
              })
            }
          }
        }
      },
      '/api/operator/register': {
        post: {
          tags: ['Operator Auth'],
          summary: '[Sync] Bootstrap initial admin account (public only when 0 operators exist) or create additional staff/admin operator (admin only thereafter)',
          requestBody: {
            required: true,
            content: jsonSchema({
              type: 'object',
              required: ['username', 'password'],
              properties: {
                username: { type: 'string', minLength: 3, example: 'clinic.nurse' },
                password: { type: 'string', minLength: 8, format: 'password', example: 'SyntheticPass#2026' },
                role: { type: 'string', enum: ['admin', 'clinician', 'staff', 'operator'], example: 'staff' }
              }
            })
          },
          responses: {
            201: { description: 'Operator account created' },
            400: { description: 'Validation error (username < 3 chars, password < 8 chars, or invalid role)' },
            403: { description: 'Admin session required once initial admin exists' },
            409: { description: 'Username already registered' }
          }
        }
      },
      '/api/operator/login': {
        post: {
          tags: ['Operator Auth'],
          summary: '[Sync] Authenticate clinic operator and issue HttpOnly signed session cookie',
          requestBody: {
            required: true,
            content: jsonSchema({
              type: 'object',
              required: ['username', 'password'],
              properties: {
                username: { type: 'string', example: 'clinic.admin' },
                password: { type: 'string', format: 'password', example: 'SyntheticPass#2026' }
              }
            })
          },
          responses: {
            200: { description: 'Authenticated; HttpOnly cookie set' },
            400: { description: 'Username and password required' },
            401: { description: 'Invalid credentials' }
          }
        }
      },
      '/api/operator/logout': {
        post: {
          tags: ['Operator Auth'],
          summary: '[Sync] Revoke active operator session cookie and Bearer token',
          responses: { 200: { description: 'Signed out' } }
        }
      },
      '/api/health': {
        get: {
          tags: ['Health'],
          summary: '[Sync] Backend liveness check',
          responses: {
            200: {
              description: 'Backend process is running',
              content: jsonSchema({
                type: 'object',
                properties: {
                  status: { type: 'string', example: 'ok' },
                  service: { type: 'string', example: 'chip-backend' },
                  environment: { type: 'string', example: 'development' },
                  timestamp: { type: 'string', format: 'date-time' }
                }
              })
            }
          }
        }
      },
      '/api/health/db': {
        get: {
          tags: ['Health'],
          summary: '[Sync] PostgreSQL connectivity check',
          responses: {
            200: {
              description: 'PostgreSQL connection succeeded',
              content: jsonSchema({
                type: 'object',
                properties: {
                  status: { type: 'string', example: 'connected' },
                  configured: { type: 'boolean', example: true },
                  database: { type: 'string', example: 'chip' },
                  user: { type: 'string', example: 'chip_app' }
                }
              })
            },
            503: { description: 'PostgreSQL is not configured or unreachable' }
          }
        }
      },
      '/api/m1/capabilities': {
        get: {
          tags: ['M1 Capabilities'],
          summary: '[Sync] M1 implementation, parent-managed/child-primary strategy, and sandbox readiness',
          responses: {
            200: {
              description: 'Sanitized M1 configuration and workflow status',
              content: jsonSchema({
                type: 'object',
                properties: {
                  milestone: { type: 'string', example: 'M1' },
                  prototypeMode: { type: 'string', example: 'sandbox' },
                  identityStrategy: { type: 'string', example: 'parent_managed_child_primary' },
                  integratorClassification: { type: 'string', enum: ['unconfirmed', 'private', 'government'] },
                  consentWordingsFinalized: { type: 'boolean' },
                  childAbhaEnabled: { type: 'boolean' },
                  sandboxCredentialsConfigured: { type: 'boolean' },
                  databaseConfigured: { type: 'boolean' },
                  operations: { type: 'object' }
                }
              })
            }
          }
        }
      },
      '/api/abdm/foundation/status': {
        get: {
          tags: ['M1 Capabilities'],
          summary: '[Sync] Sanitized ABDM gateway session and certificate cache status (non-secret)',
          responses: {
            200: {
              description: 'Gateway session and public certificate cache status',
              content: jsonSchema({
                type: 'object',
                properties: {
                  environment: { type: 'string', example: 'sandbox' },
                  gatewayBaseUrl: { type: 'string', example: 'https://dev.abdm.gov.in' },
                  abhaBaseUrl: { type: 'string', example: 'https://abhasbx.abdm.gov.in' },
                  cmId: { type: 'string', example: 'sbx' },
                  gatewaySession: { type: 'object' },
                  certificate: { type: 'object' }
                }
              })
            }
          }
        }
      },

      // --- M1 Parent Account ---
      '/api/m1/account/register/request-otp': {
        post: {
          tags: ['M1 Parent Account'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Request mobile OTP to register a Parent/Guardian CHIP account (no Aadhaar; returns 503 if no SMS provider configured)',
          requestBody: {
            required: true,
            content: jsonSchema({
              type: 'object',
              required: ['fullName', 'mobile'],
              properties: {
                fullName: { type: 'string', example: 'Meera Rao' },
                mobile: { type: 'string', pattern: '^\\d{10}$', example: '9876543210' },
                email: { type: 'string', format: 'email', nullable: true }
              }
            })
          },
          responses: {
            200: { description: 'Verification challenge created and dispatched to configured SMS provider' },
            400: { description: 'Missing/invalid fullName or mobile number' },
            401: { description: 'Operator authentication required' },
            503: { description: 'CHIP-SMS-DELIVERY-NOT-CONFIGURED: No SMS delivery provider configured' }
          }
        }
      },
      '/api/m1/account/register/verify': {
        post: {
          tags: ['M1 Parent Account'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Verify mobile OTP and create/activate Parent/Guardian CHIP account',
          requestBody: {
            required: true,
            content: jsonSchema({
              type: 'object',
              required: ['challengeId', 'otp'],
              properties: {
                challengeId: { type: 'string', format: 'uuid' },
                otp: { type: 'string', pattern: '^\\d{6}$', format: 'password' }
              }
            })
          },
          responses: {
            201: { description: 'Parent CHIP account registered and mobile verified' },
            400: { description: 'Invalid OTP' },
            404: { description: 'Challenge expired or not found' },
            429: { description: 'Maximum OTP attempts exceeded' }
          }
        }
      },
      '/api/m1/account/login/request-otp': {
        post: {
          tags: ['M1 Parent Account'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Request mobile OTP to sign in to a registered Parent CHIP account (returns 503 if no SMS provider configured)',
          requestBody: {
            required: true,
            content: jsonSchema({
              type: 'object',
              required: ['mobile'],
              properties: { mobile: { type: 'string', pattern: '^\\d{10}$', example: '9876543210' } }
            })
          },
          responses: {
            200: { description: 'Login OTP challenge dispatched' },
            400: { description: 'Missing/invalid mobile number' },
            403: { description: 'Registered mobile not verified' },
            404: { description: 'Account not found' },
            503: { description: 'CHIP-SMS-DELIVERY-NOT-CONFIGURED' }
          }
        }
      },
      '/api/m1/account/login/verify': {
        post: {
          tags: ['M1 Parent Account'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Verify mobile OTP and sign in to Parent CHIP account',
          requestBody: {
            required: true,
            content: jsonSchema({
              type: 'object',
              required: ['challengeId', 'otp'],
              properties: { challengeId: { type: 'string', format: 'uuid' }, otp: { type: 'string', format: 'password' } }
            })
          },
          responses: { 200: { description: 'Authenticated parent CHIP session and children' }, 400: { description: 'Invalid OTP' }, 404: { description: 'Challenge/account not found' } }
        }
      },
      '/api/m1/account/recover/request-otp': {
        post: {
          tags: ['M1 Parent Account'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Request mobile OTP for Parent CHIP account recovery (returns 503 if no SMS provider configured)',
          requestBody: {
            required: true,
            content: jsonSchema({ type: 'object', required: ['mobile'], properties: { mobile: { type: 'string', example: '9876543210' } } })
          },
          responses: { 200: { description: 'Recovery OTP dispatched' }, 404: { description: 'Account not found' }, 503: { description: 'CHIP-SMS-DELIVERY-NOT-CONFIGURED' } }
        }
      },
      '/api/m1/account/recover/verify': {
        post: {
          tags: ['M1 Parent Account'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Verify mobile OTP and recover Parent CHIP account',
          requestBody: {
            required: true,
            content: jsonSchema({ type: 'object', required: ['challengeId', 'otp'], properties: { challengeId: { type: 'string', format: 'uuid' }, otp: { type: 'string', format: 'password' } } })
          },
          responses: { 200: { description: 'Account recovered' }, 400: { description: 'Invalid OTP' } }
        }
      },
      '/api/m1/account/link-abha': {
        post: {
          tags: ['M1 Parent Account'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Link an authenticated parent ABHA profile (via X-token) to an existing Parent CHIP account',
          requestBody: {
            required: true,
            content: jsonSchema({
              type: 'object',
              properties: {
                accountSessionId: { type: 'string', format: 'uuid' },
                guardianId: { type: 'string', format: 'uuid' },
                authSessionId: { type: 'string', format: 'uuid' },
                enrolmentId: { type: 'string', format: 'uuid' }
              }
            })
          },
          responses: { 200: { description: 'Parent ABHA linked' }, 400: { description: 'Active parent account required' }, 409: { description: 'ABHA already linked to another parent account' } }
        }
      },

      // --- M1 Enrolment (Adult / Parent ABHA) ---
      '/api/m1/enrol/consent': {
        get: {
          tags: ['M1 Enrolment'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Retrieve ABHA enrolment Terms & Conditions (v1.4) and integrator classification status',
          responses: { 200: { description: 'Consent template metadata' }, 401: { description: 'Operator auth required' } }
        }
      },
      '/api/m1/enrol/aadhaar/otp': {
        post: {
          tags: ['M1 Enrolment'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Request adult Aadhaar OTP for parent ABHA creation (Aadhaar RSA-encrypted in transit; never persisted)',
          requestBody: {
            required: true,
            content: jsonSchema({
              type: 'object',
              required: ['aadhaarNumber', 'consentAccepted'],
              properties: {
                aadhaarNumber: { type: 'string', format: 'password', description: '12-digit transient synthetic/user Aadhaar' },
                consentAccepted: { type: 'boolean', example: true },
                consentCode: { type: 'string', example: 'abha-enrollment' },
                consentVersion: { type: 'string', example: '1.4' }
              }
            })
          },
          responses: { 200: { description: 'OTP requested; returns enrolmentId' }, 400: { description: 'Missing consent or invalid Aadhaar' }, 401: { description: 'Operator auth required' } }
        }
      },
      '/api/m1/enrol/aadhaar/resend-otp': {
        post: {
          tags: ['M1 Enrolment'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Resend adult Aadhaar OTP reusing txnId (60s cooldown, max 2 resends)',
          requestBody: { required: true, content: jsonSchema({ type: 'object', required: ['enrolmentId'], properties: { enrolmentId: { type: 'string', format: 'uuid' } } }) },
          responses: { 200: { description: 'OTP resent' }, 429: { description: 'Cooldown or limit exceeded' } }
        }
      },
      '/api/m1/enrol/aadhaar/verify': {
        post: {
          tags: ['M1 Enrolment'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Verify Aadhaar OTP (/enrol/byAadhaar), clear transient Aadhaar from memory, and store parent ABHA profile',
          requestBody: {
            required: true,
            content: jsonSchema({
              type: 'object',
              required: ['enrolmentId', 'otp'],
              properties: {
                enrolmentId: { type: 'string', format: 'uuid' },
                otp: { type: 'string', format: 'password' },
                mobile: { type: 'string', nullable: true },
                guardianId: { type: 'string', format: 'uuid', nullable: true }
              }
            })
          },
          responses: { 200: { description: 'Parent ABHA created or existing ABHA returned' }, 422: { description: 'Invalid OTP' } }
        }
      },
      '/api/m1/enrol/mobile/request-otp': {
        post: {
          tags: ['M1 Enrolment'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Optional: send ABDM OTP to verify communication mobile during enrolment',
          requestBody: { required: true, content: jsonSchema({ type: 'object', required: ['enrolmentId', 'mobile'], properties: { enrolmentId: { type: 'string', format: 'uuid' }, mobile: { type: 'string' } } }) },
          responses: { 200: { description: 'Communication mobile OTP requested' } }
        }
      },
      '/api/m1/enrol/mobile/verify': {
        post: {
          tags: ['M1 Enrolment'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Optional: verify communication mobile OTP (enrollment/auth/byAbdm)',
          requestBody: { required: true, content: jsonSchema({ type: 'object', required: ['enrolmentId', 'otp'], properties: { enrolmentId: { type: 'string', format: 'uuid' }, otp: { type: 'string', format: 'password' } } }) },
          responses: { 200: { description: 'Communication mobile verified' } }
        }
      },
      '/api/m1/enrol/abha-address/suggestions': {
        get: {
          tags: ['M1 Enrolment'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Fetch ABHA address suggestions for an active enrolmentId',
          parameters: [{ name: 'enrolmentId', in: 'query', required: true, schema: { type: 'string', format: 'uuid' } }],
          responses: { 200: { description: 'Suggested ABHA addresses' } }
        }
      },
      '/api/m1/enrol/abha-address': {
        post: {
          tags: ['M1 Enrolment'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Claim preferred ABHA address for an active enrolmentId',
          requestBody: { required: true, content: jsonSchema({ type: 'object', required: ['enrolmentId', 'abhaAddress'], properties: { enrolmentId: { type: 'string', format: 'uuid' }, abhaAddress: { type: 'string' }, preferred: { type: 'boolean', default: true } } }) },
          responses: { 200: { description: 'Preferred ABHA address saved' } }
        }
      },
      '/api/m1/enrol/child': {
        post: {
          tags: ['M1 Enrolment'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Legacy Child ABHA stub endpoint (blocked with 403 unless NHA government approval is enabled)',
          responses: { 403: { description: 'Disabled pending NHA government integrator approval' } }
        }
      },

      // --- M1 Authentication (Existing ABHA) ---
      '/api/m1/auth/aadhaar/otp': {
        post: {
          tags: ['M1 Authentication'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Initiate existing ABHA Aadhaar OTP login (transient encrypted Aadhaar)',
          requestBody: { required: true, content: jsonSchema({ type: 'object', required: ['aadhaarNumber'], properties: { aadhaarNumber: { type: 'string', format: 'password' } } }) },
          responses: { 200: { description: 'OTP sent; returns authSessionId' } }
        }
      },
      '/api/m1/auth/aadhaar/verify': {
        post: {
          tags: ['M1 Authentication'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Verify Aadhaar login OTP and retain X-token server-side',
          requestBody: { required: true, content: jsonSchema({ type: 'object', required: ['authSessionId', 'otp'], properties: { authSessionId: { type: 'string', format: 'uuid' }, otp: { type: 'string', format: 'password' } } }) },
          responses: { 200: { description: 'Authenticated' }, 404: { description: 'No ABHA linked to Aadhaar' }, 422: { description: 'Invalid OTP' } }
        }
      },
      '/api/m1/auth/mobile/otp': {
        post: {
          tags: ['M1 Authentication'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Initiate existing ABHA Mobile OTP login',
          requestBody: { required: true, content: jsonSchema({ type: 'object', required: ['mobile'], properties: { mobile: { type: 'string' } } }) },
          responses: { 200: { description: 'OTP sent; returns authSessionId' } }
        }
      },
      '/api/m1/auth/mobile/verify': {
        post: {
          tags: ['M1 Authentication'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Verify Mobile OTP and return ABHA account choices (stores T-token server-side)',
          requestBody: { required: true, content: jsonSchema({ type: 'object', required: ['authSessionId', 'otp'], properties: { authSessionId: { type: 'string', format: 'uuid' }, otp: { type: 'string', format: 'password' } } }) },
          responses: { 200: { description: 'Account selection required' } }
        }
      },
      '/api/m1/auth/mobile/select-user': {
        post: {
          tags: ['M1 Authentication'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Complete Mobile OTP login by selecting parent ABHA account (login/verify/user)',
          requestBody: { required: true, content: jsonSchema({ type: 'object', required: ['authSessionId', 'abhaNumber'], properties: { authSessionId: { type: 'string', format: 'uuid' }, abhaNumber: { type: 'string' } } }) },
          responses: { 200: { description: 'Authenticated with server-side X-token' } }
        }
      },
      '/api/m1/auth/resend-otp': {
        post: {
          tags: ['M1 Authentication'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Resend login OTP reusing txnId (60s cooldown, max 2 resends)',
          requestBody: { required: true, content: jsonSchema({ type: 'object', required: ['authSessionId'], properties: { authSessionId: { type: 'string', format: 'uuid' } } }) },
          responses: { 200: { description: 'OTP resent' }, 429: { description: 'Cooldown or limit reached' } }
        }
      },
      '/api/m1/auth/refresh': {
        post: {
          tags: ['M1 Authentication'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Refresh ABHA user X-token using server-side R-token',
          requestBody: { required: true, content: jsonSchema({ type: 'object', required: ['authSessionId'], properties: { authSessionId: { type: 'string', format: 'uuid' } } }) },
          responses: { 200: { description: 'User X-token refreshed' } }
        }
      },

      // --- M1 Profile, Guardians & Child Identity ---
      '/api/m1/profile/abha': {
        get: {
          tags: ['M1 Profile & Child Link'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Fetch ABHA profile from ABDM and sync parent/guardian record in PostgreSQL',
          parameters: [
            { name: 'authSessionId', in: 'query', schema: { type: 'string', format: 'uuid' } },
            { name: 'enrolmentId', in: 'query', schema: { type: 'string', format: 'uuid' } },
            { name: 'guardianId', in: 'query', schema: { type: 'string', format: 'uuid' } }
          ],
          responses: { 200: { description: 'Guardian profile and linked children' }, 409: { description: 'ABHA already linked to another guardian' } }
        }
      },
      '/api/m1/guardians': {
        get: {
          tags: ['M1 Profile & Child Link'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] List registered parent/guardian accounts (non-sensitive fields only for clinic child-registration selector)',
          responses: { 200: { description: 'Array of guardian summaries' }, 401: { description: 'Operator auth required' } }
        }
      },
      '/api/m1/guardians/{guardianId}': {
        get: {
          tags: ['M1 Profile & Child Link'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Retrieve parent/guardian summary and dependent child records',
          parameters: [{ name: 'guardianId', in: 'path', required: true, schema: { $ref: '#/components/schemas/UuidParam' } }],
          responses: { 200: { description: 'Guardian and linked children' }, 400: { description: 'Invalid UUID' }, 403: { description: 'Forbidden (anti-IDOR)' }, 404: { description: 'Not found' } }
        }
      },
      '/api/m1/guardians/{guardianId}/children': {
        post: {
          tags: ['M1 Profile & Child Link'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Register or link a child patient record to a parent/guardian account (never copies guardian ABHA)',
          parameters: [{ name: 'guardianId', in: 'path', required: true, schema: { $ref: '#/components/schemas/UuidParam' } }],
          requestBody: {
            required: true,
            content: jsonSchema({
              type: 'object',
              required: ['fullName', 'dateOfBirth', 'gender'],
              properties: {
                fullName: { type: 'string', example: 'Aarav Rao' },
                dateOfBirth: { type: 'string', format: 'date', example: '2022-05-14' },
                gender: { type: 'string', enum: ['M', 'F', 'O'] },
                relationship: { type: 'string', example: 'mother' }
              }
            })
          },
          responses: { 201: { description: 'Child created and linked' }, 200: { description: 'Existing child linked' }, 400: { description: 'Invalid child payload' } }
        }
      },
      '/api/m1/guardians/{guardianId}/children/sync-abha': {
        post: {
          tags: ['M1 Profile & Child Link'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Sync child ABHA accounts under parent ABHA (requires NHA government + BENEFIT_NAME eligibility)',
          parameters: [{ name: 'guardianId', in: 'path', required: true, schema: { $ref: '#/components/schemas/UuidParam' } }],
          responses: { 200: { description: 'Matched children synced' }, 403: { description: 'CHIP-CHILD-ABHA-UNAVAILABLE' } }
        }
      },
      '/api/m1/children': {
        post: {
          tags: ['M1 Profile & Child Link'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Register a child patient profile under a parent/guardian account (guardianId required; no ABHA required)',
          requestBody: {
            required: true,
            content: jsonSchema({
              type: 'object',
              required: ['guardianId', 'fullName', 'dateOfBirth', 'gender'],
              properties: {
                guardianId: { type: 'string', format: 'uuid' },
                fullName: { type: 'string', example: 'Ananya Verma' },
                dateOfBirth: { type: 'string', format: 'date', example: '2023-11-02' },
                gender: { type: 'string', enum: ['M', 'F', 'O'] },
                relationship: { type: 'string', example: 'father' },
                nomineeRole: { type: 'string', example: 'nominee_guardian' },
                parentConsent: { type: 'boolean' }
              }
            })
          },
          responses: { 201: { description: 'Child patient registered' }, 400: { description: 'Missing guardianId or invalid child data' }, 404: { description: 'Guardian not found' } }
        }
      },
      '/api/m1/children/{childId}': {
        get: {
          tags: ['M1 Profile & Child Link'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Get child patient profile and authorised guardians',
          parameters: [{ name: 'childId', in: 'path', required: true, schema: { $ref: '#/components/schemas/UuidParam' } }],
          responses: { 200: { description: 'Child profile and linked guardians' }, 404: { description: 'Child not found' } }
        }
      },
      '/api/m1/children/{childId}/guardians': {
        post: {
          tags: ['M1 Profile & Child Link'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Associate an additional authorised guardian/nominee with a child',
          parameters: [{ name: 'childId', in: 'path', required: true, schema: { $ref: '#/components/schemas/UuidParam' } }],
          requestBody: {
            required: true,
            content: jsonSchema({
              type: 'object',
              required: ['guardianId'],
              properties: {
                guardianId: { type: 'string', format: 'uuid' },
                relationship: { type: 'string', example: 'father' },
                nomineeRole: { type: 'string', example: 'secondary_guardian' },
                isPrimary: { type: 'boolean', default: false },
                parentConsent: { type: 'boolean', default: false }
              }
            })
          },
          responses: { 200: { description: 'Guardian associated' }, 404: { description: 'Child or guardian not found' } }
        }
      },
      '/api/m1/children/{childId}/abha/enrol': {
        post: {
          tags: ['M1 Profile & Child Link'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Attempt Child ABHA enrolment (blocked with 403 CHIP-CHILD-ABHA-UNAVAILABLE unless NHA government + BENEFIT_NAME eligible)',
          parameters: [{ name: 'childId', in: 'path', required: true, schema: { $ref: '#/components/schemas/UuidParam' } }],
          requestBody: {
            required: true,
            content: jsonSchema({
              type: 'object',
              properties: {
                guardianId: { type: 'string', format: 'uuid' },
                authSessionId: { type: 'string', format: 'uuid' },
                enrolmentId: { type: 'string', format: 'uuid' },
                parentConsent: { type: 'boolean' }
              }
            })
          },
          responses: { 201: { description: 'Child ABHA created' }, 403: { description: 'Unavailable under current eligibility' } }
        }
      },
      '/api/m1/children/{childId}/abha/link-verified': {
        post: {
          tags: ['M1 Profile & Child Link'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Link an existing child ABHA only after official ABDM X-token verification (rejects guardian ABHA)',
          parameters: [{ name: 'childId', in: 'path', required: true, schema: { $ref: '#/components/schemas/UuidParam' } }],
          requestBody: {
            required: true,
            content: jsonSchema({
              type: 'object',
              properties: {
                childAuthSessionId: { type: 'string', format: 'uuid' },
                childEnrolmentId: { type: 'string', format: 'uuid' }
              }
            })
          },
          responses: { 200: { description: 'Verified child ABHA linked' }, 400: { description: 'Verification required or guardian ABHA mismatch' }, 409: { description: 'ABHA already linked to another child' } }
        }
      },

      // --- M2 HIP ---
      '/api/m2/readiness': { get: { tags: ['M2 HIP Linking'], security: OPERATOR_SECURITY, summary: '[Sync] Check M2 HIP facility ID and callback readiness', responses: { 200: { description: 'Readiness summary' } } } },
      '/api/m2/dashboard': { get: { tags: ['M2 HIP Linking'], security: OPERATOR_SECURITY, summary: '[Sync] Fetch M2 link tokens, link requests, consents, data requests, and callback deliveries', responses: { 200: { description: 'M2 dashboard state' } } } },
      '/api/m2/children': { get: { tags: ['M2 Clinical Records & FHIR'], security: OPERATOR_SECURITY, summary: '[Sync] List registered children eligible for care contexts and clinical records', responses: { 200: { description: 'Registered children' } } } },
      '/api/m2/care-contexts': {
        get: {
          tags: ['M2 Clinical Records & FHIR'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] List care contexts and their linking status',
          parameters: [
            { name: 'childId', in: 'query', schema: { $ref: '#/components/schemas/UuidParam' } },
            { name: 'linkStatus', in: 'query', schema: { type: 'string' } }
          ],
          responses: { 200: { description: 'Care contexts' }, 400: { description: 'Invalid childId UUID' } }
        }
      },
      '/api/m2/records': {
        get: {
          tags: ['M2 Clinical Records & FHIR'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] List clinical health records',
          parameters: [
            { name: 'childId', in: 'query', schema: { $ref: '#/components/schemas/UuidParam' } },
            { name: 'careContextId', in: 'query', schema: { $ref: '#/components/schemas/UuidParam' } }
          ],
          responses: { 200: { description: 'Health records' } }
        },
        post: {
          tags: ['M2 Clinical Records & FHIR'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Create a child clinical record and generate/validate its NRCeS FHIR R4 DocumentBundle (Patient=child, RelatedPerson=guardian)',
          requestBody: {
            required: true,
            content: jsonSchema({
              type: 'object',
              required: ['childId', 'hiType', 'title', 'practitionerName'],
              properties: {
                childId: { type: 'string', format: 'uuid' },
                hiType: { type: 'string', enum: ['ImmunizationRecord', 'WellnessRecord', 'OPConsultRecord'] },
                title: { type: 'string', example: 'BCG Childhood Immunisation' },
                practitionerName: { type: 'string', example: 'Dr. Kavita Iyer' },
                visitDate: { type: 'string', format: 'date-time' },
                clinicalData: { type: 'object' }
              }
            })
          },
          responses: { 201: { description: 'Care context and validated FHIR record stored' }, 400: { description: 'Validation error' } }
        }
      },
      '/api/m2/records/{id}': {
        get: {
          tags: ['M2 Clinical Records & FHIR'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Inspect a single health record and its stored FHIR R4 DocumentBundle',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { $ref: '#/components/schemas/UuidParam' } }],
          responses: { 200: { description: 'Health record and FHIR bundle' }, 404: { description: 'Not found' } }
        }
      },
      '/api/m2/fhir/validate': {
        post: {
          tags: ['M2 Clinical Records & FHIR'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Validate a FHIR DocumentBundle offline against CHIP 5-level validator (fullIgConformance: false)',
          requestBody: { required: true, content: jsonSchema({ type: 'object', required: ['bundle'], properties: { bundle: { type: 'object' }, hiType: { type: 'string' } } }) },
          responses: { 200: { description: 'Valid DocumentBundle' }, 400: { description: 'Validation errors' } }
        }
      },
      '/api/m2/link-token/generate': {
        post: {
          tags: ['M2 HIP Linking'],
          security: OPERATOR_SECURITY,
          summary: '[Async 202 / Sync 200 reuse] Generate or reuse HIP link token (blocks guardian ABHA substitution)',
          requestBody: { required: true, content: jsonSchema({ type: 'object', required: ['abhaAddress', 'name', 'gender', 'yearOfBirth'], properties: { childId: { type: 'string', format: 'uuid' }, abhaAddress: { type: 'string' }, abhaNumber: { type: 'string' }, name: { type: 'string' }, gender: { type: 'string' }, yearOfBirth: { type: 'integer' } } }) },
          responses: { 200: { description: 'Reused active link token' }, 202: { description: 'Accepted by ABDM; awaiting on-generate-token callback' }, 400: { description: 'Validation or GUARDIAN_CHILD_ABHA_MISMATCH' } }
        }
      },
      '/api/m2/link/carecontext': {
        post: {
          tags: ['M2 HIP Linking'],
          security: OPERATOR_SECURITY,
          summary: '[Async 202] Initiate HIP-initiated care context linking (/api/hiecm/hip/v3/link/carecontext)',
          requestBody: { required: true, content: jsonSchema({ type: 'object', required: ['abhaAddress', 'careContextReferences'], properties: { childId: { type: 'string', format: 'uuid' }, abhaAddress: { type: 'string' }, careContextReferences: { type: 'array', items: { type: 'string' } } } }) },
          responses: { 202: { description: 'Accepted; awaiting /api/v3/link/on_carecontext' }, 400: { description: 'Missing link token or GUARDIAN_CHILD_ABHA_MISMATCH' } }
        }
      },
      '/api/m2/notifications/{transactionId}/retry': {
        post: {
          tags: ['M2 HIP Linking'],
          security: OPERATOR_SECURITY,
          summary: '[Async 202] Retry pending or failed ABDM HIP transfer status notification (/health-information/notify)',
          parameters: [{ name: 'transactionId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { 202: { description: 'Notification retried' }, 404: { description: 'Unknown transactionId' }, 502: { description: 'Outbound gateway notification failed' } }
        }
      },
      '/api/m2/link/context/notify': {
        post: {
          tags: ['M2 HIP Linking'],
          security: OPERATOR_SECURITY,
          summary: '[Async 202] Notify ABDM CM of new HI types on an already linked care context (/api/hiecm/hip/v3/link/context/notify)',
          requestBody: { required: true, content: jsonSchema({ type: 'object', required: ['abhaAddress', 'careContextReference'], properties: { abhaAddress: { type: 'string' }, careContextReference: { type: 'string' }, hiTypes: { type: 'array', items: { type: 'string' } } } }) },
          responses: { 202: { description: 'Accepted' }, 400: { description: 'Validation error or GUARDIAN_CHILD_ABHA_MISMATCH' }, 404: { description: 'Care context not found' } }
        }
      },
      '/api/m2/link/sms/notify': {
        post: {
          tags: ['M2 HIP Linking'],
          security: OPERATOR_SECURITY,
          summary: '[Async 202] Request ABDM HIP deep-link SMS notification (/api/hiecm/hip/v3/link/patient/links/sms/notify2)',
          requestBody: { required: true, content: jsonSchema({ type: 'object', required: ['phoneNo'], properties: { phoneNo: { type: 'string', example: '+919876543210' } } }) },
          responses: { 202: { description: 'Accepted by ABDM' }, 400: { description: 'Invalid phoneNo' } }
        }
      },

      // --- M2 Callbacks (External ABDM Gateway -> CHIP) ---
      '/api/v3/hip/token/on-generate-token': { post: { tags: ['M2 ABDM Callbacks'], summary: '[Callback] ABDM delivers HIP linkToken', parameters: callbackHeaders('x-hip-id'), responses: { 202: { description: 'Processed' }, 401: { description: 'Missing/invalid Bearer' }, 403: { description: 'X-HIP-ID or requestId mismatch' } } } },
      '/api/v3/link/on_carecontext': { post: { tags: ['M2 ABDM Callbacks'], summary: '[Callback] ABDM confirms HIP care-context link', parameters: callbackHeaders('x-hip-id'), responses: { 202: { description: 'Processed' } } } },
      '/api/v3/hip/patient/care-context/discover': { post: { tags: ['M2 ABDM Callbacks'], summary: '[Callback] User-initiated patient/care-context discovery -> outbox on-discover (X-HIU-ID)', parameters: callbackHeaders('x-hip-id'), responses: { 202: { description: 'Processed' }, 502: { description: 'ack_failed' } } } },
      '/api/v3/hip/link/care-context/init': { post: { tags: ['M2 ABDM Callbacks'], summary: '[Callback] User-initiated link init -> generates scrypt OTP (no SMS provider integrated)', parameters: callbackHeaders('x-hip-id'), responses: { 202: { description: 'Init answered' }, 502: { description: 'ack_failed' } } } },
      '/api/v3/hip/link/care-context/confirm': { post: { tags: ['M2 ABDM Callbacks'], summary: '[Callback] User-initiated link OTP confirmation -> outbox on-confirm', parameters: callbackHeaders('x-hip-id'), responses: { 202: { description: 'Confirm answered' }, 502: { description: 'ack_failed' } } } },
      '/api/v3/consent/request/hip/notify': { post: { tags: ['M2 ABDM Callbacks'], summary: '[Callback] HIP consent artefact GRANTED/REVOKED/EXPIRED notification', parameters: callbackHeaders('x-hip-id'), responses: { 202: { description: 'Persisted and acknowledged' }, 502: { description: 'ack_failed' } } } },
      '/api/v3/hip/health-information/request': { post: { tags: ['M2 ABDM Callbacks'], summary: '[Callback] Health information request -> Curve25519+AES-GCM push to HIU dataPushUrl', parameters: callbackHeaders('x-hip-id'), responses: { 202: { description: 'Acknowledged and push initiated' } } } },

      // --- M3 HIU ---
      '/api/m3/readiness': { get: { tags: ['M3 HIU Consent & Data Flow'], security: OPERATOR_SECURITY, summary: '[Sync] Check M3 HIU ID, dataPushUrl, and callback readiness', responses: { 200: { description: 'Readiness summary' } } } },
      '/api/m3/dashboard': { get: { tags: ['M3 HIU Consent & Data Flow'], security: OPERATOR_SECURITY, summary: '[Sync] Fetch M3 consent requests, artefacts, data requests, and received records', responses: { 200: { description: 'M3 dashboard state' } } } },
      '/api/m3/consent-requests': {
        post: {
          tags: ['M3 HIU Consent & Data Flow'],
          security: OPERATOR_SECURITY,
          summary: '[Async 202] Initiate ABDM HIU consent request (/api/hiecm/consent/v3/request/init)',
          requestBody: { required: true, content: jsonSchema({ type: 'object', required: ['patientAbhaAddress', 'hiTypes', 'dateFrom', 'dateTo', 'requestExpiry', 'dataEraseAt'], properties: { childId: { type: 'string', format: 'uuid' }, patientAbhaAddress: { type: 'string' }, purposeCode: { type: 'string', enum: ['CAREMGT', 'BTG', 'PUBHLTH', 'HPAYMT', 'DSRCH', 'PATRQT'] }, hiTypes: { type: 'array', items: { type: 'string' } }, dateFrom: { type: 'string', format: 'date-time' }, dateTo: { type: 'string', format: 'date-time' }, requestExpiry: { type: 'string', format: 'date-time' }, consentExpiry: { type: 'string', format: 'date-time' }, dataEraseAt: { type: 'string', format: 'date-time' } } }) },
          responses: { 202: { description: 'Accepted by ABDM; awaiting /v3/hiu/consent/request/on-init' }, 400: { description: 'Validation error or GUARDIAN_CHILD_ABHA_MISMATCH' } }
        }
      },
      '/api/m3/consent-artefacts/{artefactId}/fetch': { post: { tags: ['M3 HIU Consent & Data Flow'], security: OPERATOR_SECURITY, summary: '[Async 202] Fetch consent artefact details (/api/hiecm/consent/v3/fetch)', parameters: [{ name: 'artefactId', in: 'path', required: true, schema: { type: 'string' } }], responses: { 202: { description: 'Accepted; awaiting /v3/hiu/consent/on-fetch' } } } },
      '/api/m3/health-information/request': { post: { tags: ['M3 HIU Consent & Data Flow'], security: OPERATOR_SECURITY, summary: '[Async 202] Request health information using a GRANTED consent artefact (stores AES-GCM encrypted Curve25519 key)', requestBody: { required: true, content: jsonSchema({ type: 'object', required: ['artefactId', 'dateFrom', 'dateTo'], properties: { artefactId: { type: 'string' }, dateFrom: { type: 'string', format: 'date-time' }, dateTo: { type: 'string', format: 'date-time' } } }) }, responses: { 202: { description: 'Accepted; awaiting /v3/hiu/health-information/on-request' } } } },
      '/api/m3/data-push': { post: { tags: ['M3 HIU Consent & Data Flow'], summary: '[Public External Push] Separate HIU dataPushUrl endpoint receiving encrypted FHIR bundles directly from external HIPs', responses: { 202: { description: '8-stage decryption, FHIR validation, persistence, and receipt notification completed' }, 400: { description: 'Malformed payload or failed decryption' } } } },
      '/api/m3/received-records': { get: { tags: ['M3 HIU Consent & Data Flow'], security: OPERATOR_SECURITY, summary: '[Sync] List decrypted received health records', responses: { 200: { description: 'Received records' } } } },
      '/api/m3/received-records/{id}': { get: { tags: ['M3 HIU Consent & Data Flow'], security: OPERATOR_SECURITY, summary: '[Sync] Inspect a single decrypted received FHIR DocumentBundle', parameters: [{ name: 'id', in: 'path', required: true, schema: { $ref: '#/components/schemas/UuidParam' } }], responses: { 200: { description: 'Received record with FHIR bundle' }, 404: { description: 'Not found' } } } },
      '/api/m3/notifications/{transactionId}/retry': { post: { tags: ['M3 HIU Consent & Data Flow'], security: OPERATOR_SECURITY, summary: '[Async 202] Retry pending/failed ABDM HIU receipt notification', parameters: [{ name: 'transactionId', in: 'path', required: true, schema: { type: 'string' } }], responses: { 202: { description: 'Notification retried' }, 404: { description: 'Unknown transaction' } } } },
      '/api/m3/retention/cleanup': { post: { tags: ['M3 HIU Consent & Data Flow'], security: OPERATOR_SECURITY, summary: '[Sync / Admin Only] Erase expired received FHIR bundles and ephemeral keys past dataEraseAt', responses: { 200: { description: 'Retention cleanup summary' }, 401: { description: 'Operator auth required' }, 403: { description: 'Forbidden: admin role required' } } } },

      // --- M3 Callbacks ---
      '/api/v3/hiu/consent/request/on-init': { post: { tags: ['M3 HIU Callbacks'], summary: '[Callback] ABDM returns consentRequest.id', parameters: callbackHeaders('x-hiu-id'), responses: { 202: { description: 'Processed' } } } },
      '/api/v3/hiu/consent/request/notify': { post: { tags: ['M3 HIU Callbacks'], summary: '[Callback] ABDM delivers GRANTED/DENIED/REVOKED/EXPIRED decision & consentArtefacts -> outbox hi/on-notify', parameters: callbackHeaders('x-hiu-id'), responses: { 202: { description: 'Processed' } } } },
      '/api/v3/hiu/consent/on-fetch': { post: { tags: ['M3 HIU Callbacks'], summary: '[Callback] ABDM delivers full consent artefact details', parameters: callbackHeaders('x-hiu-id'), responses: { 202: { description: 'Processed' } } } },
      '/api/v3/hiu/health-information/on-request': { post: { tags: ['M3 HIU Callbacks'], summary: '[Callback] ABDM returns health-information transactionId', parameters: callbackHeaders('x-hiu-id'), responses: { 202: { description: 'Processed' } } } },

      // --- M4 HPR & HFR ---
      '/api/m4/readiness': { get: { tags: ['M4 HPR & HFR Registries'], security: OPERATOR_SECURITY, summary: '[Sync] Check M4 NHPR credentials and Bridge ID readiness', responses: { 200: { description: 'Readiness status' } } } },
      '/api/m4/dashboard': { get: { tags: ['M4 HPR & HFR Registries'], security: OPERATOR_SECURITY, summary: '[Sync] Fetch M4 HPR sessions, professionals, HFR facilities, and Bridge links', responses: { 200: { description: 'M4 dashboard state' } } } },
      '/api/m4/hpr/aadhaar/link': { post: { tags: ['M4 HPR & HFR Registries'], security: OPERATOR_SECURITY, summary: '[Sync] Generate 5-minute external Aadhaar auth redirect URL (/aadhaar/generateLink)', responses: { 200: { description: 'Returns txnId and redirectUrl' } } } },
      '/api/m4/hpr/aadhaar/status': { post: { tags: ['M4 HPR & HFR Registries'], security: OPERATOR_SECURITY, summary: '[Sync] Poll Aadhaar auth status (/aadhaar/isAuthenticated)', responses: { 200: { description: 'Boolean authenticated state' }, 410: { description: '5-minute redirect link expired' } } } },
      '/api/m4/hpr/aadhaar/verify': { post: { tags: ['M4 HPR & HFR Registries'], security: OPERATOR_SECURITY, summary: '[Sync] Verify Aadhaar session and check HP-ID existence', responses: { 200: { description: 'KYC profile and HP-ID status' } } } },
      '/api/m4/hpr/hpid/create': { post: { tags: ['M4 HPR & HFR Registries'], security: OPERATOR_SECURITY, summary: '[Sync] Encrypt mobile via PKCS#1 and create 14-digit HP-ID', responses: { 201: { description: 'HP-ID created and hprToken retained server-side' } } } },
      '/api/m4/hpr/auth/password': { post: { tags: ['M4 HPR & HFR Registries'], security: OPERATOR_SECURITY, summary: '[Sync] Returning professional login via HP-ID and password (/v1/auth/authPassword)', responses: { 200: { description: 'Authenticated; hprToken stored server-side' } } } },
      '/api/m4/hpr/professionals': { post: { tags: ['M4 HPR & HFR Registries'], security: OPERATOR_SECURITY, summary: '[Sync] Register HPR professional profile (Doctor/Nurse/Pharmacist)', responses: { 201: { description: 'Professional registered' } } } },
      '/api/m4/hpr/lookup': { get: { tags: ['M4 HPR & HFR Registries'], security: OPERATOR_SECURITY, summary: '[Sync] Lookup registered professional by 14-digit HP-ID or mobile', parameters: [{ name: 'hprId', in: 'query', schema: { type: 'string' } }, { name: 'mobile', in: 'query', schema: { type: 'string' } }], responses: { 200: { description: 'Lookup result' } } } },
      '/api/m4/hpr/masters/{type}': {
        get: {
          tags: ['M4 HPR & HFR Registries'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Fetch NHPR master reference data',
          parameters: [{ name: 'type', in: 'path', required: true, schema: { type: 'string', enum: ['categories', 'states', 'medicalCouncils', 'nurseCouncils', 'systemsOfMedicine'] } }],
          responses: { 200: { description: 'Master data values' }, 400: { description: 'Unsupported type or missing credentials' }, 401: { description: 'Auth failure' } }
        }
      },
      '/api/m4/hfr/search': { post: { tags: ['M4 HPR & HFR Registries'], security: OPERATOR_SECURITY, summary: '[Sync] Search HFR facilities (/FacilityManagement/v1.5/facility/search)', responses: { 200: { description: 'Matching facilities' }, 400: { description: 'Invalid search bounds' } } } },
      '/api/m4/hfr/deduplicate': {
        post: {
          tags: ['M4 HPR & HFR Registries'],
          security: OPERATOR_SECURITY,
          summary: '[Sync] Check HFR address/facility deduplication (/search/address/filter/deduplicate)',
          requestBody: { required: true, content: jsonSchema({ type: 'object', required: ['name'], properties: { name: { type: 'string' }, address: { type: 'string' }, district: { type: 'string' }, subDistrict: { type: 'string' }, village: { type: 'string' }, geolocation: { type: 'string' }, facilityId: { type: 'string' } } }) },
          responses: { 200: { description: 'Deduplication check results' }, 400: { description: 'Missing facility name or district/address' } }
        }
      },
      '/api/m4/hfr/facilities/basic': { post: { tags: ['M4 HPR & HFR Registries'], security: OPERATOR_SECURITY, summary: '[Sync] HFR onboarding step 1: basic info (returns trackingId)', responses: { 201: { description: 'Draft facility saved' } } } },
      '/api/m4/hfr/facilities/additional': { post: { tags: ['M4 HPR & HFR Registries'], security: OPERATOR_SECURITY, summary: '[Sync] HFR onboarding step 2: additional info', responses: { 200: { description: 'Additional info saved' } } } },
      '/api/m4/hfr/facilities/detailed': { post: { tags: ['M4 HPR & HFR Registries'], security: OPERATOR_SECURITY, summary: '[Sync] HFR onboarding step 3: specialities & infrastructure', responses: { 200: { description: 'Detailed info saved' } } } },
      '/api/m4/hfr/facilities/submit': { post: { tags: ['M4 HPR & HFR Registries'], security: OPERATOR_SECURITY, summary: '[Sync] HFR onboarding step 4: submit facility out of Draft status', responses: { 200: { description: 'Facility submitted' } } } },
      '/api/m4/hfr/professional-links': { post: { tags: ['M4 HPR & HFR Registries'], security: OPERATOR_SECURITY, summary: '[Sync / Local Only] Associate an HPR professional with an HFR facility locally in CHIP PostgreSQL', responses: { 201: { description: 'Local workplace association created' } } } },
      '/api/m4/hfr/bridge-links': { post: { tags: ['M4 HPR & HFR Registries'], security: OPERATOR_SECURITY, summary: '[Sync / Admin Only] Link a submitted Facility ID to HIP/HIU Bridges (/v1/bridges/MutipleHRPAddUpdateServices)', responses: { 200: { description: 'Bridge services linked' }, 403: { description: 'Forbidden: admin role required' } } } }
    }
  };
}
