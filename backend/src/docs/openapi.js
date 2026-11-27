/**
 * OpenAPI 3.0.3 specification for CHIP backend (Phase 1 foundation).
 * Additional M1 endpoints will be documented incrementally as each phase is implemented.
 */
export function buildOpenApiSpec() {
  return {
    openapi: '3.0.3',
    info: {
      title: 'CHIP — Child Health Infrastructure Platform API',
      version: '0.5.0',
      description:
        'ABDM HIE-CM v3 sandbox prototype API (Milestone 1). Provides health, PostgreSQL readiness, M1 capability discovery, ABDM gateway/certificate foundation status, Parent/Guardian Aadhaar OTP enrolment, Aadhaar/Mobile OTP authentication, ABHA profile sync, and Guardian-to-Child internal association.'
    },
    servers: [
      {
        url: 'http://localhost:4000',
        description: 'Local development server'
      }
    ],
    tags: [
      { name: 'Health', description: 'Service and PostgreSQL readiness endpoints' },
      { name: 'M1 Capabilities', description: 'M1 identity configuration and sandbox readiness status' },
      { name: 'M1 Enrolment', description: 'Parent/Guardian Aadhaar OTP ABHA enrolment workflows' },
      { name: 'M1 Authentication', description: 'Aadhaar OTP and Mobile OTP ABHA login and token refresh' },
      { name: 'M1 Profile & Child Link', description: 'ABHA profile sync and Guardian-to-Child internal linkage' }
    ],
    paths: {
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
          summary: 'Register or link an internal child record to a verified guardian (keeps child_abha_number NULL)',
          parameters: [{ name: 'guardianId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { 201: { description: 'Child created and linked' }, 200: { description: 'Existing child linked' } }
        }
      }
    }
  };
}
