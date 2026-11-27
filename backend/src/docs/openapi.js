/**
 * OpenAPI 3.0.3 specification for CHIP backend (Phase 1 foundation).
 * Additional M1 endpoints will be documented incrementally as each phase is implemented.
 */
export function buildOpenApiSpec() {
  return {
    openapi: '3.0.3',
    info: {
      title: 'CHIP — Child Health Infrastructure Platform API',
      version: '0.2.0',
      description:
        'ABDM HIE-CM v3 sandbox prototype API. Provides health, PostgreSQL readiness, M1 capability discovery, and sanitized ABDM gateway/certificate foundation status.'
    },
    servers: [
      {
        url: 'http://localhost:4000',
        description: 'Local development server'
      }
    ],
    tags: [
      { name: 'Health', description: 'Service and PostgreSQL readiness endpoints' },
      { name: 'M1 Capabilities', description: 'M1 identity configuration and sandbox readiness status' }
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
      }
    }
  };
}
