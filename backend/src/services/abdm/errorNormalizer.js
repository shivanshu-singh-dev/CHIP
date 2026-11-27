/**
 * Strips trailing colon/whitespace from ABDM error codes (e.g. "ABDM-1001: " -> "ABDM-1001").
 */
export function normalizeErrorCode(rawCode) {
  if (rawCode === undefined || rawCode === null) {
    return null;
  }
  const normalized = String(rawCode).trim().replace(/:\s*$/, '').trim();
  return normalized || null;
}

/**
 * Extracts a safe, normalized error representation from diverse ABDM error payloads.
 */
export function extractAbdmErrorDetails(body, fallbackStatus = 500) {
  if (!body || typeof body !== 'object') {
    return {
      abdmCode: null,
      abdmMessage: typeof body === 'string' && body.trim() ? body.trim() : `HTTP ${fallbackStatus}`,
      txnId: null,
      fieldErrors: null
    };
  }

  // Shape 1: { error: { code, message } }
  if (body.error && typeof body.error === 'object') {
    return {
      abdmCode: normalizeErrorCode(body.error.code),
      abdmMessage: String(body.error.message || body.message || `HTTP ${fallbackStatus}`).trim(),
      txnId: body.txnId || null,
      fieldErrors: null
    };
  }

  // Shape 2: { code, message, description } or { value: { code, message, description } }
  const codeCarrier = body.value && typeof body.value === 'object' ? body.value : body;
  if (codeCarrier.code !== undefined || codeCarrier.message !== undefined) {
    const msg = codeCarrier.message || codeCarrier.description || `HTTP ${fallbackStatus}`;
    return {
      abdmCode: normalizeErrorCode(codeCarrier.code),
      abdmMessage: String(msg).trim(),
      txnId: body.txnId || null,
      fieldErrors: null
    };
  }

  // Shape 3: Field-level validation object such as { loginId: "LoginId is invalid" }
  const fieldErrors = {};
  for (const [key, val] of Object.entries(body)) {
    if (key === 'timestamp' || key === 'txnId') {
      continue;
    }
    if (typeof val === 'string' && val.trim()) {
      fieldErrors[key] = val.trim();
    }
  }

  const fieldKeys = Object.keys(fieldErrors);
  if (fieldKeys.length > 0) {
    const firstMsg = fieldErrors[fieldKeys[0]];
    return {
      abdmCode: null,
      abdmMessage: firstMsg,
      txnId: body.txnId || null,
      fieldErrors
    };
  }

  return {
    abdmCode: null,
    abdmMessage: `ABDM request failed with status ${fallbackStatus}`,
    txnId: body.txnId || null,
    fieldErrors: null
  };
}

/**
 * Typed error representing an ABDM gateway/ABHA failure or configuration/transport error.
 */
export class AbdmApiError extends Error {
  constructor({
    message,
    httpStatus = 502,
    abdmCode = null,
    abdmMessage = null,
    requestId = null,
    txnId = null,
    fieldErrors = null,
    retryable = false,
    isAuthFailure = false
  }) {
    super(message);
    this.name = 'AbdmApiError';
    this.httpStatus = httpStatus;
    this.abdmCode = abdmCode;
    this.abdmMessage = abdmMessage || message;
    this.requestId = requestId;
    this.txnId = txnId;
    this.fieldErrors = fieldErrors;
    this.retryable = retryable;
    this.isAuthFailure = isAuthFailure;
  }

  toSafeJson() {
    return {
      error: this.abdmMessage,
      abdmCode: this.abdmCode,
      httpStatus: this.httpStatus,
      requestId: this.requestId,
      txnId: this.txnId,
      ...(this.fieldErrors ? { fieldErrors: this.fieldErrors } : {})
    };
  }
}

/**
 * Builds an AbdmApiError from an HTTP response status, parsed body, and request ID.
 */
export function buildAbdmHttpError({ status, body, requestId }) {
  const details = extractAbdmErrorDetails(body, status);
  const isAuthFailure =
    status === 401 || details.abdmCode === '900901' || details.abdmCode === '900902';
  const retryable = status === 503 || status === 504 || status === 429;

  return new AbdmApiError({
    message: details.abdmCode
      ? `${details.abdmCode}: ${details.abdmMessage}`
      : details.abdmMessage,
    httpStatus: status,
    abdmCode: details.abdmCode,
    abdmMessage: details.abdmMessage,
    requestId,
    txnId: details.txnId,
    fieldErrors: details.fieldErrors,
    retryable,
    isAuthFailure
  });
}
