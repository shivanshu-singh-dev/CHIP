import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { buildConfig, loadRootEnv } from '../src/config/env.js';
import { createDbPool } from '../src/db/pool.js';
import { createAbdmFoundation } from '../src/services/abdm/index.js';
import { createUserSessionStore } from '../src/services/m1/userSessionStore.js';
import { createM1AuthService } from '../src/services/m1/authService.js';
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

test('Aadhaar OTP login handles validation, ABDM-1114 not found, and successful X-token session', async () => {
  const { bareDerBase64, privateKey } = createSampleRsaPair();
  let returnNotFoundOnce = true;

  const config = buildConfig({
    NODE_ENV: 'test',
    ABDM_CLIENT_ID: 'SBX_TEST',
    ABDM_CLIENT_SECRET: 'test-secret'
  });

  const app = createApp({
    config,
    dbPool: null,
    fetchImpl: async (url, init) => {
      const body = init.body ? JSON.parse(init.body) : null;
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
      if (url.endsWith('/profile/login/request/otp')) {
        assert.deepEqual(body.scope, ['abha-login', 'aadhaar-verify']);
        assert.equal(decryptOaepSha1(privateKey, body.loginId), '999999990019');
        return new Response(
          JSON.stringify({ txnId: 'login-aadhaar-txn-1', message: 'OTP sent to ******0903' }),
          { status: 200 }
        );
      }
      if (url.endsWith('/profile/login/verify')) {
        assert.equal(decryptOaepSha1(privateKey, body.authData.otp.otpValue), '123456');
        if (returnNotFoundOnce) {
          returnNotFoundOnce = false;
          return new Response(
            JSON.stringify({
              error: { code: 'ABDM-1114', message: 'No ABHA user registered with this Aadhaar number.' }
            }),
            { status: 404 }
          );
        }
        return new Response(
          JSON.stringify({
            txnId: 'login-aadhaar-txn-1',
            authResult: 'success',
            message: 'OTP verified successfully',
            token: 'secret-x-token-aadhaar',
            expiresIn: 1800,
            refreshToken: 'secret-r-token-aadhaar',
            refreshExpiresIn: 1296000,
            accounts: [
              {
                ABHANumber: '91-1234-5678-9015',
                preferredAbhaAddress: 'asha_devi@sbx',
                name: 'Asha Devi',
                status: 'ACTIVE'
              }
            ]
          }),
          { status: 200 }
        );
      }
      return new Response('', { status: 404 });
    }
  });

  await withServer(app, async (baseUrl) => {
    const badRes = await fetch(`${baseUrl}/api/m1/auth/aadhaar/otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ aadhaarNumber: '123' })
    });
    assert.equal(badRes.status, 400);

    const reqRes = await fetch(`${baseUrl}/api/m1/auth/aadhaar/otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ aadhaarNumber: '999999990019' })
    });
    assert.equal(reqRes.status, 200);
    const reqBody = await reqRes.json();
    assert.equal(reqBody.step, 'otp_sent');

    // ABDM-1114 when no ABHA exists
    const notFoundRes = await fetch(`${baseUrl}/api/m1/auth/aadhaar/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ authSessionId: reqBody.authSessionId, otp: '123456' })
    });
    assert.equal(notFoundRes.status, 404);
    assert.equal((await notFoundRes.json()).abdmCode, 'ABDM-1114');

    // Success path
    const okRes = await fetch(`${baseUrl}/api/m1/auth/aadhaar/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ authSessionId: reqBody.authSessionId, otp: '123456' })
    });
    assert.equal(okRes.status, 200);
    const okBody = await okRes.json();
    assert.equal(okBody.step, 'authenticated');
    assert.equal(okBody.abhaNumber, '91-1234-5678-9015');
    assert.equal(okBody.hasActiveUserToken, true);
    assert.equal(JSON.stringify(okBody).includes('secret-x-token-aadhaar'), false);
    assert.equal(JSON.stringify(okBody).includes('secret-r-token-aadhaar'), false);
  });
});

test('Mobile OTP 3-step login (T-token -> select-user -> X-token), profile auto-refresh, and resend limit', async () => {
  const { bareDerBase64, privateKey } = createSampleRsaPair();
  let nowMs = 1_700_000_000_000;
  let profileCalls = 0;

  const config = buildConfig({
    NODE_ENV: 'test',
    ABDM_CLIENT_ID: 'SBX_TEST',
    ABDM_CLIENT_SECRET: 'test-secret'
  });

  const foundation = createAbdmFoundation({
    config,
    fetchImpl: async (url, init) => {
      const body = init.body ? JSON.parse(init.body) : null;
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
      if (url.endsWith('/profile/login/request/otp')) {
        assert.equal(decryptOaepSha1(privateKey, body.loginId), '9876543210');
        return new Response(
          JSON.stringify({ txnId: 'mob-login-txn-1', message: 'OTP sent to ******3210' }),
          { status: 200 }
        );
      }
      if (url.endsWith('/profile/login/verify')) {
        assert.equal(decryptOaepSha1(privateKey, body.authData.otp.otpValue), '654321');
        return new Response(
          JSON.stringify({
            authResult: 'success',
            message: 'OTP verified',
            token: 'short-lived-t-token',
            expiresIn: 300,
            accounts: [
              { ABHANumber: '91-1111-2222-3333', name: 'Parent One', preferredAbhaAddress: 'p1@sbx' },
              { ABHANumber: '91-4444-5555-6666', name: 'Parent Two', preferredAbhaAddress: 'p2@sbx' }
            ]
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/profile/login/verify/user')) {
        assert.equal(init.headers['T-token'], 'Bearer short-lived-t-token');
        assert.equal(body.ABHANumber, '91-4444-5555-6666');
        assert.equal(body.txnId, 'mob-login-txn-1');
        return new Response(
          JSON.stringify({
            token: 'x-token-old',
            expiresIn: 1800,
            refreshToken: 'r-token-1',
            refreshExpiresIn: 1296000
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/profile/account/request/token')) {
        assert.equal(init.headers['R-token'], 'Bearer r-token-1');
        return new Response(
          JSON.stringify({
            token: 'x-token-refreshed',
            expiresIn: 1800,
            refreshToken: 'r-token-2',
            refreshExpiresIn: 1296000
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/profile/account')) {
        profileCalls += 1;
        if (profileCalls === 1) {
          assert.equal(init.headers['X-token'], 'Bearer x-token-old');
          return new Response(
            JSON.stringify({ error: { code: 'ABDM-1094', message: 'X-token expired' } }),
            { status: 401 }
          );
        }
        assert.equal(init.headers['X-token'], 'Bearer x-token-refreshed');
        return new Response(
          JSON.stringify({
            ABHANumber: '91-4444-5555-6666',
            preferredAbhaAddress: 'p2@sbx',
            name: 'Parent Two',
            dob: '05-05-1988',
            gender: 'M',
            mobile: '******3210',
            kycVerified: true,
            abhaStatus: 'ACTIVE'
          }),
          { status: 200 }
        );
      }
      return new Response('', { status: 404 });
    }
  });

  const userSessionStore = createUserSessionStore({ nowFn: () => nowMs });
  const authService = createM1AuthService({
    config,
    abdmFoundation: foundation,
    nowFn: () => nowMs,
    userSessionStore
  });
  const app = createApp({ config, abdmFoundation: foundation, authService });

  await withServer(app, async (baseUrl) => {
    const startRes = await fetch(`${baseUrl}/api/m1/auth/mobile/otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mobile: '9876543210' })
    });
    assert.equal(startRes.status, 200);
    const startBody = await startRes.json();

    // Resend cooldown check
    const earlyResend = await fetch(`${baseUrl}/api/m1/auth/resend-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ authSessionId: startBody.authSessionId })
    });
    assert.equal(earlyResend.status, 429);

    nowMs += 61_000;
    const validResend = await fetch(`${baseUrl}/api/m1/auth/resend-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ authSessionId: startBody.authSessionId })
    });
    assert.equal(validResend.status, 200);

    // Verify OTP -> returns 2 accounts, hides T-token
    const verifyRes = await fetch(`${baseUrl}/api/m1/auth/mobile/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ authSessionId: startBody.authSessionId, otp: '654321' })
    });
    assert.equal(verifyRes.status, 200);
    const verifyBody = await verifyRes.json();
    assert.equal(verifyBody.step, 'select_account');
    assert.equal(verifyBody.accounts.length, 2);
    assert.equal(JSON.stringify(verifyBody).includes('short-lived-t-token'), false);

    // Reject unknown ABHA selection
    const badPick = await fetch(`${baseUrl}/api/m1/auth/mobile/select-user`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        authSessionId: startBody.authSessionId,
        abhaNumber: '91-0000-0000-0000'
      })
    });
    assert.equal(badPick.status, 400);

    // Valid selection
    const pickRes = await fetch(`${baseUrl}/api/m1/auth/mobile/select-user`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        authSessionId: startBody.authSessionId,
        abhaNumber: '91-4444-5555-6666'
      })
    });
    assert.equal(pickRes.status, 200);
    const pickBody = await pickRes.json();
    assert.equal(pickBody.step, 'authenticated');
    assert.equal(pickBody.hasActiveUserToken, true);

    // Profile fetch hits 401 ABDM-1094 once, auto-refreshes via R-token, and succeeds
    const profRes = await fetch(
      `${baseUrl}/api/m1/profile/abha?authSessionId=${startBody.authSessionId}`
    );
    assert.equal(profRes.status, 200);
    const profBody = await profRes.json();
    assert.equal(profBody.guardian.abhaNumber, '91-4444-5555-6666');
    assert.equal(profBody.guardian.kycVerified, true);
    assert.equal(profileCalls, 2);
  });
});

test('PostgreSQL integration: guardian-child association prevents duplicate children and keeps child_abha_number NULL', async (t) => {
  loadRootEnv();
  const config = buildConfig();
  if (!config.databaseConfigured) {
    t.skip('Live PostgreSQL DATABASE_URL is not configured.');
    return;
  }

  const dbPool = createDbPool(config);
  const app = createApp({ config, dbPool });
  const guardianId = crypto.randomUUID();
  const syntheticAbha = '91-8888-0002-0002';
  let createdChildId = null;

  try {
    await dbPool.query(
      `INSERT INTO guardians (id, abha_number, preferred_abha_address, full_name, gender, abha_status)
       VALUES ($1, $2, 'guard_test@sbx', 'Test Guardian', 'F', 'ACTIVE')`,
      [guardianId, syntheticAbha]
    );

    await withServer(app, async (baseUrl) => {
      const createRes = await fetch(`${baseUrl}/api/m1/guardians/${guardianId}/children`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: 'Baby Aarav',
          dateOfBirth: '2024-06-15',
          gender: 'M',
          relationship: 'mother'
        })
      });
      assert.equal(createRes.status, 201);
      const createBody = await createRes.json();
      createdChildId = createBody.child.id;
      assert.equal(createBody.created, true);
      assert.equal(createBody.child.childAbhaNumber, null);

      // Re-submitting same child for same guardian reuses existing child row cleanly
      const dupRes = await fetch(`${baseUrl}/api/m1/guardians/${guardianId}/children`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: 'Baby Aarav',
          dateOfBirth: '2024-06-15',
          gender: 'M',
          relationship: 'mother'
        })
      });
      assert.equal(dupRes.status, 200);
      const dupBody = await dupRes.json();
      assert.equal(dupBody.created, false);
      assert.equal(dupBody.child.id, createdChildId);

      const getRes = await fetch(`${baseUrl}/api/m1/guardians/${guardianId}`);
      assert.equal(getRes.status, 200);
      const getBody = await getRes.json();
      assert.equal(getBody.guardian.abhaNumber, syntheticAbha);
      assert.equal(getBody.children.length, 1);
      assert.equal(getBody.children[0].childAbhaNumber, null);
    });
  } finally {
    await dbPool.query('DELETE FROM guardian_child_links WHERE guardian_id = $1', [guardianId]);
    if (createdChildId) {
      await dbPool.query('DELETE FROM children WHERE id = $1', [createdChildId]);
    }
    await dbPool.query('DELETE FROM guardians WHERE id = $1', [guardianId]);
    await dbPool.end();
  }
});
