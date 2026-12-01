import crypto from 'node:crypto';

const SAFE_REQUEST_ID_RE = /^[a-zA-Z0-9._:-]{1,128}$/;

const SUPPORTED_JWT_ALGS = {
  RS256: { hash: 'RSA-SHA256', keyType: 'rsa' },
  RS384: { hash: 'RSA-SHA384', keyType: 'rsa' },
  RS512: { hash: 'RSA-SHA512', keyType: 'rsa' },
  ES256: { hash: 'SHA256', keyType: 'ec', dsaEncoding: 'ieee-p1363' },
  ES384: { hash: 'SHA384', keyType: 'ec', dsaEncoding: 'ieee-p1363' },
  ES512: { hash: 'SHA512', keyType: 'ec', dsaEncoding: 'ieee-p1363' }
};

function decodeBase64UrlJson(segment) {
  const raw = Buffer.from(segment, 'base64url').toString('utf8');
  return JSON.parse(raw);
}

export function summarizeHeaders(headers) {
  const summary = {};
  for (const [key, val] of Object.entries(headers || {})) {
    // Store only header names and lengths, never sensitive header values
    summary[key.toLowerCase()] =
      typeof val === 'string' ? val.length : Array.isArray(val) ? val.join(',').length : 0;
  }
  return summary;
}

/**
 * Verifies a gateway Bearer JWT against a configured PEM public key or JWK set.
 * Supports RS256/RS384/RS512 and ES256/ES384/ES512 with key-id rotation.
 */
export async function verifyGatewayJwt({
  token,
  publicKeyPem = null,
  jwksUrl = null,
  issuer = null,
  audience = null,
  fetchImpl = globalThis.fetch,
  jwksCache = { keysByKid: new Map(), fetchedAt: 0 },
  nowSec = Math.floor(Date.now() / 1000)
}) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3 || parts.some((p) => !p)) {
    throw new Error('Bearer token is not a well-formed JWT.');
  }

  let header;
  let payload;
  try {
    header = decodeBase64UrlJson(parts[0]);
    payload = decodeBase64UrlJson(parts[1]);
  } catch {
    throw new Error('Malformed JWT header or payload.');
  }

  const algSpec = SUPPORTED_JWT_ALGS[header?.alg];
  if (!algSpec) {
    throw new Error(`Unsupported or insecure JWT algorithm "${header?.alg || 'none'}".`);
  }

  let verifyKey = null;
  if (publicKeyPem) {
    verifyKey = crypto.createPublicKey(publicKeyPem);
  } else if (jwksUrl) {
    const kid = header.kid || '__default__';
    const cacheExpired = Date.now() - jwksCache.fetchedAt > 5 * 60 * 1000;
    if (!jwksCache.keysByKid.has(kid) || cacheExpired) {
      const res = await fetchImpl(jwksUrl, { signal: AbortSignal.timeout(5000) });
      if (!res?.ok) {
        throw new Error(`Failed to fetch gateway JWKS (${res?.status || 'network error'}).`);
      }
      const jwks = await res.json();
      const nextMap = new Map();
      for (const jwk of Array.isArray(jwks?.keys) ? jwks.keys : []) {
        const keyObj = crypto.createPublicKey({ key: jwk, format: 'jwk' });
        if (jwk.kid) nextMap.set(jwk.kid, keyObj);
        if (!nextMap.has('__default__')) nextMap.set('__default__', keyObj);
      }
      jwksCache.keysByKid = nextMap;
      jwksCache.fetchedAt = Date.now();
    }
    verifyKey = jwksCache.keysByKid.get(kid) || jwksCache.keysByKid.get('__default__') || null;
  }

  if (!verifyKey) {
    throw new Error('No matching verification key available for JWT kid.');
  }

  const signingInput = Buffer.from(`${parts[0]}.${parts[1]}`, 'utf8');
  const signature = Buffer.from(parts[2], 'base64url');
  const validSig = crypto.verify(
    algSpec.hash,
    signingInput,
    algSpec.dsaEncoding ? { key: verifyKey, dsaEncoding: algSpec.dsaEncoding } : verifyKey,
    signature
  );
  if (!validSig) {
    throw new Error('JWT signature verification failed.');
  }

  const clockSkewSec = 30;
  if (typeof payload.exp !== 'number') {
    throw new Error('JWT missing required exp claim.');
  }
  if (nowSec - clockSkewSec >= payload.exp) {
    throw new Error('JWT has expired.');
  }
  if (typeof payload.nbf === 'number' && nowSec + clockSkewSec < payload.nbf) {
    throw new Error('JWT is not active yet (nbf).');
  }
  if (issuer && payload.iss !== issuer) {
    throw new Error('JWT issuer mismatch.');
  }
  if (audience) {
    const audList = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!audList.includes(audience)) {
      throw new Error('JWT audience mismatch.');
    }
  }

  return { header, payload };
}

/**
 * Shared ABDM HIE-CM v3 callback authentication, requestId validation, and idempotency middleware.
 * Implements the three documented checks from ABDM docs (`/docs/hiecm/v3/concepts/callback-authenticity`):
 * 1. Non-empty Bearer token in Authorization header (+ cryptographic JWT verification when trusted key/JWKS configured).
 * 2. Facility header matches CHIP's configured X-HIP-ID or X-HIU-ID.
 * 3. Documented request identifier (response.requestId on answer callbacks; REQUEST-ID header on inbound requests),
 *    answer-callback correlation against known outbound CHIP REQUEST-IDs, and duplicate protection.
 */
export function createCallbackAuthMiddleware({
  config,
  hipRepository,
  facilityHeaderName,
  facilityConfigured,
  expectedFacilityId,
  answerPathSuffixes = [],
  fetchImpl = globalThis.fetch
}) {
  const jwksCache = { keysByKid: new Map(), fetchedAt: 0 };

  async function logDelivery(meta) {
    if (!hipRepository?.recordCallbackDelivery) return;
    await hipRepository.recordCallbackDelivery(meta).catch(() => null);
  }

  return async function verifyAbdmCallback(req, res, next) {
    const path = req.originalUrl || req.path;
    const authHeader = req.get('authorization') || '';
    const bearerMatch = authHeader.match(/^bearer\s+(.+)$/i);
    const bearerToken = bearerMatch ? bearerMatch[1].trim() : '';
    const hasBearer = bearerToken.length > 0;
    const facilityIdHeader = req.get(facilityHeaderName) || '';
    const headerSummary = summarizeHeaders(req.headers);

    if (!hasBearer) {
      await logDelivery({
        path,
        requestId: null,
        hipId: facilityIdHeader || null,
        authPresent: false,
        headerSummary,
        processedStatus: 'rejected',
        rejectionReason: 'Missing Bearer Authorization header'
      });
      return res.status(401).json({ error: 'Unauthorized: Bearer token required.' });
    }

    const jwtPublicKey = config.abdm.callbackJwtPublicKey;
    const jwksUrl = config.abdm.callbackJwksUrl;
    if (jwtPublicKey || jwksUrl) {
      try {
        await verifyGatewayJwt({
          token: bearerToken,
          publicKeyPem: jwtPublicKey || null,
          jwksUrl: jwksUrl || null,
          issuer: config.abdm.callbackJwtIssuer || null,
          audience: config.abdm.callbackJwtAudience || null,
          fetchImpl,
          jwksCache
        });
      } catch (jwtErr) {
        await logDelivery({
          path,
          requestId: null,
          hipId: facilityIdHeader || null,
          authPresent: true,
          headerSummary,
          processedStatus: 'rejected',
          rejectionReason: `Callback JWT verification failed: ${jwtErr.message}`
        });
        return res.status(401).json({ error: `Unauthorized: ${jwtErr.message}` });
      }
    } else if (bearerToken.split('.').length === 3) {
      // Even before gateway JWKS onboarding, reject an explicitly expired JWT if a 3-part JWT arrives
      try {
        const claims = decodeBase64UrlJson(bearerToken.split('.')[1]);
        if (typeof claims?.exp === 'number' && Math.floor(Date.now() / 1000) - 30 >= claims.exp) {
          await logDelivery({
            path,
            requestId: null,
            hipId: facilityIdHeader || null,
            authPresent: true,
            headerSummary,
            processedStatus: 'rejected',
            rejectionReason: 'Expired Bearer JWT'
          });
          return res.status(401).json({ error: 'Unauthorized: JWT has expired.' });
        }
      } catch {
        await logDelivery({
          path,
          requestId: null,
          hipId: facilityIdHeader || null,
          authPresent: true,
          headerSummary,
          processedStatus: 'rejected',
          rejectionReason: 'Malformed JWT payload'
        });
        return res.status(401).json({ error: 'Unauthorized: malformed JWT token.' });
      }
    }

    if (facilityConfigured && facilityIdHeader !== expectedFacilityId) {
      await logDelivery({
        path,
        requestId: null,
        hipId: facilityIdHeader || null,
        authPresent: true,
        headerSummary,
        processedStatus: 'rejected',
        rejectionReason: `${facilityHeaderName} mismatch`
      });
      return res.status(403).json({
        error: `Forbidden: ${facilityHeaderName} does not match configured facility.`
      });
    }

    const isAnswerCallback = answerPathSuffixes.some((suffix) => path.endsWith(suffix));
    const bodyReqId = req.body?.response?.requestId;
    const headerReqId = req.get('request-id');

    // Never fall back to req.body.transactionId. Use response.requestId for answer callbacks,
    // and REQUEST-ID header (or response.requestId when present) for inbound request callbacks.
    const rawRequestId = isAnswerCallback
      ? bodyReqId
      : headerReqId !== undefined
        ? headerReqId
        : bodyReqId;

    if (
      rawRequestId === undefined ||
      rawRequestId === null ||
      typeof rawRequestId !== 'string' ||
      !SAFE_REQUEST_ID_RE.test(rawRequestId.trim())
    ) {
      await logDelivery({
        path,
        requestId: null,
        hipId: facilityIdHeader || null,
        authPresent: true,
        headerSummary,
        processedStatus: 'rejected',
        rejectionReason: 'Missing or malformed requestId identifier'
      });
      return res.status(400).json({ error: 'Missing or invalid requestId identifier.' });
    }
    const requestId = rawRequestId.trim();

    if (isAnswerCallback) {
      const known =
        hipRepository?.hasKnownOutboundRequestId &&
        (await hipRepository.hasKnownOutboundRequestId(requestId));
      if (!known) {
        await logDelivery({
          path,
          requestId,
          hipId: facilityIdHeader || null,
          authPresent: true,
          headerSummary,
          processedStatus: 'rejected',
          rejectionReason: 'Unknown response.requestId: callback does not match an outbound request'
        });
        return res.status(403).json({
          error: 'Forbidden: response.requestId does not match an outbound request.'
        });
      }
    }

    if (hipRepository?.hasProcessedCallback && (await hipRepository.hasProcessedCallback({ path, requestId }))) {
      await logDelivery({
        path,
        requestId,
        hipId: facilityIdHeader || null,
        authPresent: true,
        headerSummary,
        processedStatus: 'duplicate',
        rejectionReason: 'Duplicate requestId callback delivery'
      });
      return res.status(200).json({ status: 'duplicate_ignored', requestId });
    }

    req.abdmCallbackMeta = {
      path,
      requestId,
      facilityIdHeader,
      headerSummary
    };
    return next();
  };
}

export async function recordCallbackResult({ hipRepository, req, result }) {
  const ackFailed = result?.ackStatus === 'failed';
  if (hipRepository?.recordCallbackDelivery) {
    try {
      await hipRepository.recordCallbackDelivery({
        path: req.abdmCallbackMeta.path,
        requestId: req.abdmCallbackMeta.requestId,
        hipId: req.abdmCallbackMeta.facilityIdHeader || null,
        authPresent: true,
        headerSummary: req.abdmCallbackMeta.headerSummary,
        processedStatus: ackFailed ? 'ack_failed' : 'processed',
        rejectionReason: ackFailed ? result.ackError || 'Mandatory outbound acknowledgement failed' : null
      });
    } catch (err) {
      // Unique index uq_abdm_callback_processed guards against concurrent duplicates
      if (err?.code === '23505') {
        return { duplicate: true };
      }
      throw err;
    }
  }
  return { duplicate: false, ackFailed };
}
