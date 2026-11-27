import { AbdmApiError } from './errorNormalizer.js';

const DEFAULT_EXPIRY_SKEW_MS = 60_000;

/**
 * Manages the ABDM gateway access token (`POST /api/hiecm/gateway/v3/sessions`).
 * Caches the short-lived token in memory, deduplicates concurrent fetches,
 * and never exposes client secrets or raw tokens in status metadata.
 */
export function createGatewaySessionManager({
  config,
  httpClient,
  nowFn = () => Date.now(),
  expirySkewMs = DEFAULT_EXPIRY_SKEW_MS
}) {
  let cachedSession = null;
  let inFlightPromise = null;

  function isCachedValid() {
    if (!cachedSession) {
      return false;
    }
    return nowFn() < cachedSession.refreshAfterMs;
  }

  function invalidateToken() {
    cachedSession = null;
  }

  async function fetchNewSession() {
    if (!config?.abdm?.credentialsConfigured) {
      throw new AbdmApiError({
        message: 'ABDM sandbox credentials are not configured in .env.',
        httpStatus: 503,
        abdmCode: 'CHIP-ABDM-CREDENTIALS-MISSING',
        abdmMessage: 'ABDM sandbox credentials are not configured.',
        isAuthFailure: true
      });
    }

    const response = await httpClient.request({
      baseUrl: config.abdm.gatewayBaseUrl,
      path: '/api/hiecm/gateway/v3/sessions',
      method: 'POST',
      headers: {
        'X-CM-ID': config.abdm.cmId
      },
      body: {
        clientId: config.abdm.clientId,
        clientSecret: config.abdm.clientSecret,
        grantType: 'client_credentials'
      },
      operationType: 'gateway_session_create',
      milestone: 'GATEWAY',
      idempotent: false
    });

    const data = response.data;
    if (!data || typeof data !== 'object' || !data.accessToken) {
      throw new AbdmApiError({
        message: 'ABDM gateway session response did not contain accessToken.',
        httpStatus: 502,
        abdmCode: 'CHIP-ABDM-INVALID-SESSION',
        abdmMessage: 'Gateway session response missing accessToken.',
        requestId: response.requestId
      });
    }

    const expiresInSec = Number(data.expiresIn);
    const effectiveTtlMs =
      Number.isFinite(expiresInSec) && expiresInSec > 0 ? expiresInSec * 1000 : 1200 * 1000;
    const skew = Math.min(expirySkewMs, Math.floor(effectiveTtlMs / 4));
    const fetchedAtMs = nowFn();

    cachedSession = {
      accessToken: data.accessToken,
      tokenType: data.tokenType || 'bearer',
      expiresInSec: Number.isFinite(expiresInSec) ? expiresInSec : null,
      fetchedAtMs,
      expiresAtMs: fetchedAtMs + effectiveTtlMs,
      refreshAfterMs: fetchedAtMs + Math.max(0, effectiveTtlMs - skew)
    };

    return cachedSession.accessToken;
  }

  async function getAccessToken({ forceRefresh = false } = {}) {
    if (!forceRefresh && isCachedValid()) {
      return cachedSession.accessToken;
    }

    if (inFlightPromise) {
      return inFlightPromise;
    }

    inFlightPromise = fetchNewSession().finally(() => {
      inFlightPromise = null;
    });
    return inFlightPromise;
  }

  function getStatus() {
    const valid = isCachedValid();
    return {
      credentialsConfigured: Boolean(config?.abdm?.credentialsConfigured),
      hasCachedToken: Boolean(cachedSession),
      tokenValid: valid,
      tokenType: cachedSession?.tokenType || null,
      expiresAt: cachedSession ? new Date(cachedSession.expiresAtMs).toISOString() : null
    };
  }

  return {
    getAccessToken,
    invalidateToken,
    getStatus
  };
}
