import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { buildConfig, loadRootEnv } from '../src/config/env.js';
import { createDbPool } from '../src/db/pool.js';
import {
  ABHA_ENROLMENT_CONSENT_CODE,
  ABHA_ENROLMENT_CONSENT_VERSION,
  ABHA_TERMS_AND_CONDITIONS_V1_4,
  getEnrolmentConsentConfig
} from '../src/config/consentTemplates.js';
import { createAbdmFoundation } from '../src/services/abdm/index.js';
import { createGuardianRepository, parseDobToIsoDate } from '../src/services/m1/guardianRepository.js';
import { createEnrolmentSessionStore } from '../src/services/m1/enrolmentSessionStore.js';
import {
  createM1EnrolmentService,
  validateAndNormalizeAbhaAddress
} from '../src/services/m1/enrolmentService.js';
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
  return { bareDerBase64, privateKey };
}

function decryptOaepSha1(privateKey, cipherBase64) {
  return crypto
    .privateDecrypt(
      { key: privateKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha1' },
      Buffer.from(cipherBase64, 'base64')
    )
    .toString('utf8');
}

async function withServer(app, fn) {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('consentTemplates keeps unconfirmed unfinalised and adjusts private vs government wording', () => {
  const unconfirmed = getEnrolmentConsentConfig('unconfirmed');
  assert.equal(unconfirmed.consentCode, ABHA_ENROLMENT_CONSENT_CODE);
  assert.equal(unconfirmed.consentVersion, ABHA_ENROLMENT_CONSENT_VERSION);
  assert.equal(unconfirmed.facilityConsentFinalized, false);
  assert.equal(unconfirmed.facilityDeclarations.length, 0);
  assert.equal(unconfirmed.termsAndConditions, ABHA_TERMS_AND_CONDITIONS_V1_4);

  const priv = getEnrolmentConsentConfig('private');
  assert.equal(priv.facilityConsentFinalized, true);
  assert.equal(priv.facilityDeclarations.length, 5);
  assert.equal(priv.facilityDeclarations[2].text.includes('government health records'), false);
  assert.equal(priv.facilityDeclarations[4].text.includes('government health records'), false);

  const govt = getEnrolmentConsentConfig('government');
  assert.equal(govt.facilityConsentFinalized, true);
  assert.equal(govt.facilityDeclarations[2].text.includes('government health records'), true);
  assert.equal(govt.facilityDeclarations[4].text.includes('government health records'), true);
});

test('validateAndNormalizeAbhaAddress enforces ABDM length and punctuation rules', () => {
  const valid = validateAndNormalizeAbhaAddress('Chip.User_1@sbx', 'sandbox');
  assert.deepEqual(valid, { localPart: 'chip.user_1', fullAddress: 'chip.user_1@sbx' });

  assert.throws(() => validateAndNormalizeAbhaAddress('abc@sbx'), /between 8 and 18/);
  assert.throws(() => validateAndNormalizeAbhaAddress('a.b.c123@sbx'), /at most one dot/);
  assert.throws(() => validateAndNormalizeAbhaAddress('.chip1234@sbx'), /neither at the start or end/);
  assert.throws(() => validateAndNormalizeAbhaAddress('chip1234@other'), /suffix must be @sbx or @abdm/);
});

test('parseDobToIsoDate converts DD-MM-YYYY and YYYY-MM-DD cleanly', () => {
  assert.equal(parseDobToIsoDate('17-02-1990'), '1990-02-17');
  assert.equal(parseDobToIsoDate('1990-02-17'), '1990-02-17');
  assert.equal(parseDobToIsoDate('1990'), null);
});

test('enrolment routes enforce consent-before-Aadhaar and valid 12-digit Aadhaar with zero ABDM calls', async () => {
  let abdmCalls = 0;
  const config = buildConfig({
    NODE_ENV: 'test',
    ABDM_CLIENT_ID: 'SBX_TEST',
    ABDM_CLIENT_SECRET: 'test-secret'
  });

  const app = createApp({
    config,
    dbPool: null,
    fetchImpl: async () => {
      abdmCalls += 1;
      return new Response('{}', { status: 200 });
    }
  });

  await withServer(app, async (baseUrl) => {
    const consentRes = await fetch(`${baseUrl}/api/m1/enrol/consent`);
    assert.equal(consentRes.status, 200);
    const consentBody = await consentRes.json();
    assert.equal(consentBody.facilityConsentFinalized, false);

    const noConsentRes = await fetch(`${baseUrl}/api/m1/enrol/aadhaar/otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ aadhaarNumber: '999999990019', consentAccepted: false })
    });
    assert.equal(noConsentRes.status, 400);
    assert.equal((await noConsentRes.json()).abdmCode, 'CHIP-CONSENT-REQUIRED');

    const badAadhaarRes = await fetch(`${baseUrl}/api/m1/enrol/aadhaar/otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ aadhaarNumber: '12345abc', consentAccepted: true })
    });
    assert.equal(badAadhaarRes.status, 400);
    assert.equal((await badAadhaarRes.json()).error, 'Aadhaar Number is not valid');

    const childRes = await fetch(`${baseUrl}/api/m1/enrol/child`, { method: 'POST' });
    assert.equal(childRes.status, 403);
    assert.equal((await childRes.json()).abdmCode, 'CHIP-CHILD-ABHA-DISABLED');
  });

  assert.equal(abdmCalls, 0);
});

test('full Aadhaar OTP enrolment, wrong-OTP retry, isNew=false, mobile verify, and ABHA address flow', async () => {
  const { bareDerBase64, privateKey } = createSampleRsaPair();
  const abdmLog = [];
  let failNextVerifyOtp = true;

  const config = buildConfig({
    NODE_ENV: 'test',
    ABDM_CLIENT_ID: 'SBX_TEST',
    ABDM_CLIENT_SECRET: 'test-secret',
    ABDM_INTEGRATOR_TYPE: 'unconfirmed'
  });

  const mockFetch = async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : null;
    abdmLog.push({ url, method: init.method, headers: init.headers, body });

    if (url.endsWith('/api/hiecm/gateway/v3/sessions')) {
      return new Response(
        JSON.stringify({ accessToken: 'gw-tok', expiresIn: 1200, tokenType: 'bearer' }),
        { status: 202 }
      );
    }

    if (url.endsWith('/abha/api/v3/profile/public/certificate')) {
      return new Response(
        JSON.stringify({
          publicKey: bareDerBase64,
          encryptionAlgorithm: 'RSA/ECB/OAEPWithSHA-1AndMGF1Padding'
        }),
        { status: 200 }
      );
    }

    if (url.endsWith('/abha/api/v3/enrollment/request/otp')) {
      if (body.loginHint === 'aadhaar') {
        assert.equal(decryptOaepSha1(privateKey, body.loginId), '999999990019');
        return new Response(
          JSON.stringify({
            txnId: 'abdm-txn-enrol-1',
            message: 'OTP sent to Aadhaar registered mobile number ending with ******0903'
          }),
          { status: 200 }
        );
      }
      if (body.loginHint === 'mobile') {
        assert.equal(decryptOaepSha1(privateKey, body.loginId), '9876543210');
        return new Response(
          JSON.stringify({
            txnId: 'abdm-txn-mobile-1',
            message: 'OTP sent to mobile ******3210'
          }),
          { status: 200 }
        );
      }
    }

    if (url.endsWith('/abha/api/v3/enrollment/enrol/byAadhaar')) {
      assert.equal(body.consent.code, 'abha-enrollment');
      assert.equal(body.consent.version, '1.4');
      assert.equal(body.authData.otp.txnId, 'abdm-txn-enrol-1');
      if (failNextVerifyOtp) {
        failNextVerifyOtp = false;
        return new Response(
          JSON.stringify({
            error: {
              code: 'ABDM-1204',
              message: 'UIDAI Error code : 400 : Invalid Aadhaar OTP value.'
            }
          }),
          { status: 422 }
        );
      }
      assert.equal(decryptOaepSha1(privateKey, body.authData.otp.otpValue), '654321');
      return new Response(
        JSON.stringify({
          message: 'This account already exist',
          txnId: 'abdm-txn-enrol-1',
          isNew: false,
          tokens: {
            token: 'secret-user-x-token',
            expiresIn: 1800,
            refreshToken: 'secret-refresh-token',
            refreshExpiresIn: 1296000
          },
          ABHAProfile: {
            firstName: 'Asha',
            lastName: 'Devi',
            dob: '15-08-1992',
            gender: 'F',
            mobile: '******0903',
            phrAddress: ['asha1992@sbx'],
            ABHANumber: '91-1234-5678-9015',
            abhaStatus: 'ACTIVE'
          }
        }),
        { status: 200 }
      );
    }

    if (url.endsWith('/abha/api/v3/enrollment/auth/byAbdm')) {
      assert.equal(decryptOaepSha1(privateKey, body.authData.otp.otpValue), '112233');
      return new Response(
        JSON.stringify({ txnId: 'abdm-txn-mobile-1', authResult: 'success', message: 'Verified' }),
        { status: 200 }
      );
    }

    if (url.endsWith('/abha/api/v3/enrollment/enrol/suggestion')) {
      assert.equal(init.headers.TRANSACTION_ID, 'abdm-txn-enrol-1');
      return new Response(
        JSON.stringify({
          txnId: 'abdm-txn-enrol-1',
          abhaAddressList: ['asha_devi92@sbx', 'asha.1992@sbx', 'ashad1992@sbx']
        }),
        { status: 200 }
      );
    }

    if (url.endsWith('/abha/api/v3/enrollment/enrol/abha-address')) {
      assert.equal(body.txnId, 'abdm-txn-enrol-1');
      assert.equal(body.abhaAddress, 'asha_devi92');
      assert.equal(body.preferred, 1);
      return new Response(
        JSON.stringify({
          txnId: 'abdm-txn-enrol-1',
          healthIdNumber: '91-1234-5678-9015',
          preferredAbhaAddress: 'asha_devi92@sbx'
        }),
        { status: 200 }
      );
    }

    return new Response('', { status: 404 });
  };

  const app = createApp({ config, dbPool: null, fetchImpl: mockFetch });

  await withServer(app, async (baseUrl) => {
    const reqOtpRes = await fetch(`${baseUrl}/api/m1/enrol/aadhaar/otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        aadhaarNumber: '999999990019',
        consentAccepted: true,
        operatorName: 'Nurse Meera',
        beneficiaryName: 'Asha Devi'
      })
    });
    assert.equal(reqOtpRes.status, 200);
    const reqOtpBody = await reqOtpRes.json();
    assert.ok(reqOtpBody.enrolmentId);
    assert.equal(reqOtpBody.abdmTxnId, 'abdm-txn-enrol-1');
    assert.equal(reqOtpBody.facilityConsentFinalized, false);

    // Wrong OTP keeps same enrolmentId & abdmTxnId so retry succeeds
    const wrongOtpRes = await fetch(`${baseUrl}/api/m1/enrol/aadhaar/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enrolmentId: reqOtpBody.enrolmentId, otp: '000000' })
    });
    assert.equal(wrongOtpRes.status, 422);
    const wrongOtpBody = await wrongOtpRes.json();
    assert.equal(wrongOtpBody.abdmCode, 'ABDM-1204');

    // Retry right OTP with same enrolmentId -> succeeds with isNew=false
    const verifyRes = await fetch(`${baseUrl}/api/m1/enrol/aadhaar/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        enrolmentId: reqOtpBody.enrolmentId,
        otp: '654321',
        mobile: '9876543210'
      })
    });
    assert.equal(verifyRes.status, 200);
    const verifyBody = await verifyRes.json();
    assert.equal(verifyBody.isNew, false);
    assert.equal(verifyBody.guardian.abhaNumber, '91-1234-5678-9015');
    assert.equal(verifyBody.hasActiveUserToken, true);
    assert.equal(JSON.stringify(verifyBody).includes('secret-user-x-token'), false);
    assert.equal(JSON.stringify(verifyBody).includes('secret-refresh-token'), false);

    // Optional communication mobile verify
    const mobReqRes = await fetch(`${baseUrl}/api/m1/enrol/mobile/request-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enrolmentId: reqOtpBody.enrolmentId, mobile: '9876543210' })
    });
    assert.equal(mobReqRes.status, 200);

    const mobVerifyRes = await fetch(`${baseUrl}/api/m1/enrol/mobile/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enrolmentId: reqOtpBody.enrolmentId, otp: '112233' })
    });
    assert.equal(mobVerifyRes.status, 200);

    // Suggestions + assign preferred ABHA address
    const sugRes = await fetch(
      `${baseUrl}/api/m1/enrol/abha-address/suggestions?enrolmentId=${reqOtpBody.enrolmentId}`
    );
    assert.equal(sugRes.status, 200);
    const sugBody = await sugRes.json();
    assert.equal(sugBody.abhaAddressList.length, 3);

    const claimRes = await fetch(`${baseUrl}/api/m1/enrol/abha-address`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        enrolmentId: reqOtpBody.enrolmentId,
        abhaAddress: 'asha_devi92@sbx'
      })
    });
    assert.equal(claimRes.status, 200);
    const claimBody = await claimRes.json();
    assert.equal(claimBody.preferredAbhaAddress, 'asha_devi92@sbx');
  });
});

test('resendAadhaarOtp enforces 60s cooldown and maximum 2 resend attempts reusing txnId', async () => {
  const { bareDerBase64 } = createSampleRsaPair();
  let nowMs = 1_700_000_000_000;
  let otpRequestCalls = 0;

  const config = buildConfig({
    NODE_ENV: 'test',
    ABDM_CLIENT_ID: 'SBX_TEST',
    ABDM_CLIENT_SECRET: 'test-secret'
  });

  const foundation = createAbdmFoundation({
    config,
    fetchImpl: async (url) => {
      if (url.endsWith('/sessions')) {
        return new Response(JSON.stringify({ accessToken: 'gw-1', expiresIn: 1200 }), { status: 202 });
      }
      if (url.endsWith('/certificate')) {
        return new Response(
          JSON.stringify({
            publicKey: bareDerBase64,
            encryptionAlgorithm: 'RSA/ECB/OAEPWithSHA-1AndMGF1Padding'
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/enrollment/request/otp')) {
        otpRequestCalls += 1;
        return new Response(JSON.stringify({ txnId: 'abdm-txn-fixed', message: 'OTP sent' }), {
          status: 200
        });
      }
      return new Response('', { status: 404 });
    }
  });

  const sessionStore = createEnrolmentSessionStore({ nowFn: () => nowMs });
  const service = createM1EnrolmentService({
    config,
    abdmFoundation: foundation,
    nowFn: () => nowMs,
    sessionStore
  });

  const started = await service.requestAadhaarOtp({
    aadhaarNumber: '999999990019',
    consentAccepted: true
  });
  assert.equal(otpRequestCalls, 1);

  // Immediately within 60s -> blocked
  await assert.rejects(
    () => service.resendAadhaarOtp({ enrolmentId: started.enrolmentId }),
    (err) => err.httpStatus === 429 && err.abdmCode === 'CHIP-OTP-RESEND-COOLDOWN'
  );

  // After 61s -> resend #1 succeeds
  nowMs += 61_000;
  const r1 = await service.resendAadhaarOtp({ enrolmentId: started.enrolmentId });
  assert.equal(r1.abdmTxnId, 'abdm-txn-fixed');
  assert.equal(r1.aadhaarResendsRemaining, 1);

  // After another 61s -> resend #2 succeeds
  nowMs += 61_000;
  const r2 = await service.resendAadhaarOtp({ enrolmentId: started.enrolmentId });
  assert.equal(r2.aadhaarResendsRemaining, 0);

  // After another 61s -> resend #3 blocked by max 2 limit
  nowMs += 61_000;
  await assert.rejects(
    () => service.resendAadhaarOtp({ enrolmentId: started.enrolmentId }),
    (err) =>
      err.httpStatus === 429 &&
      err.message === 'Maximum OTP resend attempts reached. Please try again after 30 mins'
  );
  assert.equal(otpRequestCalls, 3);
});

test('PostgreSQL integration: guardianRepository persists consent and upserts unique ABHANumber', async (t) => {
  loadRootEnv();
  const config = buildConfig();
  if (!config.databaseConfigured) {
    t.skip('Live PostgreSQL DATABASE_URL is not configured.');
    return;
  }

  const dbPool = createDbPool(config);
  const repo = createGuardianRepository({ dbPool });
  const syntheticAbha = '91-9999-0001-0001';
  let guardianId = null;
  let consentId = null;

  try {
    const consent = await repo.insertConsentRecord({
      abdmTxnId: 'test-live-db-txn-1',
      consentCode: 'abha-enrollment',
      consentVersion: '1.4',
      integratorClassification: 'unconfirmed',
      operatorName: 'Test Operator',
      beneficiaryName: 'Synthetic Guardian',
      declarationsAccepted: { terms: true }
    });
    consentId = consent.id;
    assert.equal(consent.persisted, true);

    const first = await repo.upsertGuardianFromAbhaProfile({
      profile: {
        ABHANumber: syntheticAbha,
        firstName: 'Synthetic',
        lastName: 'Guardian',
        dob: '01-01-1990',
        gender: 'F',
        mobile: '******0001',
        phrAddress: ['synthetic1@sbx'],
        abhaStatus: 'ACTIVE'
      },
      consentRecordId: consentId
    });
    guardianId = first.id;
    assert.equal(first.persisted, true);

    // Second upsert for same ABHANumber must reuse the same guardian row (no duplicate!)
    const second = await repo.upsertGuardianFromAbhaProfile({
      profile: {
        ABHANumber: syntheticAbha,
        firstName: 'Synthetic',
        lastName: 'Guardian',
        dob: '01-01-1990',
        gender: 'F',
        mobile: '******0001',
        phrAddress: ['synthetic1@sbx'],
        abhaStatus: 'ACTIVE'
      }
    });
    assert.equal(second.id, guardianId);

    await repo.updateGuardianPreferredAddress({
      guardianId,
      preferredAbhaAddress: 'synthetic_pref@sbx'
    });

    const rowRes = await dbPool.query(
      'SELECT abha_number, preferred_abha_address FROM guardians WHERE id = $1',
      [guardianId]
    );
    assert.equal(rowRes.rows.length, 1);
    assert.equal(rowRes.rows[0].preferred_abha_address, 'synthetic_pref@sbx');
  } finally {
    if (consentId) {
      await dbPool.query('DELETE FROM consent_records WHERE id = $1', [consentId]);
    }
    if (guardianId) {
      await dbPool.query('DELETE FROM guardians WHERE id = $1', [guardianId]);
    }
    await dbPool.end();
  }
});
