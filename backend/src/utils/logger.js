const SENSITIVE_KEY_PATTERN =
  /^(authorization|x-token|t-token|r-token|clientsecret|client_secret|password|aadhaar|otp|otpvalue|token|refreshtoken|accesstoken|database_url|databaseurl|secret|hpr_token|hprtoken|ephemeral_private_key_pem|ephemeralprivatekeypem|nonce|hprid_auth|x-hprid-auth|privatekey|private_key)$/i;

const CONNECTION_STRING_PATTERN = /(postgres(?:ql)?:\/\/[^:\s/]+:)([^@\s]+)(@)/gi;

/**
 * Redacts sensitive fields and credential substrings before logging.
 */
export function sanitizeForLog(value) {
  if (typeof value === 'string') {
    return value.replace(CONNECTION_STRING_PATTERN, '$1[REDACTED]$3');
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeForLog(item));
  }

  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, val] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = sanitizeForLog(val);
      }
    }
    return out;
  }

  return value;
}

/**
 * Creates a structured logger that guarantees secrets/PII keys are redacted.
 */
export function createLogger({ silent = false } = {}) {
  function write(level, message, meta = undefined) {
    if (silent) {
      return;
    }

    const entry = {
      timestamp: new Date().toISOString(),
      level,
      message: sanitizeForLog(message),
      ...(meta !== undefined ? { meta: sanitizeForLog(meta) } : {})
    };

    const line = JSON.stringify(entry);
    if (level === 'error') {
      console.error(line);
    } else {
      console.log(line);
    }
  }

  return {
    info: (message, meta) => write('info', message, meta),
    warn: (message, meta) => write('warn', message, meta),
    error: (message, meta) => write('error', message, meta)
  };
}
