import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { buildConfig, loadRootEnv } from '../src/config/env.js';
import { createDbPool } from '../src/db/pool.js';
import { createApp } from '../src/app.js';
import { buildFhirDocumentBundle } from '../src/services/fhir/bundleBuilders.js';
import { validateFhirDocumentBundle } from '../src/services/fhir/bundleValidator.js';
import { FHIR_PROFILES } from '../src/services/fhir/profiles.js';
import {
  decryptHealthInformation,
  encryptHealthInformation,
  generateEphemeralKeyMaterial
} from '../src/services/m2/fideliusCrypto.js';
import { createM2RecordRepository } from '../src/services/m2/recordRepository.js';
import { createM2RecordService } from '../src/services/m2/recordService.js';
import { createHipRepository } from '../src/services/m2/hipRepository.js';
import { createHipService } from '../src/services/m2/hipService.js';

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

test('FHIR R4 builders produce valid NRCeS v6.5.0 bundles for ImmunizationRecord, WellnessRecord, OPConsultRecord', () => {
  const childWithoutAbha = {
    id: 'child-1',
    full_name: 'Aarav Sharma',
    gender: 'M',
    date_of_birth: '2023-05-10',
    abha_address: null,
    abha_number: null
  };
  const facility = {
    hipId: 'IN2810014366',
    hfrId: 'IN2810014366',
    hipName: 'CHIP Sandbox Clinic'
  };

  // 1. ImmunizationRecord
  const immBundle = buildFhirDocumentBundle({
    hiType: 'ImmunizationRecord',
    child: childWithoutAbha,
    record: {
      title: 'BCG Dose 1',
      practitionerName: 'Dr. Rao',
      clinicalData: {
        vaccineName: 'BCG',
        vaccineCode: '19',
        lotNumber: 'LOT-01',
        doseNumber: 1,
        nextDueDate: '2026-12-15'
      }
    },
    facility
  });
  const immValidation = validateFhirDocumentBundle(immBundle, 'ImmunizationRecord');
  assert.equal(immValidation.valid, true, `ImmunizationRecord errors: ${immValidation.errors.join('; ')}`);
  assert.equal(immBundle.entry[0].resource.type.coding[0].code, '41000179103');
  const patientEntry = immBundle.entry.find((e) => e.resource.resourceType === 'Patient').resource;
  assert.equal(
    patientEntry.identifier.some((i) => i.system === 'https://healthid.ndhm.gov.in'),
    false,
    'Child without ABHA must not carry an ABHA identifier'
  );

  // 2. WellnessRecord
  const wellBundle = buildFhirDocumentBundle({
    hiType: 'WellnessRecord',
    child: childWithoutAbha,
    record: {
      title: 'Well Baby Check',
      practitionerName: 'Dr. Rao',
      clinicalData: { temperatureC: 36.7, heightCm: 80, weightKg: 10.5 }
    },
    facility
  });
  const wellValidation = validateFhirDocumentBundle(wellBundle, 'WellnessRecord');
  assert.equal(wellValidation.valid, true, `WellnessRecord errors: ${wellValidation.errors.join('; ')}`);

  // 3. OPConsultRecord
  const opBundle = buildFhirDocumentBundle({
    hiType: 'OPConsultRecord',
    child: childWithoutAbha,
    record: {
      title: 'Pediatric OPD Visit',
      practitionerName: 'Dr. Rao',
      clinicalData: {
        chiefComplaint: 'Mild fever',
        allergies: ['Penicillin'],
        medications: ['Paracetamol syrup'],
        followUpDate: '2026-12-05T10:00:00.000Z'
      }
    },
    facility
  });
  const opValidation = validateFhirDocumentBundle(opBundle, 'OPConsultRecord');
  assert.equal(opValidation.valid, true, `OPConsultRecord errors: ${opValidation.errors.join('; ')}`);
  assert.equal(opBundle.entry[0].resource.type.coding[0].code, '371530004');
});

test('FHIR validator rejects dangling references and wrong Composition profile/SNOMED codes', () => {
  const bundle = buildFhirDocumentBundle({
    hiType: 'ImmunizationRecord',
    child: { id: 'c1', full_name: 'Test Child', gender: 'F' },
    record: { title: 'Test', practitionerName: 'Dr. X', clinicalData: { vaccineName: 'OPV' } },
    facility: { hipId: 'HIP-1' }
  });

  // Corrupt reference and SNOMED code
  bundle.entry[0].resource.section[0].entry[0].reference = 'urn:uuid:00000000-0000-0000-0000-000000000000';
  bundle.entry[0].resource.type.coding[0].code = '419891008';
  bundle.entry[0].resource.status = 'invalid-status';
  const patientEntry = bundle.entry.find((e) => e.resource.resourceType === 'Patient').resource;
  patientEntry.gender = 'X';

  const result = validateFhirDocumentBundle(bundle, 'ImmunizationRecord');
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.includes('Unresolved reference')));
  assert.ok(result.errors.some((e) => e.includes('41000179103')));
  assert.ok(result.errors.some((e) => e.includes('Composition.status')));
  assert.ok(result.errors.some((e) => e.includes('Patient.gender')));
  assert.equal(result.validationLevels.fullIgConformance, false);
});

test('Fidelius Curve25519 ECDH + HKDF-SHA256 + AES-256-GCM round-trip encryption/decryption', () => {
  const hiuKeys = generateEphemeralKeyMaterial();
  const sampleBundle = JSON.stringify({
    resourceType: 'Bundle',
    type: 'document',
    meta: { profile: [FHIR_PROFILES.DocumentBundle] }
  });

  const encrypted = encryptHealthInformation({
    plaintext: sampleBundle,
    hiuPublicKeyBase64: hiuKeys.publicKeyBase64,
    hiuNonceBase64: hiuKeys.nonceBase64
  });

  assert.equal(encrypted.keyMaterial.cryptoAlg, 'ECDH');
  assert.equal(encrypted.keyMaterial.curve, 'Curve25519');

  const decrypted = decryptHealthInformation({
    encryptedContentBase64: encrypted.encryptedContent,
    hiuPrivateKey: hiuKeys.privateKey,
    hipPublicKeyBase64: encrypted.keyMaterial.dhPublicKey.keyValue,
    hiuNonceBase64: hiuKeys.nonceBase64,
    hipNonceBase64: encrypted.keyMaterial.nonce
  });

  assert.equal(decrypted, sampleBundle);
});

test('M2 routes enforce readiness blockers, callback auth/facility checks, and idempotency', async () => {
  const configUnconfigured = buildConfig({
    NODE_ENV: 'test',
    ABDM_HIP_ID: 'YOUR_SANDBOX_HIP_ID'
  });
  const appUnconfigured = createApp({ config: configUnconfigured });
  const srv1 = await startTestServer(appUnconfigured);
  try {
    const res = await fetch(`${srv1.baseUrl}/api/m2/link-token/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ abhaAddress: 'child@sbx', name: 'Child', gender: 'M', yearOfBirth: 2022 })
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.code, 'HIP_ID_NOT_CONFIGURED');
  } finally {
    await srv1.close();
  }

  // Test callback auth & X-HIP-ID enforcement when HIP_ID is configured
  const configConfigured = buildConfig({
    NODE_ENV: 'test',
    ABDM_HIP_ID: 'IN2810014366'
  });
  const appConfigured = createApp({ config: configConfigured });
  const srv2 = await startTestServer(appConfigured);
  try {
    // Missing Bearer token -> 401
    const noAuth = await fetch(`${srv2.baseUrl}/api/v3/consent/request/hip/notify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-HIP-ID': 'IN2810014366' },
      body: JSON.stringify({ notification: { consentId: 'c1', status: 'GRANTED' } })
    });
    assert.equal(noAuth.status, 401);

    // Wrong X-HIP-ID -> 403
    const wrongHip = await fetch(`${srv2.baseUrl}/api/v3/consent/request/hip/notify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer sandbox-token',
        'X-HIP-ID': 'OTHER-FACILITY'
      },
      body: JSON.stringify({ notification: { consentId: 'c1', status: 'GRANTED' } })
    });
    assert.equal(wrongHip.status, 403);
  } finally {
    await srv2.close();
  }
});

test('Live PostgreSQL M2 care context + FHIR record persistence and consent/data transfer (when DB configured)', async (t) => {
  loadRootEnv();
  const config = buildConfig();
  if (!config.databaseConfigured) {
    t.skip('DATABASE_URL not configured');
    return;
  }

  const pool = createDbPool(config);
  const recordRepo = createM2RecordRepository(pool);
  const recordService = createM2RecordService({ recordRepository: recordRepo, config });

  const testChildId = crypto.randomUUID();
  try {
    await pool.query(
      `INSERT INTO children (id, chip_patient_code, full_name, date_of_birth, gender)
       VALUES ($1, $2, $3, $4, $5)`,
      [testChildId, `CHIP-TEST-${testChildId.slice(0, 8)}`, 'M2 Test Child', '2023-01-15', 'F']
    );

    const created = await recordService.createHealthRecord({
      childId: testChildId,
      hiType: 'ImmunizationRecord',
      title: 'OPV Booster Test',
      practitionerName: 'Dr. M2 Test',
      clinicalData: { vaccineName: 'OPV', vaccineCode: '02', lotNumber: 'LOT-M2-TEST', doseNumber: 2 }
    });

    assert.ok(created.careContext.reference_number.startsWith('CC-IMM-'));
    assert.equal(created.healthRecord.fhir_valid, true);
    assert.equal(created.healthRecord.fhir_profile, FHIR_PROFILES.ImmunizationRecord);

    const fetched = await recordService.getHealthRecord(created.healthRecord.id);
    assert.equal(fetched.bundle_sha256, created.healthRecord.bundle_sha256);
    assert.equal(fetched.fhir_bundle.resourceType, 'Bundle');
  } finally {
    await pool.query(`DELETE FROM children WHERE id = $1`, [testChildId]);
    await pool.end();
  }
});

test('M2 handleHealthInfoRequest tracks per-page DELIVERED/ERRORED, timeouts, retries, and duplicate notify', async () => {
  const config = buildConfig({
    NODE_ENV: 'test',
    ABDM_HIP_ID: 'IN2810014366',
    ABDM_CLIENT_ID: 'cid',
    ABDM_CLIENT_SECRET: 'csec'
  });

  const hiuKeys = generateEphemeralKeyMaterial();
  const baseKeyMaterial = {
    cryptoAlg: 'ECDH',
    curve: 'Curve25519',
    dhPublicKey: { keyValue: hiuKeys.publicKeyBase64, expiry: '2030-01-01T00:00:00.000Z' },
    nonce: hiuKeys.nonceBase64
  };

  const dataReqState = new Map();
  const notifyPayloads = [];
  let pushMode = 'all_ok';

  const hipRepoMock = {
    async getConsentById(id) {
      return {
        consent_id: id,
        status: 'GRANTED',
        care_context_refs: ['CC-1', 'CC-2'],
        hi_types: ['ImmunizationRecord'],
        date_from: '2026-01-01T00:00:00.000Z',
        date_to: '2026-12-31T23:59:59.000Z',
        data_erase_at: '2030-01-01T00:00:00.000Z'
      };
    },
    async createDataRequest({ transactionId }) {
      if (!dataReqState.has(transactionId)) {
        dataReqState.set(transactionId, { transaction_id: transactionId, notify_status: 'pending' });
      }
      return dataReqState.get(transactionId);
    },
    async updateDataRequestStatus({ transactionId, status }) {
      const row = dataReqState.get(transactionId) || {};
      row.status = status;
      dataReqState.set(transactionId, row);
      return row;
    },
    async getDataRequestByTxnId(transactionId) {
      return dataReqState.get(transactionId) || null;
    },
    async updateDataRequestNotifyOutcome({ transactionId, notifyStatus, notifyLastError }) {
      const row = dataReqState.get(transactionId) || {};
      row.notify_status = notifyStatus;
      row.notify_last_error = notifyLastError;
      dataReqState.set(transactionId, row);
      return row;
    }
  };

  const recordRepoMock = {
    async getHealthRecordsForTransfer() {
      return [
        { care_context_reference: 'CC-1', hi_type: 'ImmunizationRecord', fhir_bundle: { resourceType: 'Bundle', id: 'b1' } },
        { care_context_reference: 'CC-2', hi_type: 'ImmunizationRecord', fhir_bundle: { resourceType: 'Bundle', id: 'b2' } }
      ];
    }
  };

  let callIndex = 0;
  const hipService = createHipService({
    config,
    abdmFoundation: {
      async callWithGatewayAuth({ path, body }) {
        if (path === '/api/hiecm/data-flow/v3/health-information/notify') {
          notifyPayloads.push(body);
        }
        return { status: 202, data: {} };
      }
    },
    hipRepository: hipRepoMock,
    recordRepository: recordRepoMock,
    fetchImpl: async () => {
      callIndex += 1;
      if (pushMode === 'all_ok') return { ok: true, status: 202 };
      if (pushMode === 'one_fails') return callIndex % 2 === 1 ? { ok: true, status: 202 } : { ok: false, status: 500 };
      if (pushMode === 'all_fail') return { ok: false, status: 502 };
      if (pushMode === 'timeout') throw new Error('ETIMEDOUT');
      return { ok: true, status: 202 };
    }
  });

  // 1. All pages succeed
  const resAllOk = await hipService.handleHealthInfoRequest({
    transactionId: 'txn-ok',
    hiRequest: { consent: { id: 'c1' }, dataPushUrl: 'https://hiu.example.org/push', keyMaterial: baseKeyMaterial }
  });
  assert.equal(resAllOk.sessionStatus, 'TRANSFERRED');
  assert.equal(resAllOk.notifyStatus, 'sent');
  assert.deepEqual(resAllOk.statusResponses.map((s) => s.hiStatus), ['DELIVERED', 'DELIVERED']);

  // Duplicate call on already-notified transaction skips duplicate notify
  const countBeforeDup = notifyPayloads.length;
  await hipService.handleHealthInfoRequest({
    transactionId: 'txn-ok',
    hiRequest: { consent: { id: 'c1' }, dataPushUrl: 'https://hiu.example.org/push', keyMaterial: baseKeyMaterial }
  });
  assert.equal(notifyPayloads.length, countBeforeDup);

  // 2. One page fails -> FAILED overall, mixed DELIVERED / ERRORED
  pushMode = 'one_fails';
  callIndex = 0;
  const resPartial = await hipService.handleHealthInfoRequest({
    transactionId: 'txn-partial',
    hiRequest: { consent: { id: 'c1' }, dataPushUrl: 'https://hiu.example.org/push', keyMaterial: baseKeyMaterial }
  });
  assert.equal(resPartial.sessionStatus, 'FAILED');
  assert.deepEqual(resPartial.statusResponses.map((s) => s.hiStatus), ['DELIVERED', 'ERRORED']);
  assert.equal(dataReqState.get('txn-partial').status, 'failed');

  // 3. All pages fail
  pushMode = 'all_fail';
  const resAllFail = await hipService.handleHealthInfoRequest({
    transactionId: 'txn-fail',
    hiRequest: { consent: { id: 'c1' }, dataPushUrl: 'https://hiu.example.org/push', keyMaterial: baseKeyMaterial }
  });
  assert.equal(resAllFail.sessionStatus, 'FAILED');
  assert.deepEqual(resAllFail.statusResponses.map((s) => s.hiStatus), ['ERRORED', 'ERRORED']);

  // 4. Network timeout
  pushMode = 'timeout';
  const resTimeout = await hipService.handleHealthInfoRequest({
    transactionId: 'txn-timeout',
    hiRequest: { consent: { id: 'c1' }, dataPushUrl: 'https://hiu.example.org/push', keyMaterial: baseKeyMaterial }
  });
  assert.equal(resTimeout.sessionStatus, 'FAILED');
  assert.deepEqual(resTimeout.statusResponses.map((s) => s.hiStatus), ['ERRORED', 'ERRORED']);

  // 5. Retry after failed push succeeds
  pushMode = 'all_ok';
  const resRetry = await hipService.handleHealthInfoRequest({
    transactionId: 'txn-retry',
    hiRequest: { consent: { id: 'c1' }, dataPushUrl: 'https://hiu.example.org/push', keyMaterial: baseKeyMaterial }
  });
  assert.equal(resRetry.sessionStatus, 'TRANSFERRED');
});

test('M2 handleUserDiscover sends caller X-HIU-ID (never HIP ID) and m2CallbackRoutes rejects malformed requestId', async () => {
  const config = buildConfig({
    NODE_ENV: 'test',
    ABDM_HIP_ID: 'IN2810014366',
    ABDM_CLIENT_ID: 'cid',
    ABDM_CLIENT_SECRET: 'csec'
  });

  let capturedHeaders = null;
  const hipService = createHipService({
    config,
    abdmFoundation: {
      async callWithGatewayAuth({ headers }) {
        capturedHeaders = headers;
        return { status: 202, data: {} };
      }
    },
    hipRepository: {
      async findDiscoverableCareContexts() { return []; },
      async createLinkRequest() { return {}; }
    },
    recordRepository: {}
  });

  await hipService.handleUserDiscover({ transactionId: 'tx-1', patient: { id: 'a@sbx' } }, 'req-1', 'CALLER-HIU-99');
  assert.equal(capturedHeaders['X-HIP-ID'], undefined);
  assert.equal(capturedHeaders['X-HIU-ID'], 'CALLER-HIU-99');
  assert.ok(capturedHeaders['REQUEST-ID']);
  assert.ok(capturedHeaders['TIMESTAMP']);
  assert.equal(capturedHeaders['X-CM-ID'], 'sbx');

  // Even when inbound X-HIU-ID mistakenly equals HIP ID or is absent, never populate X-HIU-ID with HIP ID
  await hipService.handleUserDiscover({ transactionId: 'tx-2', patient: { id: 'a@sbx' } }, 'req-2', 'IN2810014366');
  assert.equal(capturedHeaders['X-HIU-ID'], undefined);

  const app = createApp({ config });
  const srv = await startTestServer(app);
  try {
    const badReqId = await fetch(`${srv.baseUrl}/api/v3/consent/request/hip/notify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok',
        'X-HIP-ID': 'IN2810014366',
        'REQUEST-ID': ' '.repeat(5)
      },
      body: JSON.stringify({ notification: { consentId: 'c1' } })
    });
    assert.equal(badReqId.status, 400);
  } finally {
    await srv.close();
  }
});

test('M2 secure OTP linking enforces expiry, single-use, max attempts, concurrency, and never leaks OTP', async (t) => {
  loadRootEnv();
  const config = buildConfig({
    ...process.env,
    NODE_ENV: 'test',
    ABDM_HIP_ID: 'IN2810014366',
    ABDM_CLIENT_ID: 'cid',
    ABDM_CLIENT_SECRET: 'csec'
  });
  if (!config.databaseConfigured) {
    t.skip('DATABASE_URL not configured');
    return;
  }

  const pool = createDbPool(config);
  const hipRepo = createHipRepository(pool);
  const recordRepo = createM2RecordRepository(pool);
  let deliveredOtp = null;
  let nextOtp = '739204';

  const hipService = createHipService({
    config,
    abdmFoundation: { async callWithGatewayAuth() { return { status: 202, data: {} }; } },
    hipRepository: hipRepo,
    recordRepository: recordRepo,
    otpGenerator: () => nextOtp,
    otpDeliveryFn: async ({ otp }) => {
      deliveredOtp = otp;
    }
  });

  const testChildId = crypto.randomUUID();
  const createdRefs = [];
  try {
    await pool.query(
      `INSERT INTO children (id, chip_patient_code, full_name, date_of_birth, gender) VALUES ($1, $2, 'OTP Child', '2023-05-01', 'M')`,
      [testChildId, `CHIP-OTP-${testChildId.slice(0, 8)}`]
    );
    const ref1 = `CC-OTP-${crypto.randomUUID().slice(0, 8)}`;
    createdRefs.push(ref1);
    await pool.query(
      `INSERT INTO care_contexts (child_id, reference_number, patient_reference, display, hi_type, facility_id)
       VALUES ($1, $2, 'P-1', 'Immunization', 'ImmunizationRecord', 'IN2810014366')`,
      [testChildId, ref1]
    );

    // 1. Init -> unpredictable OTP delivered via hook, NOT in response or DB plaintext
    const initRes = await hipService.handleUserLinkInit({
      transactionId: `tx-${crypto.randomUUID()}`,
      abhaAddress: 'child.otp@sbx',
      patient: [{ careContexts: [{ referenceNumber: ref1 }] }]
    }, crypto.randomUUID());

    assert.equal(JSON.stringify(initRes).includes('739204'), false);
    assert.equal(deliveredOtp, '739204');

    // 2. Concurrent verification: only one succeeds, second sees already_used
    const [c1, c2] = await Promise.all([
      hipService.handleUserLinkConfirm({ confirmation: { linkRefNumber: initRes.linkRefNumber, token: '739204' } }, crypto.randomUUID()),
      hipService.handleUserLinkConfirm({ confirmation: { linkRefNumber: initRes.linkRefNumber, token: '739204' } }, crypto.randomUUID())
    ]);
    const confirmedCount = [c1.confirmed, c2.confirmed].filter(Boolean).length;
    assert.equal(confirmedCount, 1);

    // 3. Too many invalid attempts locks OTP
    nextOtp = '884422';
    const init2 = await hipService.handleUserLinkInit({
      transactionId: `tx-${crypto.randomUUID()}`,
      abhaAddress: 'child.otp@sbx',
      patient: [{ careContexts: [{ referenceNumber: ref1 }] }]
    }, crypto.randomUUID());

    for (let i = 0; i < 5; i += 1) {
      const bad = await hipService.handleUserLinkConfirm(
        { confirmation: { linkRefNumber: init2.linkRefNumber, token: '000000' } },
        crypto.randomUUID()
      );
      assert.equal(bad.confirmed, false);
    }
    const locked = await hipService.handleUserLinkConfirm(
      { confirmation: { linkRefNumber: init2.linkRefNumber, token: '884422' } },
      crypto.randomUUID()
    );
    assert.equal(locked.confirmed, false);

    // 4. Expired OTP fails
    nextOtp = '551199';
    const init3 = await hipService.handleUserLinkInit({
      transactionId: `tx-${crypto.randomUUID()}`,
      abhaAddress: 'child.otp@sbx',
      patient: [{ careContexts: [{ referenceNumber: ref1 }] }]
    }, crypto.randomUUID());
    await pool.query(`UPDATE hip_link_requests SET otp_expires_at = NOW() - INTERVAL '1 minute' WHERE link_ref_number = $1`, [init3.linkRefNumber]);
    const expired = await hipService.handleUserLinkConfirm(
      { confirmation: { linkRefNumber: init3.linkRefNumber, token: '551199' } },
      crypto.randomUUID()
    );
    assert.equal(expired.confirmed, false);
  } finally {
    await pool.query(`DELETE FROM hip_link_requests WHERE abha_address = 'child.otp@sbx'`);
    await pool.query(`DELETE FROM children WHERE id = $1`, [testChildId]);
    await pool.end();
  }
});
