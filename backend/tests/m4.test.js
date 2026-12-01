import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { buildConfig, loadRootEnv } from '../src/config/env.js';
import { createDbPool } from '../src/db/pool.js';
import { createApp } from '../src/app.js';
import {
  encryptNhprPkcs1,
  isValidBridgeHipName,
  isValidFacilityId,
  isValidHpid
} from '../src/services/m4/nhprCrypto.js';
import { createHprService } from '../src/services/m4/hprService.js';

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

test('M4 PKCS1 encryption produces valid RSA ciphertext and identifier validators enforce official formats', () => {
  const { publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pubPem = publicKey.export({ format: 'pem', type: 'spki' });
  const encrypted = encryptNhprPkcs1({ plaintext: '9876543210', publicKeyOrCert: pubPem });
  assert.equal(Buffer.from(encrypted, 'base64').length, 256);
  assert.throws(() => encryptNhprPkcs1({ plaintext: '', publicKeyOrCert: pubPem }));

  assert.equal(isValidHpid('12345678901234'), true);
  assert.equal(isValidHpid('12-3456-7890-1234'), true);
  assert.equal(isValidHpid('12345'), false);

  assert.equal(isValidFacilityId('IN0610090166'), true);
  assert.equal(isValidFacilityId('XX0610090166'), false);

  assert.equal(isValidBridgeHipName('CHIPClinicHIP'), true);
  assert.equal(isValidBridgeHipName('CHIP-Clinic-HIP-TooLong'), false);
  assert.equal(isValidBridgeHipName('CHIP@Clinic'), false);
});

test('M4 routes block missing credentials and enforce HPID/Facility/Bridge validation', async () => {
  const unconfigured = buildConfig({
    NODE_ENV: 'test',
    ABDM_CLIENT_ID: 'YOUR_SANDBOX_CLIENT_ID',
    ABDM_CLIENT_SECRET: 'YOUR_SANDBOX_CLIENT_SECRET'
  });
  const srv1 = await startTestServer(createApp({ config: unconfigured }));
  try {
    const res = await fetch(`${srv1.baseUrl}/api/m4/hpr/aadhaar/link`, { method: 'POST' });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).code, 'ABDM_CREDENTIALS_MISSING');
  } finally {
    await srv1.close();
  }

  const configured = buildConfig({
    NODE_ENV: 'test',
    ABDM_CLIENT_ID: 'test-client',
    ABDM_CLIENT_SECRET: 'test-secret',
    ABDM_BRIDGE_ID: 'SBX_BRIDGE_01'
  });
  const srv2 = await startTestServer(createApp({ config: configured }));
  try {
    const badFac = await fetch(`${srv2.baseUrl}/api/m4/hfr/bridge-links`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        facilityId: 'BAD_ID',
        facilityName: 'Test Clinic',
        services: [{ hipName: 'CHIPHIP', type: 'HIP' }]
      })
    });
    assert.equal(badFac.status, 400);
    assert.equal((await badFac.json()).code, 'INVALID_FACILITY_ID_FORMAT');

    const badHipName = await fetch(`${srv2.baseUrl}/api/m4/hfr/bridge-links`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        facilityId: 'IN0610090166',
        facilityName: 'Test Clinic',
        services: [{ hipName: 'TooLongAnd@Invalid', type: 'HIP' }]
      })
    });
    assert.equal(badHipName.status, 400);
    assert.equal((await badHipName.json()).code, 'INVALID_BRIDGE_HIP_NAME');
  } finally {
    await srv2.close();
  }
});

test('Live PostgreSQL M4 end-to-end HP-ID auth, HPR registration, HFR 4-step onboarding, and Bridge linkage', async (t) => {
  loadRootEnv();
  const baseConfig = buildConfig();
  if (!baseConfig.databaseConfigured) {
    t.skip('DATABASE_URL not configured');
    return;
  }

  const pool = createDbPool(baseConfig);
  const { publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pubPem = publicKey.export({ format: 'pem', type: 'spki' });

  const txnId = crypto.randomUUID();
  const hpid = '91123456789012';
  const trackingId = `TRK-${crypto.randomUUID().slice(0, 8)}`;
  const facilityId = `IN${crypto.randomBytes(5).toString('hex').toUpperCase()}`;

  const config = buildConfig({
    ...process.env,
    NODE_ENV: 'test',
    ABDM_CLIENT_ID: 'test-client',
    ABDM_CLIENT_SECRET: 'test-secret',
    ABDM_BRIDGE_ID: 'SBX_CHIP_BRIDGE'
  });

  const abdmFoundationMock = {
    async callWithGatewayAuth({ path }) {
      if (path === '/aadhaar/generateLink') {
        return { status: 200, data: { txnId, redirectUrl: 'https://nhpr.abdm.gov.in/auth/mock' } };
      }
      if (path === '/aadhaar/isAuthenticated') {
        return { status: 200, data: true };
      }
      if (path === '/v2/registration/aadhaar/verifyOTP') {
        return { status: 200, data: { name: 'Dr. Synthetic Pediatrician', gender: 'F', birthdate: '1990-01-01' } };
      }
      if (path === '/v1/registration/aadhaar/checkHpIdAccountExist') {
        return { status: 200, data: {} };
      }
      if (path === '/api/v1/auth/cert') {
        return { status: 200, data: pubPem };
      }
      if (path === '/v2/registration/aadhaar/demographicAuthViaMobile') {
        return { status: 200, data: { verified: true } };
      }
      if (path === '/v2/registration/aadhaar/createHprIdWithPreVerified') {
        return { status: 200, data: { hprIdNumber: hpid, hprId: 'dr.synth@hpr.abdm', token: 'mock-hpr-jwt' } };
      }
      if (path === '/apis/v1/doctors/register-professional-new') {
        return { status: 200, data: { hprId: hpid, status: 'submitted' } };
      }
      if (path.startsWith('/v1/search/existsByHprId/')) {
        return { status: 200, data: true };
      }
      if (path.startsWith('/v1/search/searchByHprId/')) {
        return { status: 200, data: { hprIdNumber: hpid, name: 'Dr. Synthetic Pediatrician' } };
      }
      if (path === '/v1.5/facility/basic-information') {
        return { status: 200, data: { trackingId, status: 'draft' } };
      }
      if (path === '/v1.5/facility/additional-information' || path === '/v1.5/facility/detailed-information') {
        return { status: 200, data: { trackingId, status: 'updated' } };
      }
      if (path === '/v1.5/facility/submit-facility') {
        return { status: 200, data: { trackingId, facilityId, status: 'submitted' } };
      }
      if (path === '/v1/bridges/MutipleHRPAddUpdateServices') {
        return { status: 200, data: { status: 'SUCCESS' } };
      }
      return { status: 200, data: {} };
    }
  };

  const srv = await startTestServer(createApp({ config, dbPool: pool, abdmFoundation: abdmFoundationMock }));

  try {
    // 1. Aadhaar link + poll + verify + create HP-ID
    const linkRes = await fetch(`${srv.baseUrl}/api/m4/hpr/aadhaar/link`, { method: 'POST' });
    assert.equal(linkRes.status, 200);
    const linkBody = await linkRes.json();
    assert.equal(linkBody.txnId, txnId);

    const pollRes = await fetch(`${srv.baseUrl}/api/m4/hpr/aadhaar/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ txnId })
    });
    assert.equal((await pollRes.json()).authenticated, true);

    const createRes = await fetch(`${srv.baseUrl}/api/m4/hpr/hpid/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        txnId,
        mobileNumber: '9876543210',
        firstName: 'Synthetic',
        lastName: 'Pediatrician',
        email: 'synth@example.org',
        password: 'TestPassword@123',
        hprId: 'dr.synth',
        hpCategoryCode: 1,
        roleSelected: 'BOTH'
      })
    });
    assert.equal(createRes.status, 201);
    const createBody = await createRes.json();
    assert.equal(createBody.hprIdNumber, hpid);
    assert.equal(createBody.hasHprToken, true);
    assert.equal(createBody.hprToken, undefined, 'hprToken must never leak to frontend');

    // 2. Register HPR professional + lookup
    const regProfRes = await fetch(`${srv.baseUrl}/api/m4/hpr/professionals`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        authSessionId: linkBody.authSessionId,
        practitioner: {
          healthProfessionalType: 'Doctor',
          personalInformation: { fullName: 'Dr. Synthetic Pediatrician' },
          registrationAcademic: { systemOfMedicine: 'Modern Medicine', registrationNumber: 'SYNTH-001' }
        }
      })
    });
    assert.equal(regProfRes.status, 201);

    const lookupRes = await fetch(`${srv.baseUrl}/api/m4/hpr/lookup?hprId=${hpid}`);
    assert.equal(lookupRes.status, 200);
    assert.equal((await lookupRes.json()).found, true);

    // 3. 4-step HFR onboarding
    const basicRes = await fetch(`${srv.baseUrl}/api/m4/hfr/facilities/basic`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        authSessionId: linkBody.authSessionId,
        facilityInformation: {
          facilityName: 'CHIP Test Clinic',
          facilityAddressDetails: { stateLGDCode: '27', districtLGDCode: '490', pincode: '411001' }
        }
      })
    });
    assert.equal(basicRes.status, 201);

    const addRes = await fetch(`${srv.baseUrl}/api/m4/hfr/facilities/additional`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trackingId })
    });
    assert.equal(addRes.status, 200);

    const detRes = await fetch(`${srv.baseUrl}/api/m4/hfr/facilities/detailed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trackingId })
    });
    assert.equal(detRes.status, 200);

    const subRes = await fetch(`${srv.baseUrl}/api/m4/hfr/facilities/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ authSessionId: linkBody.authSessionId, trackingId })
    });
    assert.equal(subRes.status, 200);
    assert.equal((await subRes.json()).facilityId, facilityId);

    // 4. Link professional to facility + link facility to HIP & HIU bridges
    const profFacRes = await fetch(`${srv.baseUrl}/api/m4/hfr/professional-links`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hprIdNumber: hpid, facilityId, roleAtFacility: 'Pediatrician' })
    });
    assert.equal(profFacRes.status, 201);

    const bridgeRes = await fetch(`${srv.baseUrl}/api/m4/hfr/bridge-links`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        facilityId,
        facilityName: 'CHIP Test Clinic',
        services: [
          { hipName: 'CHIPClinicHIP', type: 'HIP', active: true },
          { hipName: 'CHIPClinicHIU', type: 'HIU', active: true }
        ]
      })
    });
    assert.equal(bridgeRes.status, 200);
    assert.equal((await bridgeRes.json()).linkedRows.length, 2);
  } finally {
    await srv.close();
    await pool.query(`DELETE FROM facility_bridge_links WHERE facility_id = $1`, [facilityId]);
    await pool.query(`DELETE FROM professional_facility_links WHERE hpr_id_number = $1`, [hpid]);
    await pool.query(`DELETE FROM hfr_facilities WHERE tracking_id = $1 OR facility_id = $2`, [trackingId, facilityId]);
    await pool.query(`DELETE FROM hpr_professionals WHERE hpr_id_number = $1`, [hpid]);
    await pool.query(`DELETE FROM hpr_auth_sessions WHERE txn_id = $1`, [txnId]);
    await pool.end();
  }
});

test('M4 loginWithPassword sends JSON hprId/password per NHPR /v1/auth/authPassword contract and rejects missing fields', async () => {
  const config = buildConfig({
    NODE_ENV: 'test',
    ABDM_CLIENT_ID: 'cid',
    ABDM_CLIENT_SECRET: 'csec'
  });
  let sentCall = null;
  const hprService = createHprService({
    config,
    abdmFoundation: {
      async callWithGatewayAuth(opts) {
        sentCall = opts;
        return { status: 200, data: { txnId: 'tx-pwd', token: 'jwt-1', hprIdNumber: '91123456789012' } };
      }
    },
    registryRepository: {
      async createAuthSession({ txnId }) { return { id: 'sess-1', txn_id: txnId }; },
      async updateAuthSession() { return {}; }
    }
  });

  await assert.rejects(() => hprService.loginWithPassword({ hprId: '', password: '' }), (err) => err.status === 400);

  const res = await hprService.loginWithPassword({ hprId: 'doc@hpr.abdm', password: 'SecretPassword@1' });
  assert.equal(sentCall.path, '/api/v1/auth/authPassword');
  assert.equal(sentCall.body.hprId, 'doc@hpr.abdm');
  assert.equal(sentCall.body.password, 'SecretPassword@1');
  assert.equal(res.hasHprToken, true);
  assert.equal(res.hprToken, undefined);
});
