import { createTransactionStore } from './transactionStore.js';
import { createAbdmHttpClient } from './httpClient.js';
import { createGatewaySessionManager } from './gatewaySession.js';
import { createCertificateService } from './certificateService.js';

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
  const certificateService = createCertificateService({
    config,
    httpClient,
    gatewaySessionManager: gatewaySession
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
    getFoundationStatus
  };
}
