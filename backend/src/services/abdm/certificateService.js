import { AbdmApiError } from './errorNormalizer.js';
import {
  encryptSensitiveField,
  resolveEncryptionPadding,
  toPemPublicKey
} from './rsaCrypto.js';

/**
 * Fetches, validates, caches, and applies the M1 ABHA public certificate
 * (`GET /abha/api/v3/profile/public/certificate`).
 */
export function createCertificateService({
  config,
  httpClient,
  gatewaySessionManager,
  callWithGatewayAuth = null,
  nowFn = () => Date.now()
}) {
  let cachedCert = null;
  let inFlightPromise = null;

  function isCacheValid() {
    return Boolean(cachedCert && nowFn() < cachedCert.expiresAtMs);
  }

  function invalidateCertificate() {
    cachedCert = null;
  }

  async function requestCertificate() {
    if (callWithGatewayAuth) {
      return callWithGatewayAuth({
        baseUrl: config.abdm.abhaBaseUrl,
        path: '/abha/api/v3/profile/public/certificate',
        method: 'GET',
        operationType: 'm1_public_certificate_get',
        milestone: 'M1',
        idempotent: true
      });
    }

    let token = await gatewaySessionManager.getAccessToken();
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        return await httpClient.request({
          baseUrl: config.abdm.abhaBaseUrl,
          path: '/abha/api/v3/profile/public/certificate',
          method: 'GET',
          headers: { Authorization: `Bearer ${token}` },
          operationType: 'm1_public_certificate_get',
          milestone: 'M1',
          idempotent: true
        });
      } catch (err) {
        if (err instanceof AbdmApiError && err.isAuthFailure && attempt === 1) {
          gatewaySessionManager.invalidateToken();
          token = await gatewaySessionManager.getAccessToken({ forceRefresh: true });
          continue;
        }
        throw err;
      }
    }
  }

  async function fetchCertificateWithAuthRetry() {
    const response = await requestCertificate();
    const payload = response.data;
    if (!payload || typeof payload !== 'object' || !payload.publicKey) {
      throw new AbdmApiError({
        message: 'ABDM certificate response missing publicKey.',
        httpStatus: 502,
        abdmCode: 'CHIP-ABDM-INVALID-CERT',
        abdmMessage: 'Certificate response missing publicKey.',
        requestId: response.requestId
      });
    }

    const pemPublicKey = toPemPublicKey(payload.publicKey);
    const encryptionAlgorithm = payload.encryptionAlgorithm;
    resolveEncryptionPadding(encryptionAlgorithm);

    const fetchedAtMs = nowFn();
    const ttlMs = config.abdm.certCacheTtlMs || 3600000;

    cachedCert = {
      pemPublicKey,
      encryptionAlgorithm,
      fetchedAtMs,
      expiresAtMs: fetchedAtMs + ttlMs
    };

    return cachedCert;
  }

  async function getCertificate({ forceRefresh = false } = {}) {
    if (!forceRefresh && isCacheValid()) {
      return cachedCert;
    }

    if (inFlightPromise) {
      return inFlightPromise;
    }

    inFlightPromise = fetchCertificateWithAuthRetry().finally(() => {
      inFlightPromise = null;
    });
    return inFlightPromise;
  }

  async function encryptField({ value, type = 'raw' }) {
    const cert = await getCertificate();
    return encryptSensitiveField({
      value,
      type,
      publicKey: cert.pemPublicKey,
      encryptionAlgorithm: cert.encryptionAlgorithm
    });
  }

  function getStatus() {
    return {
      cached: Boolean(cachedCert),
      cacheValid: isCacheValid(),
      encryptionAlgorithm: cachedCert?.encryptionAlgorithm || null,
      expiresAt: cachedCert ? new Date(cachedCert.expiresAtMs).toISOString() : null
    };
  }

  return {
    getCertificate,
    encryptField,
    invalidateCertificate,
    getStatus
  };
}
