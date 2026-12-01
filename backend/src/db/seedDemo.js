import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildConfig, loadRootEnv } from '../config/env.js';
import { createDbPool } from './pool.js';
import { createM2RecordRepository } from '../services/m2/recordRepository.js';
import { buildFhirDocumentBundle } from '../services/fhir/bundleBuilders.js';
import { validateFhirDocumentBundle } from '../services/fhir/bundleValidator.js';

/**
 * Populates idempotent synthetic demonstration data for local CHIP UI verification.
 * Uses strictly synthetic identifiers, never creates operator login credentials,
 * and never uses real Aadhaar numbers, OTPs, or real patient data.
 */
export async function seedSyntheticDemoData(pool) {
  const repo = createM2RecordRepository(pool);

  // 1. Synthetic Guardians
  const g1 = await pool.query(
    `INSERT INTO guardians (id, abha_number, preferred_abha_address, full_name, gender, date_of_birth, mobile_masked, kyc_verified, abha_status)
     VALUES ($1, '91-0000-0000-0001', 'meera.syn@sbx', 'Meera Rao', 'F', '1992-08-15', 'XXXXXX4321', true, 'ACTIVE')
     ON CONFLICT (abha_number) DO UPDATE SET full_name = EXCLUDED.full_name
     RETURNING id`,
    [crypto.randomUUID()]
  );
  const g2 = await pool.query(
    `INSERT INTO guardians (id, abha_number, preferred_abha_address, full_name, gender, date_of_birth, mobile_masked, kyc_verified, abha_status)
     VALUES ($1, '91-0000-0000-0002', 'rohan.syn@sbx', 'Rohan Verma', 'M', '1990-04-22', 'XXXXXX8765', true, 'ACTIVE')
     ON CONFLICT (abha_number) DO UPDATE SET full_name = EXCLUDED.full_name
     RETURNING id`,
    [crypto.randomUUID()]
  );

  // 2. Synthetic Children
  const c1Res = await pool.query(
    `INSERT INTO children (id, chip_patient_code, full_name, date_of_birth, gender)
     VALUES ($1, 'CHIP-SYN-001', 'Aarav Rao', '2022-05-14', 'M')
     ON CONFLICT (chip_patient_code) DO UPDATE SET full_name = EXCLUDED.full_name
     RETURNING *`,
    [crypto.randomUUID()]
  );
  const c2Res = await pool.query(
    `INSERT INTO children (id, chip_patient_code, full_name, date_of_birth, gender)
     VALUES ($1, 'CHIP-SYN-002', 'Ananya Verma', '2023-11-02', 'F')
     ON CONFLICT (chip_patient_code) DO UPDATE SET full_name = EXCLUDED.full_name
     RETURNING *`,
    [crypto.randomUUID()]
  );
  const c3Res = await pool.query(
    `INSERT INTO children (id, chip_patient_code, full_name, date_of_birth, gender)
     VALUES ($1, 'CHIP-SYN-003', 'Kabir Nair', '2021-03-19', 'M')
     ON CONFLICT (chip_patient_code) DO UPDATE SET full_name = EXCLUDED.full_name
     RETURNING *`,
    [crypto.randomUUID()]
  );

  const child1 = c1Res.rows[0];
  const child2 = c2Res.rows[0];

  await pool.query(
    `INSERT INTO guardian_child_links (id, guardian_id, child_id, relationship, is_primary)
     VALUES ($1, $2, $3, 'mother', true)
     ON CONFLICT (guardian_id, child_id) DO NOTHING`,
    [crypto.randomUUID(), g1.rows[0].id, child1.id]
  );
  await pool.query(
    `INSERT INTO guardian_child_links (id, guardian_id, child_id, relationship, is_primary)
     VALUES ($1, $2, $3, 'father', true)
     ON CONFLICT (guardian_id, child_id) DO NOTHING`,
    [crypto.randomUUID(), g2.rows[0].id, child2.id]
  );

  // 3. Synthetic Clinical Health Records (NRCeS FHIR R4 v6.5.0)
  const existingRecs = await pool.query(
    `SELECT reference_number FROM care_contexts WHERE reference_number = ANY($1::text[])`,
    [['SYN-CC-IMM-001', 'SYN-CC-WEL-002', 'SYN-CC-OPD-003']]
  );
  const existingRefs = new Set(existingRecs.rows.map((r) => r.reference_number));

  const recordsToSeed = [
    {
      ref: 'SYN-CC-IMM-001',
      child: child1,
      hiType: 'ImmunizationRecord',
      title: 'BCG Childhood Immunisation',
      practitionerName: 'Dr. Kavita Iyer',
      facilityName: 'Lotus Child Care Clinic',
      linkStatus: 'linked',
      clinicalData: { vaccineName: 'BCG Vaccine', vaccineCode: '19', doseNumber: 1, lotNumber: 'SYN-BCG-01' }
    },
    {
      ref: 'SYN-CC-WEL-002',
      child: child2,
      hiType: 'WellnessRecord',
      title: '18-Month Paediatric Wellness Check',
      practitionerName: 'Dr. Arjun Menon',
      facilityName: 'Lotus Child Care Clinic',
      linkStatus: 'unlinked',
      clinicalData: { temperatureC: 36.7, heightCm: 81.5, weightKg: 10.8 }
    },
    {
      ref: 'SYN-CC-OPD-003',
      child: child1,
      hiType: 'OPConsultRecord',
      title: 'Paediatric Outpatient Follow-Up',
      practitionerName: 'Dr. Kavita Iyer',
      facilityName: 'Lotus Child Care Clinic',
      linkStatus: 'link_pending',
      clinicalData: { chiefComplaint: 'Routine growth & nutrition follow-up', medications: ['Vitamin D3 Drops 400 IU'] }
    }
  ];

  for (const item of recordsToSeed) {
    if (existingRefs.has(item.ref)) continue;
    const bundle = buildFhirDocumentBundle({
      hiType: item.hiType,
      child: item.child,
      record: {
        title: item.title,
        practitionerName: item.practitionerName,
        clinicalData: item.clinicalData
      },
      facility: { hipId: 'SYN-HIP', hipName: item.facilityName }
    });
    const validation = validateFhirDocumentBundle(bundle, item.hiType);
    const saved = await repo.createCareContextAndRecord({
      childId: item.child.id,
      careContextReference: item.ref,
      careContextDisplay: item.title,
      patientReference: `SYN-PAT-${item.child.chip_patient_code}`,
      hiType: item.hiType,
      visitDate: new Date().toISOString(),
      facilityId: 'SYN-HIP',
      title: item.title,
      recordedAt: new Date().toISOString(),
      practitionerName: item.practitionerName,
      organizationName: item.facilityName,
      clinicalData: item.clinicalData,
      fhirBundle: bundle,
      fhirProfile: validation.summary.profile,
      validationSummary: validation,
      bundleSha256: crypto.createHash('sha256').update(JSON.stringify(bundle)).digest('hex')
    });
    if (item.linkStatus !== 'unlinked' && saved?.careContext?.id) {
      await pool.query(`UPDATE care_contexts SET link_status = $2 WHERE id = $1`, [
        saved.careContext.id,
        item.linkStatus
      ]);
    }
  }

  await pool.query(
    `INSERT INTO hip_link_requests (flow_type, request_id, abha_address, child_id, care_context_refs, status)
     VALUES ('hip_initiated', '00000000-0000-4000-8000-000000000101', 'aarav.syn@sbx', $1, '["SYN-CC-IMM-001"]'::jsonb, 'answered')
     ON CONFLICT (request_id) DO NOTHING`,
    [child1.id]
  );

  // 4. Synthetic Consent Requests, Authorisations & Received Records
  await pool.query(
    `INSERT INTO hiu_consent_requests (
       child_id, patient_abha_address, hiu_id, requester_name, purpose_code, purpose_text,
       hi_types, date_from, date_to, request_expiry, consent_expiry, data_erase_at,
       request_id, consent_request_id, consent_status, tx_status
     ) VALUES (
       $1, 'aarav.syn@sbx', 'SYN-HIU', 'Lotus Child Care Clinic', 'CAREMGT', 'Care Management',
       '["ImmunizationRecord","OPConsultRecord"]'::jsonb,
       NOW() - INTERVAL '90 days', NOW(), NOW() + INTERVAL '30 days', NOW() + INTERVAL '30 days', NOW() + INTERVAL '45 days',
       $2, 'SYN-CR-001', 'GRANTED', 'answered'
     ) ON CONFLICT (consent_request_id) DO NOTHING`,
    [child1.id, crypto.randomUUID()]
  );
  await pool.query(
    `INSERT INTO hiu_consent_requests (
       child_id, patient_abha_address, hiu_id, requester_name, purpose_code, purpose_text,
       hi_types, date_from, date_to, request_expiry, consent_expiry, data_erase_at,
       request_id, consent_request_id, consent_status, tx_status
     ) VALUES (
       $1, 'ananya.syn@sbx', 'SYN-HIU', 'Lotus Child Care Clinic', 'CAREMGT', 'Care Management',
       '["WellnessRecord"]'::jsonb,
       NOW() - INTERVAL '30 days', NOW(), NOW() + INTERVAL '14 days', NOW() + INTERVAL '14 days', NOW() + INTERVAL '21 days',
       $2, 'SYN-CR-002', 'REQUESTED', 'accepted_waiting'
     ) ON CONFLICT (consent_request_id) DO NOTHING`,
    [child2.id, crypto.randomUUID()]
  );

  await pool.query(
    `INSERT INTO hiu_consent_artefacts (
       artefact_id, consent_request_id, child_id, patient_abha_address, hiu_id, purpose_code,
       status, hi_types, care_contexts, date_from, date_to, data_erase_at
     ) VALUES (
       'SYN-ART-001', 'SYN-CR-001', $1, 'aarav.syn@sbx', 'SYN-HIU', 'CAREMGT',
       'GRANTED', '["ImmunizationRecord","OPConsultRecord"]'::jsonb, '[]'::jsonb,
       NOW() - INTERVAL '90 days', NOW(), NOW() + INTERVAL '45 days'
     ) ON CONFLICT (artefact_id) DO NOTHING`,
    [child1.id]
  );

  const dataReqRes = await pool.query(
    `INSERT INTO hiu_data_requests (
       artefact_id, child_id, request_id, transaction_id, data_push_url, date_from, date_to,
       ephemeral_public_key, ephemeral_private_key_pem, hiu_nonce, tx_status, notify_status
     ) VALUES (
       'SYN-ART-001', $1, $2, 'SYN-TXN-001', 'http://localhost:4000/api/m3/data-push',
       NOW() - INTERVAL '90 days', NOW(), 'SYN-PUB-KEY', '[ERASED]', 'SYN-NONCE', 'notified', 'sent'
     ) ON CONFLICT (transaction_id) DO UPDATE SET tx_status = 'notified'
     RETURNING id`,
    [child1.id, crypto.randomUUID()]
  );

  const extBundle = buildFhirDocumentBundle({
    hiType: 'OPConsultRecord',
    child: child1,
    record: {
      title: 'External Specialist Paediatric Consultation',
      practitionerName: 'Dr. Meenakshi Rao',
      organizationName: 'City Children Hospital',
      clinicalData: {
        chiefComplaint: 'Seasonal respiratory check-up',
        medications: ['Saline Nasal Drops', 'Paracetamol 120mg/5ml SOS']
      }
    },
    facility: { hipId: 'SYN-EXT-HIP', hipName: 'City Children Hospital' }
  });
  const extVal = validateFhirDocumentBundle(extBundle, 'OPConsultRecord');
  const extHash = crypto.createHash('sha256').update(JSON.stringify(extBundle)).digest('hex');

  await pool.query(
    `INSERT INTO hiu_received_records (
       hiu_data_request_id, transaction_id, artefact_id, child_id,
       care_context_reference, hi_type, supported_hi_type, fhir_bundle,
       fhir_valid, validation_summary, bundle_sha256, checksum_verified
     ) VALUES (
       $1, 'SYN-TXN-001', 'SYN-ART-001', $2, 'SYN-EXT-CC-001', 'OPConsultRecord', true,
       $3::jsonb, $4, $5::jsonb, $6, true
     ) ON CONFLICT (transaction_id, care_context_reference, bundle_sha256) DO NOTHING`,
    [dataReqRes.rows[0].id, child1.id, JSON.stringify(extBundle), extVal.valid, JSON.stringify(extVal), extHash]
  );

  // 5. Synthetic Healthcare Professionals, Facilities & Local Clinic Roster Assignments
  await pool.query(
    `INSERT INTO hpr_professionals (hpr_id_number, hpr_id, full_name, category_code, system_of_medicine, council_code, registration_status)
     VALUES
       ('99000000000001', 'syn.kavita@hpr.abdm', 'Dr. Kavita Iyer', '1', 'Modern Medicine', 'National Medical Commission', 'submitted'),
       ('99000000000002', 'syn.arjun@hpr.abdm', 'Dr. Arjun Menon', '1', 'Modern Medicine', 'Karnataka Medical Council', 'verified'),
       ('99000000000003', 'syn.priya@hpr.abdm', 'Priya Nair', '3', 'Nursing', 'Indian Nursing Council', 'submitted')
     ON CONFLICT (hpr_id_number) DO NOTHING`
  );

  await pool.query(
    `INSERT INTO hfr_facilities (tracking_id, facility_id, facility_name, ownership_code, address_line1, pincode, status)
     VALUES
       ('SYN-TRK-001', 'IN0000000001', 'Lotus Child Care Clinic', 'P', '14 MG Road', '560001', 'submitted'),
       ('SYN-TRK-002', NULL, 'Sunrise Paediatric Centre', 'P', '22 Indiranagar', '560038', 'draft')
     ON CONFLICT (tracking_id) DO NOTHING`
  );

  await pool.query(
    `INSERT INTO professional_facility_links (hpr_id_number, facility_id, role_at_facility, status)
     VALUES
       ('99000000000001', 'IN0000000001', 'Paediatrician', 'active'),
       ('99000000000003', 'IN0000000001', 'Paediatric Nurse', 'active')
     ON CONFLICT (hpr_id_number, facility_id) DO NOTHING`
  );

  return {
    status: 'seeded',
    children: 3,
    healthRecords: 3,
    consentRequests: 2,
    receivedRecords: 1,
    professionals: 3,
    facilities: 2,
    localRosterLinks: 2
  };
}

async function main() {
  loadRootEnv();
  const config = buildConfig();
  if (!config.databaseConfigured) {
    console.error('Database is not configured. Check DATABASE_URL in .env.');
    process.exitCode = 1;
    return;
  }
  const pool = createDbPool(config);
  try {
    const result = await seedSyntheticDemoData(pool);
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
