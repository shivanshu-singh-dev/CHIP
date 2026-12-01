import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { buildConfig, loadRootEnv } from '../src/config/env.js';
import { createDbPool } from '../src/db/pool.js';
import { buildFhirDocumentBundle } from '../src/services/fhir/bundleBuilders.js';
import { validateFhirDocumentBundle } from '../src/services/fhir/bundleValidator.js';
import { validateConfiguredDataReceiptUrl } from '../src/utils/validation.js';
import { createHiuRepository } from '../src/services/m3/hiuRepository.js';
import { createHiuService } from '../src/services/m3/hiuService.js';
import { createApp } from '../src/app.js';

loadRootEnv();

test('FHIR validator distinguishes 5 conformance levels and validates NRCeS v6.5.0 StructureDefinitions', () => {
  const sampleChild = {
    id: 'child-101',
    full_name: 'Aarav Rao',
    gender: 'M',
    date_of_birth: '2022-05-14'
  };

  // Positive ImmunizationRecord
  const immBundle = buildFhirDocumentBundle({
    hiType: 'ImmunizationRecord',
    child: sampleChild,
    record: {
      title: 'BCG Childhood Immunisation',
      practitionerName: 'Dr. Ananya Sharma',
      clinicalData: { vaccineName: 'BCG', vaccineCode: '19', doseNumber: 1 }
    },
    facility: { hipId: 'CHIP-HIP', hipName: 'CHIP Clinic' }
  });
  const immResult = validateFhirDocumentBundle(immBundle, 'ImmunizationRecord');
  assert.equal(immResult.valid, true);
  assert.equal(immResult.validationLevels.jsonParsed, true);
  assert.equal(immResult.validationLevels.genericFhirValid, true);
  assert.equal(immResult.validationLevels.abdmProfileValid, true);
  assert.equal(immResult.validationLevels.terminologyValid, true);
  assert.equal(immResult.validationLevels.fullIgConformance, false);

  // Negative ImmunizationRecord: invalid section SNOMED code
  const badImmSection = structuredClone(immBundle);
  badImmSection.entry[0].resource.section[0].code.coding[0].code = '9999999';
  const badImmRes = validateFhirDocumentBundle(badImmSection, 'ImmunizationRecord');
  assert.equal(badImmRes.valid, false);
  assert.equal(badImmRes.validationLevels.terminologyValid, false);

  // Positive & Negative OPConsultRecord: Composition.encounter is mandatory
  const opBundle = buildFhirDocumentBundle({
    hiType: 'OPConsultRecord',
    child: sampleChild,
    record: {
      title: 'OPD Visit',
      practitionerName: 'Dr. Ananya Sharma',
      clinicalData: { chiefComplaint: 'Fever', medications: ['Paracetamol'] }
    },
    facility: { hipId: 'CHIP-HIP', hipName: 'CHIP Clinic' }
  });
  assert.equal(validateFhirDocumentBundle(opBundle, 'OPConsultRecord').valid, true);

  const missingEncounterRef = structuredClone(opBundle);
  delete missingEncounterRef.entry[0].resource.encounter;
  const opErr = validateFhirDocumentBundle(missingEncounterRef, 'OPConsultRecord');
  assert.equal(opErr.valid, false);
  assert.equal(opErr.validationLevels.abdmProfileValid, false);

  // Positive & Negative WellnessRecord: invalid UCUM system + malformed extension
  const wellnessBundle = buildFhirDocumentBundle({
    hiType: 'WellnessRecord',
    child: sampleChild,
    record: {
      title: 'Growth Check',
      practitionerName: 'Dr. Ananya Sharma',
      clinicalData: { heightCm: 80, weightKg: 10.5 }
    },
    facility: { hipId: 'CHIP-HIP', hipName: 'CHIP Clinic' }
  });
  assert.equal(validateFhirDocumentBundle(wellnessBundle, 'WellnessRecord').valid, true);

  const badExtensionAndUcum = structuredClone(wellnessBundle);
  badExtensionAndUcum.extension = [{ url: '' }];
  const obsEntry = badExtensionAndUcum.entry.find((e) => e.resource.resourceType === 'Observation');
  obsEntry.resource.valueQuantity.system = 'http://invalid.example.org';
  const wellErr = validateFhirDocumentBundle(badExtensionAndUcum, 'WellnessRecord');
  assert.equal(wellErr.valid, false);
  assert.equal(wellErr.validationLevels.abdmProfileValid, false);
  assert.equal(wellErr.validationLevels.terminologyValid, false);
});

test('M3 data-receipt URL configuration preserves local dev and rejects insecure/credentialed external targets', () => {
  const localValid = validateConfiguredDataReceiptUrl('http://localhost:4000/api/m3/data-push', {
    requirePublicHttps: false,
    bridgeCallbackUrl: 'https://chip.example.org/api/v3'
  });
  assert.equal(localValid.valid, true);
  assert.equal(localValid.warnings.length > 0, true);

  const localBlockedInIntegration = validateConfiguredDataReceiptUrl('http://localhost:4000/api/m3/data-push', {
    requirePublicHttps: true
  });
  assert.equal(localBlockedInIntegration.valid, false);

  const privateBlocked = validateConfiguredDataReceiptUrl('https://10.0.0.5/api/m3/data-push', {
    requirePublicHttps: true
  });
  assert.equal(privateBlocked.valid, false);

  const credentialsBlocked = validateConfiguredDataReceiptUrl('https://user:pass@chip.example.org/api/m3/data-push', {
    requirePublicHttps: true
  });
  assert.equal(credentialsBlocked.valid, false);

  const wrongPath = validateConfiguredDataReceiptUrl('https://chip.example.org/wrong-path', {
    requirePublicHttps: true
  });
  assert.equal(wrongPath.valid, false);

  const callbackCollision = validateConfiguredDataReceiptUrl('https://chip.example.org/api/m3/data-push', {
    requirePublicHttps: true,
    bridgeCallbackUrl: 'https://chip.example.org/api/m3/data-push'
  });
  assert.equal(callbackCollision.valid, false);

  const productionHttpsValid = validateConfiguredDataReceiptUrl('https://chip.example.org/api/m3/data-push', {
    requirePublicHttps: true,
    bridgeCallbackUrl: 'https://chip.example.org/api'
  });
  assert.equal(productionHttpsValid.valid, true);

  const cfgExternal = buildConfig({
    NODE_ENV: 'development',
    ABDM_INTEGRATION_MODE: 'external',
    ABDM_HIU_DATA_PUSH_URL: 'http://localhost:4000/api/m3/data-push'
  });
  const hiuSvc = createHiuService({
    config: cfgExternal,
    abdmFoundation: {},
    hiuRepository: {}
  });
  const readiness = hiuSvc.getReadiness();
  assert.equal(readiness.dataReceiptConfigured, false);
  assert.equal(readiness.blockers.some((b) => /HTTPS/i.test(b)), true);
});

test('OpenAPI /api-docs.json documents Operator Auth, M2 retry, HPR masters, and HFR deduplicate', async () => {
  const app = createApp({
    config: buildConfig({ NODE_ENV: 'test', CHIP_OPERATOR_AUTH_ENABLED: 'false' }),
    dbPool: null
  });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = server.address().port;
    const response = await fetch(`http://127.0.0.1:${port}/api-docs.json`, {
      headers: { Connection: 'close' }
    });
    assert.equal(response.status, 200);
    const spec = await response.json();
    const paths = Object.keys(spec.paths || {});
    assert.equal(paths.includes('/api/operator/login'), true);
    assert.equal(paths.includes('/api/m2/notifications/{transactionId}/retry'), true);
    assert.equal(paths.includes('/api/m4/hpr/masters/{type}'), true);
    assert.equal(paths.includes('/api/m4/hfr/deduplicate'), true);
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Live PostgreSQL M3 retention cleanup records completed audit run and is idempotent', async (t) => {
  const config = buildConfig();
  if (!config.databaseConfigured) {
    t.skip('PostgreSQL is not configured.');
    return;
  }
  const pool = createDbPool(config);
  const hiuRepo = createHiuRepository(pool);
  const reqUuid = crypto.randomUUID();
  const abdmConsentReqId = `p2-cr-${crypto.randomUUID()}`;
  const artefactId = `p2-art-${crypto.randomUUID()}`;

  try {
    await pool.query(
      `INSERT INTO hiu_consent_requests (
        patient_abha_address, hiu_id, requester_name, purpose_code, purpose_text,
        hi_types, date_from, date_to, request_expiry, consent_expiry, data_erase_at,
        request_id, consent_request_id, consent_status, tx_status
      ) VALUES (
        'p2test@sbx', 'CHIP-HIU', 'CHIP', 'CAREMGT', 'Care Management',
        '["ImmunizationRecord"]'::jsonb, NOW() - INTERVAL '30 days', NOW() - INTERVAL '10 days',
        NOW() - INTERVAL '1 day', NOW() - INTERVAL '1 hour', NOW() - INTERVAL '1 hour',
        $1, $2, 'GRANTED', 'answered'
      )`,
      [reqUuid, abdmConsentReqId]
    );
    await hiuRepo.upsertConsentArtefact({
      artefactId,
      consentRequestId: abdmConsentReqId,
      patientAbhaAddress: 'p2test@sbx',
      hiuId: 'CHIP-HIU',
      status: 'GRANTED',
      hiTypes: ['ImmunizationRecord'],
      careContexts: [],
      dateFrom: new Date(Date.now() - 30 * 86400_000).toISOString(),
      dateTo: new Date(Date.now() - 10 * 86400_000).toISOString(),
      dataEraseAt: new Date(Date.now() - 3600_000).toISOString(),
      rawArtefact: { consentId: artefactId }
    });

    const first = await hiuRepo.cleanupExpiredData();
    assert.equal(first.expiredArtefactsCount >= 1, true);
    assert.equal(first.expiredRequestsCount >= 1, true);

    // Repeat call must be idempotent (zero changes for these artefacts/requests on second pass)
    const second = await hiuRepo.cleanupExpiredData();
    assert.equal(second.erasedRecordsCount, 0);
    assert.equal(second.erasedKeysCount, 0);

    const reqRow = await pool.query(`SELECT consent_status FROM hiu_consent_requests WHERE consent_request_id = $1`, [abdmConsentReqId]);
    assert.equal(reqRow.rows[0]?.consent_status, 'EXPIRED');

    const artRow = await pool.query(`SELECT status, raw_artefact FROM hiu_consent_artefacts WHERE artefact_id = $1`, [artefactId]);
    assert.equal(artRow.rows[0]?.status, 'EXPIRED');
    assert.equal(artRow.rows[0]?.raw_artefact, null);

    const runRows = await pool.query(`SELECT status FROM retention_cleanup_runs ORDER BY started_at DESC LIMIT 2`);
    assert.equal(runRows.rows.length >= 2, true);
    assert.equal(runRows.rows[0].status, 'completed');
  } finally {
    await pool.query(`DELETE FROM hiu_consent_artefacts WHERE artefact_id = $1`, [artefactId]);
    await pool.query(`DELETE FROM hiu_consent_requests WHERE consent_request_id = $1`, [abdmConsentReqId]);
    await pool.end();
  }
});
