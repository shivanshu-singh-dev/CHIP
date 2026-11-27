import crypto from 'node:crypto';
import { AbdmApiError, buildAbdmHttpError } from './errorNormalizer.js';

const DEFAULT_TIMEOUT_MS = 15000;

/**
 * Formats current UTC timestamp in ISO-8601 with milliseconds and trailing Z.
 */
export function formatAbdmTimestamp(date = new Date()) {
  return date.toISOString();
}

function tryParseJson(rawText) {
  if (!rawText || !rawText.trim()) {
    return null;
  }
  try {
    return JSON.parse(rawText);
  } catch {
    return rawText;
  }
}

/**
 * Shared outbound HTTP client for ABDM Gateway and M1 API calls.
 * Generates fresh REQUEST-ID and UTC TIMESTAMP per attempt, handles empty/non-JSON bodies,
 * enforces timeouts, logs sanitized metadata before sending, and never retries 4xx/401 loops.
 */
export function createAbdmHttpClient({
  fetchImpl = globalThis.fetch,
  logger = null,
  transactionStore = null,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  uuidFn = () => crypto.randomUUID(),
  nowFn = () => new Date()
} = {}) {
  if (typeof fetchImpl !== 'function') {
    throw new Error('createAbdmHttpClient requires a fetch implementation.');
  }

  async function request({
    baseUrl,
    path,
    method = 'GET',
    headers = {},
    body = undefined,
    operationType = 'abdm_request',
    milestone = 'M1',
    idempotent = false,
    maxTransientRetries = 1
  }) {
    const cleanBase = baseUrl.replace(/\/+$/, '');
    const cleanPath = path.startsWith('/') ? path : `/${path}`;
    const url = `${cleanBase}${cleanPath}`;
    const maxAttempts = idempotent ? 1 + maxTransientRetries : 1;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const requestId = uuidFn();
      const timestamp = formatAbdmTimestamp(nowFn());

      const finalHeaders = {
        Accept: 'application/json',
        'REQUEST-ID': requestId,
        TIMESTAMP: timestamp,
        ...headers
      };
      if (body !== undefined && !finalHeaders['Content-Type'] && !finalHeaders['content-type']) {
        finalHeaders['Content-Type'] = 'application/json';
      }

      logger?.info('Sending ABDM request', {
        operationType,
        method,
        url,
        requestId,
        timestamp,
        attempt
      });

      const tx = await transactionStore?.recordInitiated({
        requestId,
        operationType,
        milestone
      });

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const response = await fetchImpl(url, {
          method,
          headers: finalHeaders,
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: controller.signal
        });

        const rawText = await response.text();
        const parsedBody = tryParseJson(rawText);

        if (!response.ok) {
          const apiError = buildAbdmHttpError({
            status: response.status,
            body: parsedBody,
            requestId
          });

          await transactionStore?.recordOutcome({
            id: tx?.id,
            status: 'failed',
            httpStatus: response.status,
            abdmTxnId: apiError.txnId,
            errorCode: apiError.abdmCode,
            errorMessage: apiError.abdmMessage
          });

          logger?.warn('ABDM request failed', {
            operationType,
            requestId,
            httpStatus: response.status,
            abdmCode: apiError.abdmCode,
            abdmMessage: apiError.abdmMessage
          });

          if (apiError.retryable && attempt < maxAttempts) {
            continue;
          }
          throw apiError;
        }

        const txnId =
          parsedBody && typeof parsedBody === 'object' ? parsedBody.txnId || null : null;

        await transactionStore?.recordOutcome({
          id: tx?.id,
          status: 'success',
          httpStatus: response.status,
          abdmTxnId: txnId
        });

        return {
          status: response.status,
          data: parsedBody,
          requestId,
          timestamp
        };
      } catch (err) {
        if (err instanceof AbdmApiError) {
          throw err;
        }

        const isTimeout = err?.name === 'AbortError';
        const transportError = new AbdmApiError({
          message: isTimeout
            ? `ABDM request timed out after ${timeoutMs}ms`
            : `ABDM transport error: ${err?.message || 'Network failure'}`,
          httpStatus: isTimeout ? 504 : 502,
          abdmCode: isTimeout ? 'CHIP-ABDM-TIMEOUT' : 'CHIP-ABDM-NETWORK',
          abdmMessage: isTimeout ? 'ABDM request timed out' : 'ABDM network request failed',
          requestId,
          retryable: true,
          isAuthFailure: false
        });

        await transactionStore?.recordOutcome({
          id: tx?.id,
          status: 'failed',
          httpStatus: transportError.httpStatus,
          errorCode: transportError.abdmCode,
          errorMessage: transportError.abdmMessage
        });

        logger?.error('ABDM transport error', {
          operationType,
          requestId,
          errorCode: transportError.abdmCode
        });

        if (attempt < maxAttempts) {
          continue;
        }
        throw transportError;
      } finally {
        clearTimeout(timer);
      }
    }
  }

  return { request };
}
