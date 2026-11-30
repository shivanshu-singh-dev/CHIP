import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { buildConfig, loadRootEnv } from '../src/config/env.js';
import { createDbPool } from '../src/db/pool.js';
import { createApp } from '../src/app.js';
import { buildFhirDocumentBundle } from '../src/services/fhir/bundleBuilders.js';
import { encryptHealthInformation } from '../src/services/m2/fideliusCrypto.js';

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

    // 4. Callback: on-fetch narrows date range to 2026-06-01..2026-10-31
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
        response: { requestId: crypto.randomUUID() }
      })
    });
    assert.equal(onFetchRes.status, 202);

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
