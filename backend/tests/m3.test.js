import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { buildConfig, loadRootEnv } from '../src/config/env.js';
import { createDbPool } from '../src/db/pool.js';
import { createApp } from '../src/app.js';
import { buildFhirDocumentBundle } from '../src/services/fhir/bundleBuilders.js';
import { encryptHealthInformation, generateEphemeralKeyMaterial } from '../src/services/m2/fideliusCrypto.js';
import { decryptAtRest, encryptAtRest } from '../src/utils/keyVault.js';
import { createHiuService } from '../src/services/m3/hiuService.js';
import { createHiuRepository } from '../src/services/m3/hiuRepository.js';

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

test('M3 routes enforce HIU readiness blockers and callback Bearer / X-HIU-ID checks', async () => {
  const unconfigured = buildConfig({
    NODE_ENV: 'test',
    ABDM_HIU_ID: 'YOUR_SANDBOX_HIU_ID'
  });
  const srv1 = await startTestServer(createApp({ config: unconfigured }));
  try {
    const res = await fetch(`${srv1.baseUrl}/api/m3/consent-requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        patientAbhaAddress: 'child@sbx',
        hiTypes: ['ImmunizationRecord'],
        dateFrom: '2026-01-01T00:00:00.000Z',
        dateTo: '2026-11-30T00:00:00.000Z',
        requestExpiry: '2026-12-30T00:00:00.000Z'
      })
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.code, 'HIU_ID_NOT_CONFIGURED');
  } finally {
    await srv1.close();
  }

  const configured = buildConfig({
    NODE_ENV: 'test',
    ABDM_HIU_ID: 'CHIP-HIU-01'
  });
  const srv2 = await startTestServer(createApp({ config: configured }));
  try {
    const noAuth = await fetch(`${srv2.baseUrl}/api/v3/hiu/consent/request/notify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-HIU-ID': 'CHIP-HIU-01' },
      body: JSON.stringify({ notification: { consentRequestId: 'cr1', status: 'GRANTED' } })
    });
    assert.equal(noAuth.status, 401);

    const wrongHiu = await fetch(`${srv2.baseUrl}/api/v3/hiu/consent/request/notify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer abdm-callback-token',
        'X-HIU-ID': 'WRONG-HIU'
      },
      body: JSON.stringify({ notification: { consentRequestId: 'cr1', status: 'GRANTED' } })
    });
    assert.equal(wrongHiu.status, 403);

    // Data-push without keyMaterial.nonce must be rejected with 400
    const missingNoncePush = await fetch(`${srv2.baseUrl}/api/m3/data-push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        transactionId: 'txn-missing-nonce',
        entries: [{ content: 'abc', careContextReference: 'cc-1' }],
        keyMaterial: { dhPublicKey: { keyValue: 'abc' } }
      })
    });
    assert.equal(missingNoncePush.status, 400);
  } finally {
    await srv2.close();
  }
});

test('Live PostgreSQL M3 end-to-end HIU consent, artefact scope, encrypted data push, FHIR validation, and revocation', async (t) => {
  loadRootEnv();
  const baseConfig = buildConfig();
  if (!baseConfig.databaseConfigured) {
    t.skip('DATABASE_URL not configured');
    return;
  }

  const pool = createDbPool(baseConfig);
  const testChildId = crypto.randomUUID();
  const testGuardianId = crypto.randomUUID();
  const abdmConsentRequestId = `cr-${crypto.randomUUID()}`;
  const artefactId1 = `art-${crypto.randomUUID()}`;
  const artefactId2 = `art-${crypto.randomUUID()}`;
  const hiTxnId = `txn-${crypto.randomUUID()}`;

  const config = buildConfig({
    ...process.env,
    NODE_ENV: 'test',
    ABDM_HIU_ID: 'CHIP-SANDBOX-HIU',
    ABDM_HIU_NAME: 'CHIP Test HIU',
    ABDM_CLIENT_ID: 'test-client-id',
    ABDM_CLIENT_SECRET: 'test-client-secret'
  });

  // Mock ABDM Gateway calls
  const gatewayCalls = [];
  let capturedHiRequestPayload = null;
  const abdmFoundationMock = {
    async callWithGatewayAuth({ path, body }) {
      gatewayCalls.push({ path, body });
      if (path === '/api/hiecm/data-flow/v3/health-information/request') {
        capturedHiRequestPayload = body;
      }
      return { status: 202, data: {} };
    }
  };

  const app = createApp({ config, dbPool: pool, abdmFoundation: abdmFoundationMock });
  const srv = await startTestServer(app);

  try {
    // Setup synthetic guardian + child
    await pool.query(
      `INSERT INTO guardians (id, preferred_abha_address, full_name) VALUES ($1, $2, $3)`,
      [testGuardianId, 'guardian.m3test@sbx', 'Guardian M3 Test']
    );
    await pool.query(
      `INSERT INTO children (id, chip_patient_code, full_name, date_of_birth, gender) VALUES ($1, $2, $3, $4, $5)`,
      [testChildId, `CHIP-M3-${testChildId.slice(0, 8)}`, 'Riya M3 Test', '2022-08-20', 'F']
    );
    await pool.query(
      `INSERT INTO guardian_child_links (id, guardian_id, child_id, relationship, is_primary) VALUES ($1, $2, $3, 'parent_guardian', TRUE)`,
      [crypto.randomUUID(), testGuardianId, testChildId]
    );

    // 0. Guardian ABHA mismatch guard
    const mismatchRes = await fetch(`${srv.baseUrl}/api/m3/consent-requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        childId: testChildId,
        patientAbhaAddress: 'guardian.m3test@sbx',
        purposeCode: 'CAREMGT',
        hiTypes: ['ImmunizationRecord'],
        dateFrom: '2026-01-01T00:00:00.000Z',
        dateTo: '2026-11-30T00:00:00.000Z',
        requestExpiry: '2026-12-30T00:00:00.000Z'
      })
    });
    assert.equal(mismatchRes.status, 400);
    assert.equal((await mismatchRes.json()).code, 'GUARDIAN_CHILD_ABHA_MISMATCH');

    // 1. Initiate consent request for child's own ABHA address
    const initRes = await fetch(`${srv.baseUrl}/api/m3/consent-requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        childId: testChildId,
        patientAbhaAddress: 'riya.child@sbx',
        hipId: 'EXT-HIP-01',
        purposeCode: 'CAREMGT',
        hiTypes: ['ImmunizationRecord', 'WellnessRecord'],
        dateFrom: '2026-01-01T00:00:00.000Z',
        dateTo: '2026-11-30T00:00:00.000Z',
        requestExpiry: '2026-12-30T00:00:00.000Z'
      })
    });
    assert.equal(initRes.status, 202);
    const { requestId: initReqId } = await initRes.json();

    // 2. Callback: on-init
    const onInitRes = await fetch(`${srv.baseUrl}/api/v3/hiu/consent/request/on-init`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer cb-token',
        'X-HIU-ID': 'CHIP-SANDBOX-HIU'
      },
      body: JSON.stringify({
        consentRequest: { id: abdmConsentRequestId },
        response: { requestId: initReqId }
      })
    });
    assert.equal(onInitRes.status, 202);

    // 3. Callback: notify GRANTED with 2 artefacts (and test duplicate idempotency)
    const notifyHeaders = {
      'Content-Type': 'application/json',
      Authorization: 'Bearer cb-token',
      'X-HIU-ID': 'CHIP-SANDBOX-HIU',
      'REQUEST-ID': `cb-req-${crypto.randomUUID()}`
    };
    const notifyBody = {
      notification: {
        consentRequestId: abdmConsentRequestId,
        status: 'GRANTED',
        consentArtefacts: [{ id: artefactId1 }, { id: artefactId2 }]
      }
    };
    const notifyRes1 = await fetch(`${srv.baseUrl}/api/v3/hiu/consent/request/notify`, {
      method: 'POST',
      headers: notifyHeaders,
      body: JSON.stringify(notifyBody)
    });
    assert.equal(notifyRes1.status, 202);
    assert.equal((await notifyRes1.json()).artefactsStored, 2);

    const notifyResDup = await fetch(`${srv.baseUrl}/api/v3/hiu/consent/request/notify`, {
      method: 'POST',
      headers: notifyHeaders,
      body: JSON.stringify(notifyBody)
    });
    assert.equal(notifyResDup.status, 200);
    assert.equal((await notifyResDup.json()).status, 'duplicate_ignored');

    // 4. Fetch artefact & Callback: on-fetch narrows date range to 2026-06-01..2026-10-31
    const fetchArtefactRes = await fetch(`${srv.baseUrl}/api/m3/consent-artefacts/${encodeURIComponent(artefactId1)}/fetch`, {
      method: 'POST'
    });
    assert.equal(fetchArtefactRes.status, 202);
    const { requestId: fetchReqId } = await fetchArtefactRes.json();
    await pool.query(
      `INSERT INTO abdm_transactions (id, abdm_request_id, milestone, operation_type, status) VALUES ($1, $2, 'M3', 'm3_consent_fetch', 'success')`,
      [crypto.randomUUID(), fetchReqId]
    );

    const onFetchRes = await fetch(`${srv.baseUrl}/api/v3/hiu/consent/on-fetch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer cb-token',
        'X-HIU-ID': 'CHIP-SANDBOX-HIU',
        'REQUEST-ID': crypto.randomUUID()
      },
      body: JSON.stringify({
        consent: {
          status: 'GRANTED',
          consentDetail: {
            consentId: artefactId1,
            hip: { id: 'EXT-HIP-01', name: 'External Pediatric Hospital' },
            hiu: { id: 'CHIP-SANDBOX-HIU', name: 'CHIP Test HIU' },
            hiTypes: ['ImmunizationRecord'],
            patient: { id: 'riya.child@sbx' },
            purpose: { code: 'CAREMGT', text: 'Care Management' },
            permission: {
              accessMode: 'VIEW',
              dateRange: { from: '2026-06-01T00:00:00.000Z', to: '2026-10-31T23:59:59.999Z' }
            },
            dataEraseAt: '2026-12-30T23:59:59.999Z'
          }
        },
        response: { requestId: fetchReqId }
      })
    });
    assert.equal(onFetchRes.status, 202);

    // Unknown response.requestId on answer callback must be rejected (403)
    const unknownCorrRes = await fetch(`${srv.baseUrl}/api/v3/hiu/consent/request/on-init`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer cb-token',
        'X-HIU-ID': 'CHIP-SANDBOX-HIU'
      },
      body: JSON.stringify({
        consentRequest: { id: 'fake' },
        response: { requestId: crypto.randomUUID() }
      })
    });
    assert.equal(unknownCorrRes.status, 403);

    // 5. Reject HI request outside approved date range
    const outOfRangeRes = await fetch(`${srv.baseUrl}/api/m3/health-information/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        artefactId: artefactId1,
        dateFrom: '2026-01-01T00:00:00.000Z',
        dateTo: '2026-10-31T23:59:59.999Z'
      })
    });
    assert.equal(outOfRangeRes.status, 400);
    assert.equal((await outOfRangeRes.json()).code, 'OUTSIDE_CONSENT_DATE_RANGE');

    // 6. Initiate valid HI request
    const hiReqRes = await fetch(`${srv.baseUrl}/api/m3/health-information/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ artefactId: artefactId1 })
    });
    assert.equal(hiReqRes.status, 202);
    const { requestId: hiReqId } = await hiReqRes.json();
    assert.ok(capturedHiRequestPayload?.hiRequest?.keyMaterial?.dhPublicKey?.keyValue);

    // 7. Callback: on-request with transactionId
    const hiOnReqRes = await fetch(`${srv.baseUrl}/api/v3/hiu/health-information/on-request`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer cb-token',
        'X-HIU-ID': 'CHIP-SANDBOX-HIU'
      },
      body: JSON.stringify({
        hiRequest: { transactionId: hiTxnId, sessionStatus: 'REQUESTED' },
        response: { requestId: hiReqId }
      })
    });
    assert.equal(hiOnReqRes.status, 202);

    // 8. HIP pushes encrypted ImmunizationRecord FHIR bundle to /api/m3/data-push
    const fhirBundle = buildFhirDocumentBundle({
      hiType: 'ImmunizationRecord',
      child: { id: testChildId, full_name: 'Riya M3 Test', gender: 'F', date_of_birth: '2022-08-20' },
      record: {
        title: 'MMR Dose 1',
        practitionerName: 'Dr. External',
        clinicalData: { vaccineName: 'MMR', vaccineCode: '03', lotNumber: 'MMR-01', doseNumber: 1 }
      },
      facility: { hipId: 'EXT-HIP-01', hipName: 'External Pediatric Hospital' }
    });
    const encrypted = encryptHealthInformation({
      plaintext: JSON.stringify(fhirBundle),
      hiuPublicKeyBase64: capturedHiRequestPayload.hiRequest.keyMaterial.dhPublicKey.keyValue,
      hiuNonceBase64: capturedHiRequestPayload.hiRequest.keyMaterial.nonce
    });

    const pushRes = await fetch(`${srv.baseUrl}/api/m3/data-push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pageNumber: 0,
        pageCount: 1,
        transactionId: hiTxnId,
        entries: [
          {
            content: encrypted.encryptedContent,
            media: 'application/fhir+json',
            checksum: encrypted.checksum,
            careContextReference: 'CC-EXT-001'
          }
        ],
        keyMaterial: encrypted.keyMaterial
      })
    });
    assert.equal(pushRes.status, 202);
    const pushBody = await pushRes.json();
    assert.equal(pushBody.sessionStatus, 'RECEIVED');
    assert.equal(pushBody.storedCount, 1);

    const recListRes = await fetch(`${srv.baseUrl}/api/m3/received-records?transactionId=${encodeURIComponent(hiTxnId)}`);
    assert.equal(recListRes.status, 200);
    const recList = (await recListRes.json()).records;
    assert.equal(recList.length, 1);
    assert.equal(recList[0].hi_type, 'ImmunizationRecord');
    assert.equal(recList[0].fhir_valid, true);
    assert.equal(recList[0].checksum_verified, true);

    // 9. Consent REVOKED stops future HI requests
    const revokeRes = await fetch(`${srv.baseUrl}/api/v3/hiu/consent/request/notify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer cb-token',
        'X-HIU-ID': 'CHIP-SANDBOX-HIU',
        'REQUEST-ID': crypto.randomUUID()
      },
      body: JSON.stringify({
        notification: { consentRequestId: abdmConsentRequestId, status: 'REVOKED' }
      })
    });
    assert.equal(revokeRes.status, 202);

    const postRevokeHiRes = await fetch(`${srv.baseUrl}/api/m3/health-information/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ artefactId: artefactId1 })
    });
    assert.equal(postRevokeHiRes.status, 400);
    assert.equal((await postRevokeHiRes.json()).code, 'CONSENT_NOT_GRANTED');
  } finally {
    await srv.close();
    await pool.query(`DELETE FROM hiu_data_requests WHERE artefact_id IN ($1, $2)`, [artefactId1, artefactId2]);
    await pool.query(`DELETE FROM hiu_consent_artefacts WHERE artefact_id IN ($1, $2)`, [artefactId1, artefactId2]);
    await pool.query(`DELETE FROM hiu_consent_requests WHERE consent_request_id = $1`, [abdmConsentRequestId]);
    await pool.query(`DELETE FROM guardian_child_links WHERE child_id = $1`, [testChildId]);
    await pool.query(`DELETE FROM children WHERE id = $1`, [testChildId]);
    await pool.query(`DELETE FROM guardians WHERE id = $1`, [testGuardianId]);
    await pool.end();
  }
});

test('keyVault encrypts/decrypts ephemeral private keys at rest and rejects bad keys/corrupted ciphertext', () => {
  const key = crypto.randomBytes(32);
  const wrongKey = crypto.randomBytes(32);
  const samplePem = '-----BEGIN PRIVATE KEY-----\nTESTKEYMATERIAL\n-----END PRIVATE KEY-----';

  const encrypted = encryptAtRest(samplePem, key);
  assert.ok(encrypted.startsWith('enc:v1:'));
  assert.equal(encrypted.includes('TESTKEYMATERIAL'), false);
  assert.equal(decryptAtRest(encrypted, key), samplePem);

  assert.throws(() => decryptAtRest(encrypted, wrongKey));
  assert.throws(() => decryptAtRest('enc:v1:bad:bad:bad', key));
  assert.throws(() => encryptAtRest(samplePem, null), /CHIP_KEY_ENCRYPTION_KEY/);
  assert.throws(() => decryptAtRest(encrypted, null), /CHIP_KEY_ENCRYPTION_KEY/);
});

test('M3 handleDataPush separates FHIR validation from receipt, tracks outbox notify failure/retry, and enforces public HTTPS URL', async () => {
  const keyHex = crypto.randomBytes(32).toString('hex');
  const prodConfig = buildConfig({
    NODE_ENV: 'production',
    ABDM_HIU_ID: 'CHIP-SANDBOX-HIU',
    ABDM_CLIENT_ID: 'cid',
    ABDM_CLIENT_SECRET: 'csec',
    ABDM_HIU_DATA_PUSH_URL: 'http://localhost:4000/api/m3/data-push',
    ABDM_REQUIRE_PUBLIC_HTTPS: 'true',
    CHIP_KEY_ENCRYPTION_KEY: keyHex
  });

  // Public HTTPS check blocks localhost when ABDM_REQUIRE_PUBLIC_HTTPS=true
  const svcProd = createHiuService({
    config: prodConfig,
    abdmFoundation: {},
    hiuRepository: {
      async getArtefactById() {
        return {
          artefact_id: 'art-1',
          status: 'GRANTED',
          date_from: '2026-01-01T00:00:00.000Z',
          date_to: '2026-12-31T23:59:59.000Z'
        };
      }
    },
    recordRepository: null
  });
  await assert.rejects(
    () => svcProd.initiateHealthInfoRequest({ artefactId: 'art-1' }),
    (err) => err.code === 'INVALID_DATA_PUSH_URL'
  );

  // Test invalid FHIR -> hiStatus ERRORED, and notify failure -> notifyStatus failed + retry succeeds
  const testConfig = buildConfig({
    NODE_ENV: 'test',
    ABDM_HIU_ID: 'CHIP-SANDBOX-HIU',
    ABDM_CLIENT_ID: 'cid',
    ABDM_CLIENT_SECRET: 'csec',
    CHIP_KEY_ENCRYPTION_KEY: keyHex
  });

  const hiuKeys = generateEphemeralKeyMaterial();
  const encryptedKey = encryptAtRest(hiuKeys.privateKey.export({ type: 'pkcs8', format: 'pem' }), testConfig.keyEncryptionKey);
  let notifyShouldFail = true;
  const reqState = {
    id: crypto.randomUUID(),
    artefact_id: 'art-1',
    transaction_id: 'txn-hiu-1',
    ephemeral_private_key_pem: encryptedKey,
    hiu_nonce: hiuKeys.nonceBase64,
    tx_status: 'acknowledged',
    notify_status: 'pending'
  };
  const savedRows = [];

  const repoMock = {
    async getDataRequestByTxnId() { return reqState; },
    async getArtefactById() { return { artefact_id: 'art-1', status: 'GRANTED', hip_id: 'HIP-1' }; },
    async updateDataRequestByTxnId({ txStatus }) { reqState.tx_status = txStatus; return reqState; },
    async insertReceivedRecord(row) {
      const normalized = {
        ...row,
        care_context_reference: row.careContextReference,
        fhir_valid: row.fhirValid,
        supported_hi_type: row.supportedHiType,
        checksum_verified: row.checksumVerified
      };
      savedRows.push(normalized);
      return normalized;
    },
    async listReceivedRecords() { return savedRows; },
    async eraseEphemeralPrivateKey() { reqState.ephemeral_private_key_pem = '[ERASED]'; },
    async updateDataRequestNotifyOutcome({ notifyStatus, notifyLastError, txStatus }) {
      reqState.notify_status = notifyStatus;
      reqState.notify_last_error = notifyLastError;
      if (txStatus) reqState.tx_status = txStatus;
      return reqState;
    }
  };

  const svc = createHiuService({
    config: testConfig,
    abdmFoundation: {
      async callWithGatewayAuth() {
        if (notifyShouldFail) throw new Error('ABDM notify timeout');
        return { status: 202, data: {} };
      }
    },
    hiuRepository: repoMock,
    recordRepository: null
  });

  // Push an invalid FHIR bundle (missing required Composition/Patient)
  const badEnc = encryptHealthInformation({
    plaintext: JSON.stringify({ resourceType: 'Bundle', type: 'document' }),
    hiuPublicKeyBase64: hiuKeys.publicKeyBase64,
    hiuNonceBase64: hiuKeys.nonceBase64
  });

  const badPushRes = await svc.handleDataPush({
    transactionId: 'txn-hiu-1',
    entries: [{ content: badEnc.encryptedContent, checksum: badEnc.checksum, careContextReference: 'CC-BAD' }],
    keyMaterial: badEnc.keyMaterial
  });
  assert.equal(badPushRes.sessionStatus, 'FAILED');
  assert.equal(badPushRes.statusResponses[0].hiStatus, 'ERRORED');
  assert.equal(badPushRes.notifyStatus, 'failed');
  assert.equal(reqState.tx_status, 'failed');

  // Now push a valid FHIR bundle while notify fails -> validated, notify_status=failed, then retry succeeds -> notified
  savedRows.length = 0;
  reqState.notify_status = 'pending';
  reqState.ephemeral_private_key_pem = encryptedKey;
  const validBundle = buildFhirDocumentBundle({
    hiType: 'ImmunizationRecord',
    child: { id: 'c1', full_name: 'Child Test', gender: 'F', date_of_birth: '2022-01-01' },
    record: { title: 'BCG', practitionerName: 'Dr. X', clinicalData: { vaccineName: 'BCG', vaccineCode: '19' } },
    facility: { hipId: 'HIP-1', hipName: 'Clinic' }
  });
  const goodEnc = encryptHealthInformation({
    plaintext: JSON.stringify(validBundle),
    hiuPublicKeyBase64: hiuKeys.publicKeyBase64,
    hiuNonceBase64: hiuKeys.nonceBase64
  });
  const goodPushRes = await svc.handleDataPush({
    transactionId: 'txn-hiu-1',
    entries: [{ content: goodEnc.encryptedContent, checksum: goodEnc.checksum, careContextReference: 'CC-OK' }],
    keyMaterial: goodEnc.keyMaterial
  });
  assert.equal(goodPushRes.sessionStatus, 'RECEIVED');
  assert.equal(goodPushRes.statusResponses[0].hiStatus, 'OK');
  assert.equal(goodPushRes.notifyStatus, 'failed');
  assert.equal(reqState.tx_status, 'validated');
  assert.equal(reqState.ephemeral_private_key_pem, '[ERASED]');

  // Retry notify succeeds
  notifyShouldFail = false;
  const retryRes = await svc.retryReceiptNotification('txn-hiu-1');
  assert.equal(retryRes.notifyStatus, 'sent');
  assert.equal(reqState.tx_status, 'notified');

  // Duplicate retry is idempotent
  const dupRetry = await svc.retryReceiptNotification('txn-hiu-1');
  assert.equal(dupRetry.alreadyNotified, true);
});

test('M3 consent request maps distinct dateFrom/dateTo/requestExpiry/dataEraseAt and retention cleanup erases expired PHI', async (t) => {
  loadRootEnv();
  const config = buildConfig({
    ...process.env,
    NODE_ENV: 'test',
    ABDM_HIU_ID: 'CHIP-SANDBOX-HIU',
    ABDM_CLIENT_ID: 'cid',
    ABDM_CLIENT_SECRET: 'csec'
  });
  if (!config.databaseConfigured) {
    t.skip('DATABASE_URL not configured');
    return;
  }

  const pool = createDbPool(config);
  const hiuRepo = createHiuRepository(pool);
  let capturedInitBody = null;
  const svc = createHiuService({
    config,
    abdmFoundation: {
      async callWithGatewayAuth({ body }) {
        capturedInitBody = body;
        return { status: 202, data: {} };
      }
    },
    hiuRepository: hiuRepo,
    recordRepository: null
  });

  const crReqId = crypto.randomUUID();
  const artId = `art-ret-${crypto.randomUUID()}`;
  const drId = crypto.randomUUID();
  const txnId = `txn-ret-${crypto.randomUUID()}`;

  try {
    // 1. Verify distinct timestamps in consent init
    const initRes = await svc.initiateConsentRequest({
      patientAbhaAddress: 'patient.ret@sbx',
      hiTypes: ['ImmunizationRecord'],
      dateFrom: '2026-01-01T00:00:00.000Z',
      dateTo: '2026-06-01T00:00:00.000Z',
      requestExpiry: '2026-06-15T00:00:00.000Z',
      dataEraseAt: '2026-12-31T23:59:59.000Z'
    });
    assert.equal(capturedInitBody.consent.permission.dateRange.from, '2026-01-01T00:00:00.000Z');
    assert.equal(capturedInitBody.consent.permission.dateRange.to, '2026-06-01T00:00:00.000Z');
    assert.equal(capturedInitBody.consent.permission.dataEraseAt, '2026-12-31T23:59:59.000Z');
    await pool.query(`DELETE FROM hiu_consent_requests WHERE request_id = $1`, [initRes.requestId]);

    // 2. Verify retention cleanup erases expired PHI and private key while preserving audit metadata
    await pool.query(
      `INSERT INTO hiu_consent_artefacts (artefact_id, status, data_erase_at) VALUES ($1, 'GRANTED', NOW() - INTERVAL '1 hour')`,
      [artId]
    );
    await pool.query(
      `INSERT INTO hiu_data_requests (id, artefact_id, request_id, transaction_id, data_push_url, date_from, date_to, ephemeral_public_key, ephemeral_private_key_pem, hiu_nonce, tx_status)
       VALUES ($1, $2, $3, $4, 'https://hiu.example.org/push', NOW() - INTERVAL '2 days', NOW() - INTERVAL '1 day', 'pub', 'enc:v1:dummy', 'nonce', 'notified')`,
      [drId, artId, crReqId, txnId]
    );
    await pool.query(
      `INSERT INTO hiu_received_records (hiu_data_request_id, transaction_id, artefact_id, care_context_reference, hi_type, fhir_bundle, fhir_valid, bundle_sha256, checksum_verified)
       VALUES ($1, $2, $3, 'CC-RET-1', 'ImmunizationRecord', '{"resourceType":"Bundle"}'::jsonb, TRUE, 'sha-ret', TRUE)`,
      [drId, txnId, artId]
    );

    const cleanup = await svc.cleanupExpiredHealthInformation();
    assert.ok(cleanup.erasedRecordsCount >= 1);
    assert.ok(cleanup.erasedKeysCount >= 1);
    assert.ok(cleanup.expiredArtefactsCount >= 1);

    const recCheck = await pool.query(`SELECT fhir_bundle, bundle_sha256, erased_at FROM hiu_received_records WHERE transaction_id = $1`, [txnId]);
    assert.deepEqual(recCheck.rows[0].fhir_bundle, {});
    assert.equal(recCheck.rows[0].bundle_sha256, 'sha-ret');
    assert.ok(recCheck.rows[0].erased_at);
  } finally {
    await pool.query(`DELETE FROM hiu_received_records WHERE transaction_id = $1`, [txnId]);
    await pool.query(`DELETE FROM hiu_data_requests WHERE id = $1`, [drId]);
    await pool.query(`DELETE FROM hiu_consent_artefacts WHERE artefact_id = $1`, [artId]);
    await pool.end();
  }
});
