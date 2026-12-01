import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { buildConfig } from '../src/config/env.js';
import { createApp } from '../src/app.js';
import { sanitizeForLog } from '../src/utils/logger.js';
import { validateDataPushUrl } from '../src/utils/validation.js';
import {
  decryptHealthInformation,
  generateEphemeralKeyMaterial
} from '../src/services/m2/fideliusCrypto.js';
import { createHipService } from '../src/services/m2/hipService.js';
import { createHfrService } from '../src/services/m4/hfrService.js';
import { createM2RecordService } from '../src/services/m2/recordService.js';
import { createHiuService } from '../src/services/m3/hiuService.js';
import { createUserSessionStore } from '../src/services/m1/userSessionStore.js';
import { createEnrolmentSessionStore } from '../src/services/m1/enrolmentSessionStore.js';
import { createDbPool } from '../src/db/pool.js';
import { loadRootEnv } from '../src/config/env.js';

function startTestServer(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((r) => server.close(r))
      });
    });
  });
}

test('Logger sanitizeForLog redacts M1–M4 tokens, private keys, nonces, and credentials', () => {
  const sanitized = sanitizeForLog({
    authorization: 'Bearer secret',
    'x-hprid-auth': 'hpr-secret-jwt',
    hprToken: 'secret-hpr-token',
    hpr_token: 'secret-hpr-token-col',
    ephemeral_private_key_pem: '-----BEGIN PRIVATE KEY-----abc',
    nonce: 'random-nonce-b64',
    safeField: 'visible'
  });

  assert.equal(sanitized.authorization, '[REDACTED]');
  assert.equal(sanitized['x-hprid-auth'], '[REDACTED]');
  assert.equal(sanitized.hprToken, '[REDACTED]');
  assert.equal(sanitized.hpr_token, '[REDACTED]');
  assert.equal(sanitized.ephemeral_private_key_pem, '[REDACTED]');
  assert.equal(sanitized.nonce, '[REDACTED]');
  assert.equal(sanitized.safeField, 'visible');
});

test('validateDataPushUrl blocks SSRF metadata, private, non-https, and production loopback targets', () => {
  assert.throws(() => validateDataPushUrl('http://169.254.169.254/latest/meta-data', 'development'), /Unsafe dataPushUrl/);
  assert.throws(() => validateDataPushUrl('https://10.0.0.5/push', 'development'), /Unsafe dataPushUrl/);
  assert.throws(() => validateDataPushUrl('https://192.168.1.10/push', 'production'), /Unsafe dataPushUrl/);
  assert.throws(() => validateDataPushUrl('file:///etc/passwd', 'development'), /Unsafe dataPushUrl/);
  assert.throws(() => validateDataPushUrl('http://127.0.0.1:4000/api/m3/data-push', 'production'), /HTTPS is required/);

  assert.equal(
    validateDataPushUrl('http://127.0.0.1:4000/api/m3/data-push', 'test'),
    'http://127.0.0.1:4000/api/m3/data-push'
  );
  assert.equal(
    validateDataPushUrl('https://hiu.example.org/data/push', 'production'),
    'https://hiu.example.org/data/push'
  );
});

test('decryptHealthInformation rejects short/malformed ciphertext before GCM tag slicing', () => {
  const hiuKeys = generateEphemeralKeyMaterial();
  assert.throws(
    () =>
      decryptHealthInformation({
        encryptedContentBase64: Buffer.from('short').toString('base64'),
        hiuPrivateKey: hiuKeys.privateKey,
        hipPublicKeyBase64: hiuKeys.publicKeyBase64,
        hiuNonceBase64: hiuKeys.nonceBase64,
        hipNonceBase64: hiuKeys.nonceBase64
      }),
    /shorter than 16-byte GCM authentication tag/
  );
});

test('Route UUID validation returns 400 on malformed UUIDs across M1, M2, and M3', async () => {
  const config = buildConfig({ NODE_ENV: 'test' });
  const app = createApp({ config });
  const srv = await startTestServer(app);
  try {
    const r1 = await fetch(`${srv.baseUrl}/api/m1/guardians/not-a-uuid`);
    assert.equal(r1.status, 400);

    const r2 = await fetch(`${srv.baseUrl}/api/m2/records/not-a-uuid`);
    assert.equal(r2.status, 400);

    const r3 = await fetch(`${srv.baseUrl}/api/m2/records?childId=bad-id`);
    assert.equal(r3.status, 400);

    const r4 = await fetch(`${srv.baseUrl}/api/m3/received-records/not-a-uuid`);
    assert.equal(r4.status, 400);

    const r5 = await fetch(`${srv.baseUrl}/api/m3/received-records?childId=bad-id`);
    assert.equal(r5.status, 400);
  } finally {
    await srv.close();
  }
});

test('M2 handleHealthInfoRequest enforces consent scope/expiry, blocks SSRF, and encrypts multi-record pages decryptably', async () => {
  const config = buildConfig({
    NODE_ENV: 'test',
    ABDM_HIP_ID: 'IN2810014366',
    ABDM_CLIENT_ID: 'cid',
    ABDM_CLIENT_SECRET: 'csec'
  });

  const pushedPages = [];
  const hipRepoMock = {
    async getConsentById(id) {
      if (id === 'expired-consent') {
        return {
          consent_id: id,
          status: 'GRANTED',
          data_erase_at: '2020-01-01T00:00:00.000Z',
          care_context_refs: ['CC-1']
        };
      }
      return {
        consent_id: id,
        status: 'GRANTED',
        care_context_refs: ['CC-1', 'CC-2', 'CC-3'],
        hi_types: ['ImmunizationRecord', 'WellnessRecord'],
        date_from: '2026-01-01T00:00:00.000Z',
        date_to: '2026-12-31T23:59:59.000Z',
        data_erase_at: '2030-01-01T00:00:00.000Z'
      };
    },
    async createDataRequest() {
      return {};
    },
    async updateDataRequestStatus() {
      return {};
    }
  };

  const recordRepoMock = {
    async getChildById() {
      return {
        id: 'child-1',
        guardian_abha_address: 'parent@sbx'
      };
    },
    async getHealthRecordsForTransfer() {
      return [
        {
          care_context_reference: 'CC-1',
          hi_type: 'ImmunizationRecord',
          fhir_bundle: { resourceType: 'Bundle', id: 'imm-1' }
        },
        {
          care_context_reference: 'CC-2',
          hi_type: 'WellnessRecord',
          fhir_bundle: { resourceType: 'Bundle', id: 'well-2' }
        },
        {
          care_context_reference: 'CC-3',
          hi_type: 'OPConsultRecord', // Not in consent hi_types -> must be filtered out
          fhir_bundle: { resourceType: 'Bundle', id: 'op-3' }
        }
      ];
    }
  };

  const hipService = createHipService({
    config,
    abdmFoundation: { async callWithGatewayAuth() { return { status: 202, data: {} }; } },
    hipRepository: hipRepoMock,
    recordRepository: recordRepoMock,
    fetchImpl: async (url, init) => {
      pushedPages.push({ url, body: JSON.parse(init.body) });
      return { ok: true, status: 202 };
    }
  });

  const hiuKeys = generateEphemeralKeyMaterial();
  const baseKeyMaterial = {
    cryptoAlg: 'ECDH',
    curve: 'Curve25519',
    dhPublicKey: { keyValue: hiuKeys.publicKeyBase64, expiry: '2030-01-01T00:00:00.000Z' },
    nonce: hiuKeys.nonceBase64
  };

  // 1. SSRF attempt must fail 400
  await assert.rejects(
    () =>
      hipService.handleHealthInfoRequest({
        transactionId: 'txn-ssrf',
        hiRequest: {
          consent: { id: 'valid-consent' },
          dataPushUrl: 'http://169.254.169.254/latest/meta-data',
          keyMaterial: baseKeyMaterial
        }
      }),
    (err) => err.code === 'INVALID_DATA_PUSH_URL' && err.status === 400
  );

  // 2. Expired consent must fail 403
  await assert.rejects(
    () =>
      hipService.handleHealthInfoRequest({
        transactionId: 'txn-exp',
        hiRequest: {
          consent: { id: 'expired-consent' },
          dataPushUrl: 'https://hiu.example.org/push',
          keyMaterial: baseKeyMaterial
        }
      }),
    (err) => err.code === 'CONSENT_EXPIRED' && err.status === 403
  );

  // 3. Out-of-range dateRange must fail 400
  await assert.rejects(
    () =>
      hipService.handleHealthInfoRequest({
        transactionId: 'txn-range',
        hiRequest: {
          consent: { id: 'valid-consent' },
          dateRange: { from: '2025-01-01T00:00:00.000Z', to: '2026-06-01T00:00:00.000Z' },
          dataPushUrl: 'https://hiu.example.org/push',
          keyMaterial: baseKeyMaterial
        }
      }),
    (err) => err.code === 'OUTSIDE_CONSENT_DATE_RANGE' && err.status === 400
  );

  // 4. Multi-record paged transfer: only 2 permitted HI types exported, BOTH decrypt cleanly
  const res = await hipService.handleHealthInfoRequest({
    transactionId: 'txn-multi',
    hiRequest: {
      consent: { id: 'valid-consent' },
      dataPushUrl: 'https://hiu.example.org/push',
      keyMaterial: baseKeyMaterial
    }
  });

  assert.equal(res.recordCount, 2);
  assert.equal(pushedPages.length, 2);
  for (let i = 0; i < pushedPages.length; i += 1) {
    const page = pushedPages[i].body;
    assert.equal(page.pageNumber, i);
    assert.equal(page.pageCount, 2);
    const decrypted = JSON.parse(
      decryptHealthInformation({
        encryptedContentBase64: page.entries[0].content,
        hiuPrivateKey: hiuKeys.privateKey,
        hipPublicKeyBase64: page.keyMaterial.dhPublicKey.keyValue,
        hiuNonceBase64: hiuKeys.nonceBase64,
        hipNonceBase64: page.keyMaterial.nonce
      })
    );
    assert.equal(decrypted.resourceType, 'Bundle');
  }

  // 5. Guardian vs child ABHA boundary check allows distinct child ABHA and blocks guardian ABHA
  await assert.rejects(
    () =>
      hipService.generateLinkToken({
        childId: 'child-1',
        abhaAddress: 'parent@sbx',
        name: 'Child',
        gender: 'M',
        yearOfBirth: 2022
      }),
    (err) => err.code === 'GUARDIAN_CHILD_ABHA_MISMATCH'
  );
});

test('M4 HFR searchFacilities clamps extreme page and resultsPerPage bounds', async () => {
  const config = buildConfig({
    NODE_ENV: 'test',
    ABDM_CLIENT_ID: 'cid',
    ABDM_CLIENT_SECRET: 'csec'
  });
  let sentBody = null;
  const hfrService = createHfrService({
    config,
    abdmFoundation: {
      async callWithGatewayAuth({ body }) {
        sentBody = body;
        return { status: 200, data: { facilities: [] } };
      }
    },
    registryRepository: {}
  });

  await hfrService.searchFacilities({ facilityName: 'Clinic', page: -5, resultsPerPage: 999999 });
  assert.equal(sentBody.page, 1);
  assert.equal(sentBody.resultsPerPage, 50);
});

test('M1 userSessionStore and enrolmentSessionStore evict expired and excess sessions', () => {
  let now = 1_000_000;
  const userStore = createUserSessionStore({ nowFn: () => now, sessionTtlMs: 5000, maxSessions: 2 });
  const s1 = userStore.createAuthSession({ method: 'aadhaar_otp', abdmTxnId: 'tx-1' });
  const s2 = userStore.createAuthSession({ method: 'aadhaar_otp', abdmTxnId: 'tx-2' });
  const s3 = userStore.createAuthSession({ method: 'aadhaar_otp', abdmTxnId: 'tx-3' });

  // maxSessions = 2 evicted s1
  assert.equal(userStore.getSession(s1.id), null);
  assert.ok(userStore.getSession(s2.id));
  assert.ok(userStore.getSession(s3.id));

  // TTL expiry evicts s2 and s3
  now += 6000;
  assert.equal(userStore.getSession(s2.id), null);

  const enrolStore = createEnrolmentSessionStore({ nowFn: () => now, sessionTtlMs: 5000, maxSessions: 2 });
  const e1 = enrolStore.createSession({ abdmTxnId: 'e-1' });
  now += 6000;
  assert.equal(enrolStore.getSession(e1.id), null);
});

test('M2 createHealthRecord and M3 initiateHealthInfoRequest reject malformed date strings with 400', async () => {
  const config = buildConfig({ NODE_ENV: 'test', ABDM_HIU_ID: 'CHIP-HIU' });
  const recSvc = createM2RecordService({
    recordRepository: {
      async getChildById() {
        return { id: 'c1', full_name: 'Child', gender: 'M' };
      }
    },
    config
  });

  await assert.rejects(
    () =>
      recSvc.createHealthRecord({
        childId: 'c1',
        hiType: 'ImmunizationRecord',
        recordedAt: 'not-a-date'
      }),
    (err) => err.status === 400
  );

  const hiuSvc = createHiuService({
    config,
    abdmFoundation: {},
    hiuRepository: {
      async getArtefactById() {
        return { artefact_id: 'art-1', status: 'GRANTED' };
      }
    },
    recordRepository: null
  });

  await assert.rejects(
    () =>
      hiuSvc.initiateHealthInfoRequest({
        artefactId: 'art-1',
        dateFrom: 'bad-date',
        dateTo: '2026-12-01T00:00:00.000Z'
      }),
    (err) => err.status === 400
  );
});

test('Operator auth protects /api/m1–/api/m4 routes with HttpOnly cookie while keeping /api/v3 callbacks & /api/m3/data-push separate', async (t) => {
  loadRootEnv();
  const baseConfig = buildConfig({
    ...process.env,
    NODE_ENV: 'test',
    CHIP_OPERATOR_AUTH_ENABLED: 'true',
    CHIP_OPERATOR_SESSION_SECRET: 'test-session-secret-32-chars-minimum',
    ABDM_HIP_ID: 'IN2810014366'
  });
  if (!baseConfig.databaseConfigured) {
    t.skip('DATABASE_URL not configured');
    return;
  }

  const pool = createDbPool(baseConfig);
  const app = createApp({ config: baseConfig, dbPool: pool });
  const srv = await startTestServer(app);
  const testUsername = `op_test_${crypto.randomUUID().slice(0, 8)}`;

  try {
    // 1. Unauthenticated operator request -> 401
    const unauthRes = await fetch(`${srv.baseUrl}/api/m2/children`);
    assert.equal(unauthRes.status, 401);

    // 2. External ABDM callbacks & M3 data-push are NOT blocked by operator cookie auth
    const cbRes = await fetch(`${srv.baseUrl}/api/v3/consent/request/hip/notify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-HIP-ID': 'IN2810014366' },
      body: JSON.stringify({})
    });
    assert.equal(cbRes.status, 401); // 401 from missing ABDM Bearer, not OPERATOR_AUTH_REQUIRED
    assert.equal((await cbRes.json()).code, undefined);

    const dpRes = await fetch(`${srv.baseUrl}/api/m3/data-push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    assert.equal(dpRes.status, 400); // Reaches handler directly

    // 3. Register / login operator via DB and verify authenticated access
    const { hashOperatorPassword } = await import('../src/services/auth/operatorAuth.js');
    await pool.query(
      `INSERT INTO chip_operators (username, password_hash, role) VALUES ($1, $2, 'operator')`,
      [testUsername, hashOperatorPassword('StrongPass123!')]
    );

    const badLogin = await fetch(`${srv.baseUrl}/api/operator/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: testUsername, password: 'WrongPassword' })
    });
    assert.equal(badLogin.status, 401);

    const loginRes = await fetch(`${srv.baseUrl}/api/operator/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: testUsername, password: 'StrongPass123!' })
    });
    assert.equal(loginRes.status, 200);
    const setCookie = loginRes.headers.get('set-cookie');
    assert.ok(setCookie && setCookie.includes('HttpOnly'));

    const authRes = await fetch(`${srv.baseUrl}/api/m2/children`, {
      headers: { Cookie: setCookie.split(';')[0] }
    });
    assert.equal(authRes.status, 200);
  } finally {
    await srv.close();
    await pool.query(`DELETE FROM chip_operators WHERE username = $1`, [testUsername]);
    await pool.end();
  }
});
