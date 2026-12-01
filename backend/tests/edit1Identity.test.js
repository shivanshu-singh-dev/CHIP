import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { buildConfig, loadRootEnv } from '../src/config/env.js';
import { createParentAccountService } from '../src/services/m1/parentAccountService.js';
import { createM1ProfileService } from '../src/services/m1/profileService.js';
import { createM1EnrolmentService } from '../src/services/m1/enrolmentService.js';
import { createM1AuthService } from '../src/services/m1/authService.js';
import { createGuardianRepository } from '../src/services/m1/guardianRepository.js';
import { createAbdmFoundation } from '../src/services/abdm/index.js';
import { buildFhirDocumentBundle } from '../src/services/fhir/bundleBuilders.js';
import { validateFhirDocumentBundle } from '../src/services/fhir/bundleValidator.js';
import { createHipService } from '../src/services/m2/hipService.js';
import { createHiuService } from '../src/services/m3/hiuService.js';
import { createDbPool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';

function createTestConfig(overrides = {}) {
  return buildConfig({
    NODE_ENV: 'test',
    ABDM_INTEGRATOR_TYPE: overrides.integratorType || 'private',
    ABDM_BENEFIT_NAME: overrides.benefitName || '',
    ABDM_CLIENT_ID: 'synthetic-client-id',
    ABDM_CLIENT_SECRET: 'synthetic-client-secret',
    ABDM_HIP_ID: 'SYN-HIP-001',
    ABDM_HIU_ID: 'SYN-HIU-001',
    CHIP_OPERATOR_AUTH_ENABLED: 'false'
  });
}

function createMockAbdmFoundation(config, { fetchHandler } = {}) {
  const { publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const b64Der = pem
    .replace('-----BEGIN PUBLIC KEY-----', '')
    .replace('-----END PUBLIC KEY-----', '')
    .replace(/\s+/g, '');

  const fetchImpl = async (url, init = {}) => {
    const parsedUrl = String(url);
    if (parsedUrl.includes('/gateway/v3/sessions')) {
      return new Response(JSON.stringify({ accessToken: 'gw-tok', expiresIn: 1200 }), {
        status: 202,
        headers: { 'content-type': 'application/json' }
      });
    }
    if (parsedUrl.includes('/profile/public/certificate')) {
      return new Response(
        JSON.stringify({
          publicKey: b64Der,
          encryptionAlgorithm: 'RSA/ECB/OAEPWithSHA-1AndMGF1Padding'
        }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' }
        }
      );
    }
    if (fetchHandler) {
      return fetchHandler(parsedUrl, init);
    }
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  };

  return createAbdmFoundation({ config, fetchImpl });
}

test('Edit 1: Parent CHIP registration, mobile OTP login, recovery, and missing mobile rejection (no Aadhaar)', async () => {
  const deliveredOtps = [];
  const guardiansByMobile = new Map();
  const guardiansById = new Map();

  const mockRepo = {
    async upsertGuardianChipAccount({ fullName, mobileNumber, mobileMasked }) {
      const existing = guardiansByMobile.get(mobileNumber);
      const g = existing || {
        id: crypto.randomUUID(),
        fullName,
        mobileNumber,
        mobileMasked,
        mobileVerified: true,
        abhaLinked: false,
        abhaNumber: null,
        preferredAbhaAddress: null
      };
      guardiansByMobile.set(mobileNumber, g);
      guardiansById.set(g.id, g);
      return g;
    },
    async findGuardianByMobile(mobileNumber) {
      return guardiansByMobile.get(mobileNumber) || null;
    },
    async markGuardianRecoveryVerified() {},
    async getGuardianWithChildren(id) {
      const g = guardiansById.get(id);
      return g ? { guardian: g, children: [] } : null;
    }
  };

  const svc = createParentAccountService({
    guardianRepo: mockRepo,
    otpGeneratorFn: () => '482910',
    otpDeliveryFn: async (entry) => deliveredOtps.push(entry)
  });

  // 1 & 2. Missing mobile is rejected
  await assert.rejects(
    () => svc.requestRegistrationOtp({ fullName: 'Meera Rao', mobile: '' }),
    (err) => err.abdmCode === 'CHIP-MOBILE-REQUIRED' && err.httpStatus === 400
  );

  // 3. Registration with mandatory mobile + OTP verification (no Aadhaar)
  const regReq = await svc.requestRegistrationOtp({ fullName: 'Meera Rao', mobile: '9876543210' });
  assert.equal(regReq.mobileMasked, '******3210');
  assert.equal('otp' in regReq, false);
  assert.equal(deliveredOtps[0].otp, '482910');

  const regVer = await svc.verifyRegistrationOtp({ challengeId: regReq.challengeId, otp: '482910' });
  assert.ok(regVer.accountSessionId);
  assert.equal(regVer.guardian.mobileVerified, true);
  assert.equal(regVer.guardian.abhaLinked, false);

  // 4. Mobile OTP login (no Aadhaar required)
  const loginReq = await svc.requestLoginOtp({ mobile: '9876543210' });
  const loginVer = await svc.verifyLoginOtp({ challengeId: loginReq.challengeId, otp: '482910' });
  assert.ok(loginVer.accountSessionId);
  assert.equal(loginVer.guardian.id, regVer.guardian.id);

  // Account recovery
  const recReq = await svc.requestRecoveryOtp({ mobile: '9876543210' });
  const recVer = await svc.verifyRecoveryOtp({ challengeId: recReq.challengeId, otp: '482910' });
  assert.ok(recVer.accountSessionId);

  // Without an SMS provider (otpDeliveryFn omitted), OTP requests must return 503 unavailable instead of false sent state
  const unconfiguredSvc = createParentAccountService({ guardianRepo: mockRepo });
  await assert.rejects(
    () => unconfiguredSvc.requestRegistrationOtp({ fullName: 'Meera Rao', mobile: '9876543210' }),
    (err) => err.abdmCode === 'CHIP-SMS-DELIVERY-NOT-CONFIGURED' && err.httpStatus === 503
  );
  await assert.rejects(
    () => unconfiguredSvc.requestLoginOtp({ mobile: '9876543210' }),
    (err) => err.abdmCode === 'CHIP-SMS-DELIVERY-NOT-CONFIGURED' && err.httpStatus === 503
  );
  await assert.rejects(
    () => unconfiguredSvc.requestRecoveryOtp({ mobile: '9876543210' }),
    (err) => err.abdmCode === 'CHIP-SMS-DELIVERY-NOT-CONFIGURED' && err.httpStatus === 503
  );
});

test('Edit 1: Aadhaar privacy — transient only, cleared from memory, never in DB, logs, or responses', async () => {
  const config = createTestConfig({ integratorType: 'private' });
  const loggedPayloads = [];
  const mockLogger = {
    info(msg, meta) {
      loggedPayloads.push(JSON.stringify({ msg, meta }));
    },
    warn(msg, meta) {
      loggedPayloads.push(JSON.stringify({ msg, meta }));
    },
    error(msg, meta) {
      loggedPayloads.push(JSON.stringify({ msg, meta }));
    }
  };

  const syntheticAadhaar = '999900001111';
  const syntheticOtp = '654321';
  const abdmCalls = [];

  const foundation = createMockAbdmFoundation(config, {
    fetchHandler: async (url, init) => {
      const body = init.body ? JSON.parse(init.body) : null;
      abdmCalls.push({ url, body });
      if (url.includes('/enrollment/request/otp')) {
        return new Response(JSON.stringify({ txnId: 'txn-enrol-1', message: 'OTP sent to ******3210' }), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        });
      }
      if (url.includes('/enrollment/enrol/byAadhaar')) {
        return new Response(
          JSON.stringify({
            isNew: true,
            ABHAProfile: {
              ABHANumber: '91-1111-2222-3333',
              name: 'Meera Rao',
              dob: '15-08-1992',
              gender: 'F',
              mobile: '******3210',
              phrAddress: ['meera.parent@sbx'],
              abhaStatus: 'ACTIVE'
            },
            tokens: { token: 'x-tok-parent', expiresIn: 1800 }
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }
  });

  const enrolSvc = createM1EnrolmentService({ config, abdmFoundation: foundation, logger: mockLogger });
  const reqRes = await enrolSvc.requestAadhaarOtp({
    aadhaarNumber: syntheticAadhaar,
    consentAccepted: true
  });
  assert.equal(JSON.stringify(reqRes).includes(syntheticAadhaar), false);

  const verRes = await enrolSvc.verifyAadhaarOtpAndEnrol({
    enrolmentId: reqRes.enrolmentId,
    otp: syntheticOtp
  });
  assert.equal(JSON.stringify(verRes).includes(syntheticAadhaar), false);
  assert.equal(JSON.stringify(verRes).includes(syntheticOtp), false);

  // Encrypted Aadhaar cleared from session after completion
  const session = enrolSvc.sessionStore.getSession(reqRes.enrolmentId);
  assert.equal(session.encryptedAadhaar, null);

  // Neither Aadhaar nor OTP appears anywhere in logs
  const allLogs = loggedPayloads.join('\n');
  assert.equal(allLogs.includes(syntheticAadhaar), false);
  assert.equal(allLogs.includes(syntheticOtp), false);
});

test('Edit 1: Child ABHA eligibility enforcement, no guardian substitution, and verified existing-child requirement', async () => {
  const privateConfig = createTestConfig({ integratorType: 'private', benefitName: '' });
  let childEnrolEndpointCalled = false;
  const privateFoundation = createMockAbdmFoundation(privateConfig, {
    fetchHandler: async (url) => {
      if (url.includes('/enrollment/enrol/byAadhaar') || url.includes('/enrollment/profile/children')) {
        childEnrolEndpointCalled = true;
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }
  });

  const authSvc = createM1AuthService({ config: privateConfig, abdmFoundation: privateFoundation });
  const enrolSvc = createM1EnrolmentService({ config: privateConfig, abdmFoundation: privateFoundation });
  const profileSvc = createM1ProfileService({
    config: privateConfig,
    abdmFoundation: privateFoundation,
    authService: authSvc,
    enrolmentService: enrolSvc
  });

  // Registering a child without a parent/guardian must be rejected
  await assert.rejects(
    () =>
      profileSvc.registerChild({
        guardianId: null,
        fullName: 'Unlinked Child',
        dateOfBirth: '2023-01-01',
        gender: 'M'
      }),
    (err) => err.abdmCode === 'CHIP-GUARDIAN-REQUIRED' && err.httpStatus === 400
  );

  // Private integrator cannot call child ABHA creation
  await assert.rejects(
    () => profileSvc.enrolChildAbha({ childId: crypto.randomUUID(), parentConsent: true }),
    (err) => err.abdmCode === 'CHIP-CHILD-ABHA-UNAVAILABLE' && err.httpStatus === 403
  );
  assert.equal(childEnrolEndpointCalled, false);

  // Existing child ABHA cannot be linked without verified ABDM X-token
  await assert.rejects(
    () => profileSvc.linkVerifiedChildAbha({ childId: crypto.randomUUID() }),
    (err) => err.abdmCode === 'CHIP-CHILD-ABHA-VERIFICATION-REQUIRED' && err.httpStatus === 400
  );
});

test('Edit 1: FHIR Patient identifies child, RelatedPerson identifies guardian, and M2/M3 block guardian ABHA substitution', async () => {
  const child = {
    id: crypto.randomUUID(),
    full_name: 'Aarav Rao',
    date_of_birth: '2022-05-14',
    gender: 'M',
    child_abha_number: null,
    child_abha_address: null,
    guardian_name: 'Meera Rao',
    guardian_abha_address: 'meera.syn@sbx',
    relationship: 'mother'
  };
  const facility = { hipId: 'SYN-HIP-001', name: 'Lotus Child Care Clinic' };
  const record = {
    id: crypto.randomUUID(),
    title: 'BCG Childhood Immunisation',
    recorded_at: '2026-04-02T10:00:00Z',
    practitioner_name: 'Dr. Kavita Iyer',
    organization_name: 'Lotus Child Care Clinic',
    clinical_data: { vaccineName: 'BCG Vaccine', vaccineCode: '19', doseNumber: 1 }
  };

  const bundle = buildFhirDocumentBundle({
    hiType: 'ImmunizationRecord',
    child,
    record,
    facility
  });
  const validation = validateFhirDocumentBundle(bundle, 'ImmunizationRecord');
  assert.equal(validation.valid, true, `FHIR errors: ${validation.errors.join('; ')}`);

  const patientEntry = bundle.entry.find((e) => e.resource.resourceType === 'Patient');
  const relatedEntry = bundle.entry.find((e) => e.resource.resourceType === 'RelatedPerson');
  assert.ok(patientEntry);
  assert.ok(relatedEntry);
  assert.equal(patientEntry.resource.name[0].text, 'Aarav Rao');
  assert.equal(
    patientEntry.resource.identifier.some((i) => i.value === 'meera.syn@sbx'),
    false
  );
  assert.equal(relatedEntry.resource.patient.reference, patientEntry.fullUrl);
  assert.equal(relatedEntry.resource.name[0].text, 'Meera Rao');

  // M2 HIP & M3 HIU must reject guardian ABHA Address used for child
  const config = createTestConfig();
  const mockRecordRepo = {
    async getChildById() {
      return child;
    }
  };
  const hipSvc = createHipService({
    config,
    recordRepository: mockRecordRepo,
    hipRepository: {},
    abdmFoundation: createMockAbdmFoundation(config)
  });
  await assert.rejects(
    () =>
      hipSvc.generateLinkToken({
        childId: child.id,
        abhaAddress: 'meera.syn@sbx',
        name: 'Aarav Rao',
        gender: 'M',
        yearOfBirth: 2022
      }),
    (err) => err.code === 'GUARDIAN_CHILD_ABHA_MISMATCH'
  );

  const hiuSvc = createHiuService({
    config,
    recordRepository: mockRecordRepo,
    hiuRepository: {},
    abdmFoundation: createMockAbdmFoundation(config)
  });
  await assert.rejects(
    () =>
      hiuSvc.initiateConsentRequest({
        childId: child.id,
        patientAbhaAddress: 'meera.syn@sbx',
        purposeCode: 'CAREMGT',
        hiTypes: ['ImmunizationRecord'],
        dateFrom: '2025-01-01T00:00:00Z',
        dateTo: '2026-01-01T00:00:00Z',
        requestExpiry: '2026-06-01T00:00:00Z',
        dataEraseAt: '2026-06-01T00:00:00Z'
      }),
    (err) => err.code === 'GUARDIAN_CHILD_ABHA_MISMATCH'
  );
});

test('Edit 1: Live PostgreSQL identity separation — independent child, multiple children/guardians, and guardian ABHA guard', async (t) => {
  loadRootEnv();
  const config = buildConfig();
  if (!config.databaseConfigured) {
    t.skip('PostgreSQL is not configured in this environment.');
    return;
  }

  const pool = createDbPool(config);
  await runMigrations(pool);
  const repo = createGuardianRepository({ dbPool: pool });

  const suffix = crypto.randomUUID().slice(0, 6);
  const g1 = await repo.upsertGuardianChipAccount({
    fullName: `Parent One ${suffix}`,
    mobileNumber: `90000${Math.floor(10000 + Math.random() * 89999)}`,
    mobileMasked: '******9999'
  });
  const g2 = await repo.upsertGuardianChipAccount({
    fullName: `Parent Two ${suffix}`,
    mobileNumber: `91000${Math.floor(10000 + Math.random() * 89999)}`,
    mobileMasked: '******8888'
  });

  // Link ABHA to Parent One only
  await repo.upsertGuardianFromAbhaProfile({
    guardianId: g1.id,
    profile: {
      ABHANumber: `91-${Math.floor(1000 + Math.random() * 8999)}-${Math.floor(1000 + Math.random() * 8999)}-${Math.floor(1000 + Math.random() * 8999)}`,
      preferredAbhaAddress: `parent.${suffix}@sbx`,
      name: `Parent One ${suffix}`,
      gender: 'F',
      dob: '1991-05-10',
      abhaStatus: 'ACTIVE'
    }
  });

  // Multiple children under one parent + independent child without guardian
  const child1Res = await repo.registerChildIndependent({
    guardianId: g1.id,
    fullName: `Child A ${suffix}`,
    dateOfBirth: '2022-01-15',
    gender: 'M',
    relationship: 'mother',
    parentConsent: true
  });
  const child2Res = await repo.registerChildIndependent({
    guardianId: g1.id,
    fullName: `Child B ${suffix}`,
    dateOfBirth: '2024-03-20',
    gender: 'F',
    relationship: 'mother',
    parentConsent: true
  });
  const independentChildRes = await repo.registerChildIndependent({
    guardianId: null,
    fullName: `Child Independent ${suffix}`,
    dateOfBirth: '2021-07-01',
    gender: 'M'
  });

  assert.equal(child1Res.child.childAbhaNumber, null);
  assert.equal(child1Res.child.abhaStatus, 'not_linked');
  assert.equal(independentChildRes.child.abhaStatus, 'not_linked');

  // Multiple authorised guardians per child
  const link2 = await repo.linkGuardianToChild({
    childId: child1Res.child.id,
    guardianId: g2.id,
    relationship: 'father',
    nomineeRole: 'secondary_guardian',
    isPrimary: false,
    parentConsent: true
  });
  assert.equal(link2.persisted, true);

  const childSummary = await repo.getChildWithGuardians(child1Res.child.id);
  assert.equal(childSummary.guardians.length, 2);

  // Attempting to copy guardian ABHA onto child must be rejected
  const g1Summary = await repo.getGuardianWithChildren(g1.id);
  assert.equal(g1Summary.children.length, 2);
  await assert.rejects(
    () =>
      repo.updateChildAbhaLinkage({
        childId: child1Res.child.id,
        childAbhaNumber: g1Summary.guardian.abhaNumber,
        verificationMethod: 'invalid_copy'
      }),
    (err) => err.code === 'GUARDIAN_CHILD_ABHA_MISMATCH'
  );

  // Cleanup test rows
  await pool.query('DELETE FROM guardian_child_links WHERE child_id = ANY($1::uuid[])', [
    [child1Res.child.id, child2Res.child.id, independentChildRes.child.id]
  ]);
  await pool.query('DELETE FROM children WHERE id = ANY($1::uuid[])', [
    [child1Res.child.id, child2Res.child.id, independentChildRes.child.id]
  ]);
  await pool.query('DELETE FROM guardians WHERE id = ANY($1::uuid[])', [[g1.id, g2.id]]);
  await pool.end();
});
