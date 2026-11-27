import { createTransactionStore } from './transactionStore.js';
import { createAbdmHttpClient } from './httpClient.js';
import { createGatewaySessionManager } from './gatewaySession.js';
import { createCertificateService } from './certificateService.js';
import { AbdmApiError } from './errorNormalizer.js';

/**
 * Composes Phase 2 ABDM gateway, certificate, RSA encryption, and transaction tracking services.
 */
export function createAbdmFoundation({
  config,
  dbPool = null,
  logger = null,
  fetchImpl = globalThis.fetch
}) {
  const transactionStore = createTransactionStore({ dbPool, logger });
  const httpClient = createAbdmHttpClient({
    fetchImpl,
    logger,
    transactionStore
  });
  const gatewaySession = createGatewaySessionManager({
    config,
    httpClient
  });

  /**
   * Executes an ABDM API call using the cached gateway token, refreshing the token at most once on 401.
   */
  async function callWithGatewayAuth({
    baseUrl,
    path,
    method = 'GET',
    headers = {},
    body = undefined,
    operationType,
    milestone = 'M1',
    idempotent = false
  }) {
    let token = await gatewaySession.getAccessToken();

    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        return await httpClient.request({
          baseUrl,
          path,
          method,
          headers: {
            ...headers,
            Authorization: `Bearer ${token}`
          },
          body,
          operationType,
          milestone,
          idempotent
        });
      } catch (err) {
        if (
          err instanceof AbdmApiError &&
          err.isAuthFailure &&
          err.abdmCode !== 'ABDM-1094' &&
          attempt === 1
        ) {
          gatewaySession.invalidateToken();
          token = await gatewaySession.getAccessToken({ forceRefresh: true });
          continue;
        }
        throw err;
      }
    }
  }

  const certificateService = createCertificateService({
    config,
    httpClient,
    gatewaySessionManager: gatewaySession,
    callWithGatewayAuth
  });

  function getFoundationStatus() {
    return {
      environment: config.abdm.env,
      gatewayBaseUrl: config.abdm.gatewayBaseUrl,
      abhaBaseUrl: config.abdm.abhaBaseUrl,
      cmId: config.abdm.cmId,
      gatewaySession: gatewaySession.getStatus(),
      certificate: certificateService.getStatus()
    };
  }

  return {
    transactionStore,
    httpClient,
    gatewaySession,
    certificateService,
    callWithGatewayAuth,
    getFoundationStatus
  };
}
