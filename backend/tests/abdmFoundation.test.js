import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { buildConfig } from '../src/config/env.js';
import {
  AbdmApiError,
  buildAbdmHttpError,
  extractAbdmErrorDetails,
  normalizeErrorCode
} from '../src/services/abdm/errorNormalizer.js';
import {
  encryptSensitiveField,
  formatPlaintextIdentifier,
  resolveEncryptionPadding,
  toPemPublicKey
} from '../src/services/abdm/rsaCrypto.js';
import { createTransactionStore } from '../src/services/abdm/transactionStore.js';
import { createAbdmHttpClient } from '../src/services/abdm/httpClient.js';
import { createGatewaySessionManager } from '../src/services/abdm/gatewaySession.js';
import { createCertificateService } from '../src/services/abdm/certificateService.js';
import { createApp } from '../src/app.js';

function createSampleRsaPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  });
  const bareDerBase64 = publicKey
    .replace('-----BEGIN PUBLIC KEY-----', '')
    .replace('-----END PUBLIC KEY-----', '')
    .replace(/\s+/g, '');
  return { pemPublicKey: publicKey, bareDerBase64, privateKey };
}

test('errorNormalizer strips colon separators and handles all ABDM error shapes', () => {
  assert.equal(normalizeErrorCode('ABDM-1001: '), 'ABDM-1001');
  assert.equal(normalizeErrorCode('ABDM-1094'), 'ABDM-1094');
  assert.equal(normalizeErrorCode(null), null);

  const shape1 = extractAbdmErrorDetails({ error: { code: 'ABDM-1015: ', message: 'Invalid Response' } }, 400);
  assert.equal(shape1.abdmCode, 'ABDM-1015');
  assert.equal(shape1.abdmMessage, 'Invalid Response');

  const shape2 = extractAbdmErrorDetails({ code: '900901', message: 'Invalid Credentials' }, 401);
  assert.equal(shape2.abdmCode, '900901');

  const shape3 = extractAbdmErrorDetails({ loginId: 'LoginId is invalid', timestamp: '2026-01-01T00:00:00Z' }, 400);
  assert.equal(shape3.abdmCode, null);
  assert.equal(shape3.abdmMessage, 'LoginId is invalid');
  assert.deepEqual(shape3.fieldErrors, { loginId: 'LoginId is invalid' });

  const emptyErr = buildAbdmHttpError({ status: 401, body: null, requestId: 'req-1' });
  assert.equal(emptyErr.isAuthFailure, true);
  assert.equal(emptyErr.retryable, false);

  const svcErr = buildAbdmHttpError({ status: 503, body: '', requestId: 'req-2' });
  assert.equal(svcErr.retryable, true);
  assert.equal(svcErr.isAuthFailure, false);
});

test('rsaCrypto wraps bare DER key, preserves ABHA dashes, and roundtrips OAEP SHA-1', () => {
  const { bareDerBase64, privateKey } = createSampleRsaPair();
  const pem = toPemPublicKey(bareDerBase64);
  assert.ok(pem.startsWith('-----BEGIN PUBLIC KEY-----\n'));
  assert.ok(pem.endsWith('\n-----END PUBLIC KEY-----'));

  assert.deepEqual(resolveEncryptionPadding('RSA/ECB/OAEPWithSHA-1AndMGF1Padding'), {
    padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
    oaepHash: 'sha1'
  });
  assert.throws(() => resolveEncryptionPadding('UNKNOWN/ALGO'), /Unsupported ABDM encryptionAlgorithm/);

  assert.throws(() => formatPlaintextIdentifier('abhaNumber', '91123456789015'), /retain dashes/);
  assert.equal(formatPlaintextIdentifier('abhaNumber', '91-1234-5678-9015'), '91-1234-5678-9015');
  assert.throws(() => formatPlaintextIdentifier('aadhaar', '1234'), /12 digits/);
  assert.throws(() => formatPlaintextIdentifier('otp', '12345'), /6 digits/);

  const cipherText = encryptSensitiveField({
    value: '91-1234-5678-9015',
    type: 'abhaNumber',
    publicKey: bareDerBase64,
    encryptionAlgorithm: 'RSA/ECB/OAEPWithSHA-1AndMGF1Padding'
  });

  const decrypted = crypto.privateDecrypt(
    {
      key: privateKey,
      padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
      oaepHash: 'sha1'
    },
    Buffer.from(cipherText, 'base64')
  );
  assert.equal(decrypted.toString('utf8'), '91-1234-5678-9015');
});

test('httpClient adds REQUEST-ID and UTC TIMESTAMP, persists sanitized txns, and bounds retries', async () => {
  const dbQueries = [];
  const mockDb = {
    async query(sql, params) {
      dbQueries.push({ sql, params });
      return { rows: [] };
    }
  };
  const logEvents = [];
  const mockLogger = {
    info: (msg, meta) => logEvents.push({ level: 'info', msg, meta }),
    warn: (msg, meta) => logEvents.push({ level: 'warn', msg, meta }),
    error: (msg, meta) => logEvents.push({ level: 'error', msg, meta })
  };

  let callCount = 0;
  let capturedHeaders = null;
  const mockFetch = async (_url, init) => {
    callCount += 1;
    capturedHeaders = init.headers;
    if (callCount === 1) {
      return new Response('', { status: 503 });
    }
    return new Response(JSON.stringify({ ok: true, txnId: 'abdm-txn-1' }), { status: 200 });
  };

  const client = createAbdmHttpClient({
    fetchImpl: mockFetch,
    logger: mockLogger,
    transactionStore: createTransactionStore({ dbPool: mockDb, logger: mockLogger }),
    uuidFn: () => `uuid-${callCount + 1}`,
    nowFn: () => new Date('2026-11-27T18:00:00.123Z')
  });

  const result = await client.request({
    baseUrl: 'https://abhasbx.abdm.gov.in',
    path: '/abha/api/v3/profile/public/certificate',
    method: 'GET',
    operationType: 'm1_public_certificate_get',
    idempotent: true
  });

  assert.equal(callCount, 2);
  assert.equal(result.status, 200);
  assert.equal(capturedHeaders['REQUEST-ID'], 'uuid-2');
  assert.equal(capturedHeaders.TIMESTAMP, '2026-11-27T18:00:00.123Z');
  assert.ok(dbQueries.some((q) => q.sql.includes('INSERT INTO abdm_transactions')));
  assert.ok(dbQueries.some((q) => q.sql.includes('UPDATE abdm_transactions')));
  assert.equal(logEvents[0].meta.requestId, 'uuid-1');
});

test('httpClient does not retry 401 failures', async () => {
  let calls = 0;
  const client = createAbdmHttpClient({
    fetchImpl: async () => {
      calls += 1;
      return new Response(JSON.stringify({ code: '900901', message: 'Invalid Credentials' }), {
        status: 401
      });
    }
  });

  await assert.rejects(
    () =>
      client.request({
        baseUrl: 'https://dev.abdm.gov.in',
        path: '/api/hiecm/gateway/v3/sessions',
        method: 'POST',
        idempotent: true
      }),
    (err) => err instanceof AbdmApiError && err.isAuthFailure && err.abdmCode === '900901'
  );
  assert.equal(calls, 1);
});

test('gatewaySessionManager blocks missing credentials, caches 202 token, and deduplicates requests', async () => {
  const unconfigured = buildConfig({ NODE_ENV: 'test' });
  const unconfiguredClient = createAbdmHttpClient({ fetchImpl: async () => new Response('', { status: 500 }) });
  const unconfiguredManager = createGatewaySessionManager({
    config: unconfigured,
    httpClient: unconfiguredClient
  });

  await assert.rejects(
    () => unconfiguredManager.getAccessToken(),
    (err) => err instanceof AbdmApiError && err.abdmCode === 'CHIP-ABDM-CREDENTIALS-MISSING'
  );

  let currentMs = 1_700_000_000_000;
  let sessionCalls = 0;
  let lastSessionRequest = null;

  const configured = buildConfig({
    NODE_ENV: 'test',
    ABDM_CLIENT_ID: 'SBX_TEST_CLIENT',
    ABDM_CLIENT_SECRET: 'test-secret-value',
    ABDM_CM_ID: 'sbx'
  });

  const httpClient = createAbdmHttpClient({
    fetchImpl: async (url, init) => {
      sessionCalls += 1;
      lastSessionRequest = { url, headers: init.headers, body: JSON.parse(init.body) };
      return new Response(
        JSON.stringify({
          accessToken: `gw-token-${sessionCalls}`,
          expiresIn: 1200,
          refreshExpiresIn: 1800,
          refreshToken: `gw-refresh-${sessionCalls}`,
          tokenType: 'bearer'
        }),
        { status: 202 }
      );
    }
  });

  const manager = createGatewaySessionManager({
    config: configured,
    httpClient,
    nowFn: () => currentMs
  });

  const [t1, t2] = await Promise.all([manager.getAccessToken(), manager.getAccessToken()]);
  assert.equal(t1, 'gw-token-1');
  assert.equal(t2, 'gw-token-1');
  assert.equal(sessionCalls, 1);
  assert.equal(lastSessionRequest.url, 'https://dev.abdm.gov.in/api/hiecm/gateway/v3/sessions');
  assert.equal(lastSessionRequest.headers['X-CM-ID'], 'sbx');
  assert.equal(lastSessionRequest.body.grantType, 'client_credentials');

  // Verify status hides secret and token values
  const statusJson = JSON.stringify(manager.getStatus());
  assert.equal(statusJson.includes('gw-token-1'), false);
  assert.equal(statusJson.includes('test-secret-value'), false);

  // Advance past refresh skew (1200s - 60s = 1140s) -> triggers fresh session
  currentMs += 1150 * 1000;
  const t3 = await manager.getAccessToken();
  assert.equal(t3, 'gw-token-2');
  assert.equal(sessionCalls, 2);
});

test('certificateService caches cert, refreshes gateway token once on 401, and encrypts fields', async () => {
  const { bareDerBase64, privateKey } = createSampleRsaPair();
  let currentMs = 1_700_000_000_000;
  let sessionCount = 0;
  let certCount = 0;
  let failNextCertWith401 = false;

  const config = buildConfig({
    NODE_ENV: 'test',
    ABDM_CLIENT_ID: 'SBX_TEST_CLIENT',
    ABDM_CLIENT_SECRET: 'test-secret-value',
    ABDM_CERT_CACHE_TTL_MS: '60000'
  });

  const httpClient = createAbdmHttpClient({
    fetchImpl: async (url, init) => {
      if (url.endsWith('/gateway/v3/sessions')) {
        sessionCount += 1;
        return new Response(
          JSON.stringify({ accessToken: `gw-${sessionCount}`, expiresIn: 1200, tokenType: 'bearer' }),
          { status: 202 }
        );
      }

      if (url.endsWith('/profile/public/certificate')) {
        certCount += 1;
        if (failNextCertWith401) {
          failNextCertWith401 = false;
          return new Response(JSON.stringify({ code: '900901', message: 'Invalid Credentials' }), {
            status: 401
          });
        }
        assert.match(init.headers.Authorization, /^Bearer gw-\d+$/);
        return new Response(
          JSON.stringify({
            publicKey: bareDerBase64,
            encryptionAlgorithm: 'RSA/ECB/OAEPWithSHA-1AndMGF1Padding'
          }),
          { status: 200 }
        );
      }

      return new Response('', { status: 404 });
    }
  });

  const gatewaySession = createGatewaySessionManager({
    config,
    httpClient,
    nowFn: () => currentMs
  });
  const certService = createCertificateService({
    config,
    httpClient,
    gatewaySessionManager: gatewaySession,
    nowFn: () => currentMs
  });

  const encrypted = await certService.encryptField({ value: '999999990019', type: 'aadhaar' });
  const decrypted = crypto
    .privateDecrypt(
      { key: privateKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha1' },
      Buffer.from(encrypted, 'base64')
    )
    .toString('utf8');
  assert.equal(decrypted, '999999990019');
  assert.equal(certCount, 1);

  // Subsequent encryption uses cached certificate
  await certService.encryptField({ value: '123456', type: 'otp' });
  assert.equal(certCount, 1);

  // Expire cert cache and force one 401 to verify single token refresh
  currentMs += 61_000;
  failNextCertWith401 = true;
  const cert = await certService.getCertificate();
  assert.equal(cert.encryptionAlgorithm, 'RSA/ECB/OAEPWithSHA-1AndMGF1Padding');
  assert.equal(sessionCount, 2);
  assert.equal(certCount, 3);
});

test('GET /api/abdm/foundation/status exposes sanitized Phase 2 state without secrets', async () => {
  const config = buildConfig({
    NODE_ENV: 'test',
    ABDM_CLIENT_ID: 'SBX_TEST_CLIENT',
    ABDM_CLIENT_SECRET: 'super-secret-do-not-expose'
  });

  const app = createApp({ config, dbPool: null });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();

  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/abdm/foundation/status`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.environment, 'sandbox');
    assert.equal(body.gatewayBaseUrl, 'https://dev.abdm.gov.in');
    assert.equal(body.abhaBaseUrl, 'https://abhasbx.abdm.gov.in');
    assert.equal(body.gatewaySession.credentialsConfigured, true);
    assert.equal(body.gatewaySession.hasCachedToken, false);
    assert.equal(JSON.stringify(body).includes('super-secret-do-not-expose'), false);

    const specRes = await fetch(`http://127.0.0.1:${port}/api-docs.json`);
    const spec = await specRes.json();
    assert.ok(spec.paths['/api/abdm/foundation/status']);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
