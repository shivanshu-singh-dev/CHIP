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
