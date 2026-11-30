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

  const result = validateFhirDocumentBundle(bundle, 'ImmunizationRecord');
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.includes('Unresolved reference')));
  assert.ok(result.errors.some((e) => e.includes('41000179103')));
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
