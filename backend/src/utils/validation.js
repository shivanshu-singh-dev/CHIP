import net from 'node:net';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value) {
  return typeof value === 'string' && UUID_RE.test(value.trim());
}

/**
 * Express middleware validating that a route parameter is a UUID (returns 400 instead of DB 500).
 */
export function requireUuidParam(paramName) {
  return (req, res, next) => {
    if (!isValidUuid(req.params[paramName])) {
      return res.status(400).json({ error: `Invalid ${paramName}: must be a valid UUID.` });
    }
    return next();
  };
}

function isLoopbackHost(hostname) {
  const clean = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return clean === 'localhost' || clean === '127.0.0.1' || clean === '::1';
}

function isPrivateOrMetadataIp(hostname) {
  const clean = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const ipVersion = net.isIP(clean);
  if (ipVersion === 4) {
    const octets = clean.split('.').map(Number);
    const [a, b] = octets;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (ipVersion === 6) {
    if (clean === '::' || clean === '::1') return true;
    if (clean.startsWith('fe80:') || clean.startsWith('fc') || clean.startsWith('fd')) return true;
    if (clean.startsWith('::ffff:')) {
      return isPrivateOrMetadataIp(clean.slice(7));
    }
  }
  return false;
}

/**
 * Validates outbound HIU dataPushUrl targets to guard against SSRF.
 * Allows https:// public endpoints, and permits loopback http:// only outside production.
 */
export function validateDataPushUrl(rawUrl, nodeEnv = 'development') {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || ''));
  } catch {
    const err = new Error('Invalid dataPushUrl: must be a well-formed URL.');
    err.status = 400;
    err.code = 'INVALID_DATA_PUSH_URL';
    throw err;
  }

  const isLocalDevLoopback = nodeEnv !== 'production' && isLoopbackHost(parsed.hostname);

  if (parsed.protocol === 'http:') {
    if (!isLocalDevLoopback) {
      const err = new Error('Unsafe dataPushUrl: HTTPS is required for non-loopback targets.');
      err.status = 400;
      err.code = 'INVALID_DATA_PUSH_URL';
      throw err;
    }
    return parsed.toString();
  }

  if (parsed.protocol !== 'https:') {
    const err = new Error(`Unsafe dataPushUrl protocol "${parsed.protocol}".`);
    err.status = 400;
    err.code = 'INVALID_DATA_PUSH_URL';
    throw err;
  }

  if (!isLocalDevLoopback && (isLoopbackHost(parsed.hostname) || isPrivateOrMetadataIp(parsed.hostname))) {
    const err = new Error('Unsafe dataPushUrl: private, loopback, or metadata hosts are not permitted.');
    err.status = 400;
    err.code = 'INVALID_DATA_PUSH_URL';
    throw err;
  }

  return parsed.toString();
}

/**
 * Validates the configured M3 HIU data-receipt URL (`ABDM_HIU_DATA_PUSH_URL`).
 * Preserves local development (`http://localhost:.../api/m3/data-push`) while enforcing HTTPS,
 * non-private/non-loopback hosts in integration mode, separation from bridge callback URLs,
 * and forbidding embedded URL credentials (`user:pass@`).
 */
export function validateConfiguredDataReceiptUrl(
  rawUrl,
  { requirePublicHttps = false, bridgeCallbackUrl = '' } = {}
) {
  const warnings = [];
  const errors = [];
  const trimmed = String(rawUrl || '').trim();

  if (!trimmed) {
    errors.push('ABDM_HIU_DATA_PUSH_URL is not configured.');
    return { valid: false, normalizedUrl: null, errors, warnings };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    errors.push('ABDM_HIU_DATA_PUSH_URL must be a well-formed URL.');
    return { valid: false, normalizedUrl: null, errors, warnings };
  }

  if (parsed.username || parsed.password) {
    errors.push('ABDM_HIU_DATA_PUSH_URL must never include embedded credentials.');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    errors.push(`Unsupported ABDM_HIU_DATA_PUSH_URL protocol "${parsed.protocol}".`);
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, '');
  if (!normalizedPath.endsWith('/api/m3/data-push')) {
    errors.push('ABDM_HIU_DATA_PUSH_URL path must target the "/api/m3/data-push" route.');
  }

  const loopback = isLoopbackHost(parsed.hostname);
  const privateOrMeta = isPrivateOrMetadataIp(parsed.hostname);

  if (requirePublicHttps) {
    if (parsed.protocol !== 'https:') {
      errors.push('ABDM_HIU_DATA_PUSH_URL must use HTTPS when external integration mode is enabled.');
    }
    if (loopback || privateOrMeta) {
      errors.push('ABDM_HIU_DATA_PUSH_URL cannot target localhost or private network addresses in integration mode.');
    }
  } else if (parsed.protocol !== 'https:' || loopback || privateOrMeta) {
    warnings.push(
      'ABDM_HIU_DATA_PUSH_URL is set to a local development target; configure a public HTTPS endpoint behind TLS reverse proxy before external sandbox testing.'
    );
  }

  if (bridgeCallbackUrl) {
    try {
      const cbParsed = new URL(String(bridgeCallbackUrl).trim());
      if (cbParsed.username || cbParsed.password) {
        errors.push('ABDM_BRIDGE_CALLBACK_URL must never include embedded credentials.');
      }
      if (parsed.origin === cbParsed.origin && parsed.pathname.replace(/\/+$/, '') === cbParsed.pathname.replace(/\/+$/, '')) {
        errors.push('ABDM_HIU_DATA_PUSH_URL must remain separate from ABDM_BRIDGE_CALLBACK_URL.');
      }
    } catch {
      warnings.push('ABDM_BRIDGE_CALLBACK_URL is not a valid URL.');
    }
  }

  return {
    valid: errors.length === 0,
    normalizedUrl: parsed.toString(),
    errors,
    warnings
  };
}
