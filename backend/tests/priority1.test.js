import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { buildConfig, loadRootEnv } from '../src/config/env.js';
import { createDbPool } from '../src/db/pool.js';
import { createApp } from '../src/app.js';
import { verifyGatewayJwt } from '../src/services/abdm/callbackAuth.js';
import { migratePlaintextEphemeralKeys, encryptAtRest } from '../src/utils/keyVault.js';
import { createHipService } from '../src/services/m2/hipService.js';
import { createHiuService } from '../src/services/m3/hiuService.js';
import { createHiuRepository } from '../src/services/m3/hiuRepository.js';
import { buildFhirDocumentBundle } from '../src/services/fhir/bundleBuilders.js';
import { encryptHealthInformation, generateEphemeralKeyMaterial } from '../src/services/m2/fideliusCrypto.js';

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

function signJwt({ header, payload, privateKeyPem }) {
  const h = Buffer.from(JSON.stringify(header), 'utf8').toString('base64url');
  const p = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const alg = header.alg === 'ES256' ? 'SHA256' : 'RSA-SHA256';
  const sig = crypto.sign(alg, Buffer.from(`${h}.${p}`, 'utf8'), privateKeyPem);
  return `${h}.${p}.${sig.toString('base64url')}`;
}

test('Callback JWT verification validates signature, expiry, issuer, audience, alg=none rejection, and JWKS key rotation', async () => {
  const rsa1 = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const rsa2 = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk1 = { ...rsa1.publicKey.export({ format: 'jwk' }), kid: 'k1', use: 'sig', alg: 'RS256' };
  const jwk2 = { ...rsa2.publicKey.export({ format: 'jwk' }), kid: 'k2', use: 'sig', alg: 'RS256' };

  let activeKeys = [jwk1];
  const fetchJwks = async () => ({
    ok: true,
    status: 200,
    async json() {
      return { keys: activeKeys };
    }
  });
  const cache = { keysByKid: new Map(), fetchedAt: 0 };
  const nowSec = Math.floor(Date.now() / 1000);

  // 1. Valid JWT signed with k1
  const validTok = signJwt({
    header: { alg: 'RS256', typ: 'JWT', kid: 'k1' },
    payload: { iss: 'https://dev.abdm.gov.in', aud: 'chip-hiu', exp: nowSec + 300, sub: 'abdm-gw' },
    privateKeyPem: rsa1.privateKey
  });
  const verified = await verifyGatewayJwt({
    token: validTok,
    jwksUrl: 'https://gw.example.invalid/.well-known/jwks.json',
    issuer: 'https://dev.abdm.gov.in',
    audience: 'chip-hiu',
    fetchImpl: fetchJwks,
    jwksCache: cache
  });
  assert.equal(verified.payload.sub, 'abdm-gw');

  // 2. Wrong signature
  const forgedTok = signJwt({
    header: { alg: 'RS256', typ: 'JWT', kid: 'k1' },
    payload: { iss: 'https://dev.abdm.gov.in', aud: 'chip-hiu', exp: nowSec + 300 },
    privateKeyPem: rsa2.privateKey
  });
  await assert.rejects(
    () =>
      verifyGatewayJwt({
        token: forgedTok,
        jwksUrl: 'https://gw.example.invalid/.well-known/jwks.json',
        issuer: 'https://dev.abdm.gov.in',
        audience: 'chip-hiu',
        fetchImpl: fetchJwks,
        jwksCache: cache
      }),
    /signature verification failed/i
  );

  // 3. Expired token
  const expiredTok = signJwt({
    header: { alg: 'RS256', typ: 'JWT', kid: 'k1' },
    payload: { iss: 'https://dev.abdm.gov.in', aud: 'chip-hiu', exp: nowSec - 120 },
    privateKeyPem: rsa1.privateKey
  });
  await assert.rejects(
    () =>
      verifyGatewayJwt({
        token: expiredTok,
        jwksUrl: 'https://gw.example.invalid/.well-known/jwks.json',
        issuer: 'https://dev.abdm.gov.in',
        audience: 'chip-hiu',
        fetchImpl: fetchJwks,
        jwksCache: cache
      }),
    /expired/i
  );

  // 4. alg=none or malformed JWT
  const algNone = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from('{"exp":9999999999}').toString('base64url')}.sig`;
  await assert.rejects(() => verifyGatewayJwt({ token: algNone, jwksUrl: 'https://gw.example.invalid/jwks', fetchImpl: fetchJwks, jwksCache: cache }), /Unsupported/);
  await assert.rejects(() => verifyGatewayJwt({ token: 'bad-token', jwksUrl: 'https://gw.example.invalid/jwks', fetchImpl: fetchJwks, jwksCache: cache }), /well-formed JWT/);

  // 5. Key rotation: k2 added to JWKS triggers automatic refresh on new kid
  activeKeys = [jwk1, jwk2];
  const rotatedTok = signJwt({
    header: { alg: 'RS256', typ: 'JWT', kid: 'k2' },
    payload: { iss: 'https://dev.abdm.gov.in', aud: 'chip-hiu', exp: nowSec + 300 },
    privateKeyPem: rsa2.privateKey
  });
  const rotatedRes = await verifyGatewayJwt({
    token: rotatedTok,
    jwksUrl: 'https://gw.example.invalid/.well-known/jwks.json',
    issuer: 'https://dev.abdm.gov.in',
    audience: 'chip-hiu',
    fetchImpl: fetchJwks,
    jwksCache: cache
  });
  assert.equal(rotatedRes.header.kid, 'k2');
});

test('Callback middleware isolates M2 vs M3 routes, rejects missing/transactionId-only identifiers, and enforces JWT HTTP checks', async () => {
  const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pubPem = rsa.publicKey.export({ type: 'spki', format: 'pem' });
  const deliveries = [];
  let consentCalls = 0;

  const hipRepoStub = {
    async recordCallbackDelivery(entry) {
      deliveries.push(entry);
      return entry;
    },
    async hasProcessedCallback({ path, requestId }) {
      return deliveries.some((d) => d.path === path && d.requestId === requestId && d.processedStatus === 'processed');
    },
    async upsertConsent(c) {
      consentCalls += 1;
      return c;
    }
  };

  const hiuServiceStub = {
    async handleConsentNotify(body) {
      return { consentRequestId: body?.notification?.consentRequestId, status: 'GRANTED', artefactsStored: 0, ackStatus: 'sent' };
    }
  };

  const config = buildConfig({
    NODE_ENV: 'test',
    ABDM_HIP_ID: 'CHIP-HIP-01',
    ABDM_HIU_ID: 'CHIP-HIU-01',
    ABDM_CALLBACK_JWT_PUBLIC_KEY: pubPem,
    ABDM_CALLBACK_JWT_ISSUER: 'abdm-gw',
    ABDM_CALLBACK_JWT_AUDIENCE: 'chip-app'
  });

  // Wire routes directly using stub repos to verify isolation & idempotency
  const express = (await import('express')).default;
  const { createM2CallbackRoutes } = await import('../src/routes/m2CallbackRoutes.js');
  const { createM3CallbackRoutes } = await import('../src/routes/m3CallbackRoutes.js');

  const m2ServiceStub = createHipService({
    config,
    abdmFoundation: { async callWithGatewayAuth() { return { status: 202 }; } },
    hipRepository: hipRepoStub,
    recordRepository: {}
  });

  const miniApp = express();
  miniApp.use(express.json());
  miniApp.use('/api', createM2CallbackRoutes({ config, hipRepository: hipRepoStub, hipService: m2ServiceStub }));
  miniApp.use('/api', createM3CallbackRoutes({ config, hipRepository: hipRepoStub, hiuService: hiuServiceStub }));

  const srv = await startTestServer(miniApp);
  try {
    const validJwt = signJwt({
      header: { alg: 'RS256', typ: 'JWT' },
      payload: { iss: 'abdm-gw', aud: 'chip-app', exp: Math.floor(Date.now() / 1000) + 300 },
      privateKeyPem: rsa.privateKey
    });

    // 1. Missing REQUEST-ID header with transactionId in body MUST BE REJECTED (no req.body.transactionId fallback!)
    const missingReqId = await fetch(`${srv.baseUrl}/api/v3/consent/request/hip/notify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${validJwt}`,
        'X-HIP-ID': 'CHIP-HIP-01'
      },
      body: JSON.stringify({ transactionId: 'only-txn-id-should-fail', notification: { consentId: 'c1', status: 'GRANTED' } })
    });
    assert.equal(missingReqId.status, 400);
    assert.equal(consentCalls, 0);

    // 2. Malformed REQUEST-ID -> 400
    const badReqId = await fetch(`${srv.baseUrl}/api/v3/consent/request/hip/notify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${validJwt}`,
        'X-HIP-ID': 'CHIP-HIP-01',
        'REQUEST-ID': 'bad id with spaces!'
      },
      body: JSON.stringify({ notification: { consentId: 'c1', status: 'GRANTED' } })
    });
    assert.equal(badReqId.status, 400);

    // 3. Valid M2 notify + duplicate idempotency
    const reqId1 = crypto.randomUUID();
    const ok1 = await fetch(`${srv.baseUrl}/api/v3/consent/request/hip/notify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${validJwt}`,
        'X-HIP-ID': 'CHIP-HIP-01',
        'REQUEST-ID': reqId1
      },
      body: JSON.stringify({ notification: { consentId: 'c1', status: 'GRANTED' } })
    });
    assert.equal(ok1.status, 202);
    assert.equal(consentCalls, 1);

    const dup1 = await fetch(`${srv.baseUrl}/api/v3/consent/request/hip/notify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${validJwt}`,
        'X-HIP-ID': 'CHIP-HIP-01',
        'REQUEST-ID': reqId1
      },
      body: JSON.stringify({ notification: { consentId: 'c1', status: 'GRANTED' } })
    });
    assert.equal(dup1.status, 200);
    assert.equal((await dup1.json()).status, 'duplicate_ignored');
    assert.equal(consentCalls, 1);

    // 4. M3 /api/v3/hiu/* callback succeeds even when BOTH HIP_ID & HIU_ID configured (M2 middleware does not block M3!)
    const m3Ok = await fetch(`${srv.baseUrl}/api/v3/hiu/consent/request/notify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${validJwt}`,
        'X-HIU-ID': 'CHIP-HIU-01',
        'REQUEST-ID': crypto.randomUUID()
      },
      body: JSON.stringify({ notification: { consentRequestId: 'cr-1', status: 'GRANTED' } })
    });
    assert.equal(m3Ok.status, 202);
  } finally {
    await srv.close();
  }
});

test('M2/M3 failed outbound acknowledgements are recorded as ack_failed (never processed) and hip/on-request does not falsely mark acknowledged', async (t) => {
  loadRootEnv();
  const config = buildConfig({
    ...process.env,
    NODE_ENV: 'test',
    ABDM_HIP_ID: 'CHIP-HIP-01',
    ABDM_CLIENT_ID: 'cid',
    ABDM_CLIENT_SECRET: 'csec'
  });
  if (!config.databaseConfigured) {
    t.skip('DATABASE_URL not configured');
    return;
  }

  const pool = createDbPool(config);
  const { createHipRepository } = await import('../src/services/m2/hipRepository.js');
  const hipRepo = createHipRepository(pool);
  const consentId = `consent-ack-${crypto.randomUUID()}`;
  const txnId = `txn-ack-${crypto.randomUUID()}`;
  const cbReqId = crypto.randomUUID();
  let shouldFailGateway = true;

  const hipService = createHipService({
    config,
    dbPool: pool,
    abdmFoundation: {
      async callWithGatewayAuth() {
        if (shouldFailGateway) {
          throw new Error('Gateway 503 outage');
        }
        return { status: 202, data: {} };
      }
    },
    hipRepository: hipRepo,
    recordRepository: {
      async getHealthRecordsForTransfer() { return []; }
    },
    fetchImpl: async () => ({ ok: true, status: 202 })
  });

  const app = createApp({ config, dbPool: pool, m2HipService: hipService });
  const srv = await startTestServer(app);

  try {
    // 1. Failing hip/on-notify marks callback delivery 'ack_failed' and outbox 'failed' -> HTTP 502
    const notifyRes = await fetch(`${srv.baseUrl}/api/v3/consent/request/hip/notify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer gw-tok',
        'X-HIP-ID': 'CHIP-HIP-01',
        'REQUEST-ID': cbReqId
      },
      body: JSON.stringify({
        notification: {
          consentId,
          status: 'GRANTED',
          consentDetail: { patient: { id: 'child@sbx' }, hip: { id: 'CHIP-HIP-01' } }
        }
      })
    });
    assert.equal(notifyRes.status, 502);
    const deliv = await pool.query(`SELECT processed_status, rejection_reason FROM abdm_callback_deliveries WHERE request_id = $1`, [cbReqId]);
    assert.equal(deliv.rows[0].processed_status, 'ack_failed');
    const outboxRow = await pool.query(`SELECT status, attempts, last_error FROM abdm_outbound_notifications WHERE correlation_id = $1`, [consentId]);
    assert.equal(outboxRow.rows[0].status, 'failed');
    assert.match(outboxRow.rows[0].last_error, /Gateway 503/);

    // 2. Failing hip/on-request on handleHealthInfoRequest must NOT mark hip_data_requests 'acknowledged'
    const hiuKeys = generateEphemeralKeyMaterial();
    const hiRes = await hipService.handleHealthInfoRequest({
      transactionId: txnId,
      hiRequest: {
        consent: { id: consentId },
        dataPushUrl: 'https://hiu.example.org/push',
        keyMaterial: {
          cryptoAlg: 'ECDH',
          curve: 'Curve25519',
          dhPublicKey: { keyValue: hiuKeys.publicKeyBase64, expiry: '2030-01-01T00:00:00.000Z' },
          nonce: hiuKeys.nonceBase64
        }
      }
    }, crypto.randomUUID());
    assert.equal(hiRes.sessionStatus, 'FAILED');
    assert.equal(hiRes.ackStatus, 'failed');
    const drRow = await pool.query(`SELECT status, error_code FROM hip_data_requests WHERE transaction_id = $1`, [txnId]);
    assert.equal(drRow.rows[0].status, 'failed');
    assert.equal(drRow.rows[0].error_code, 'ON_REQUEST_ACK_FAILED');

    // 3. Recovery retry on notifyCallback succeeds when gateway comes back
    shouldFailGateway = false;
    const retryCbRes = await fetch(`${srv.baseUrl}/api/v3/consent/request/hip/notify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer gw-tok',
        'X-HIP-ID': 'CHIP-HIP-01',
        'REQUEST-ID': cbReqId
      },
      body: JSON.stringify({
        notification: {
          consentId,
          status: 'GRANTED',
          consentDetail: { patient: { id: 'child@sbx' }, hip: { id: 'CHIP-HIP-01' } }
        }
      })
    });
    assert.equal(retryCbRes.status, 202);
  } finally {
    await srv.close();
    await pool.query(`DELETE FROM abdm_outbound_notifications WHERE correlation_id IN ($1, $2)`, [consentId, txnId]);
    await pool.query(`DELETE FROM abdm_callback_deliveries WHERE request_id = $1`, [cbReqId]);
    await pool.query(`DELETE FROM hip_data_requests WHERE transaction_id = $1`, [txnId]);
    await pool.query(`DELETE FROM hip_consents WHERE consent_id = $1`, [consentId]);
    await pool.end();
  }
});

test('M3 plaintext key migration preserves pending transactions, rejects invalid master keys, enforces consent association, and protects active retries during retention', async (t) => {
  loadRootEnv();
  const keyHex = crypto.randomBytes(32).toString('hex');
  const config = buildConfig({
    ...process.env,
    NODE_ENV: 'test',
    ABDM_HIU_ID: 'CHIP-HIU-01',
    ABDM_CLIENT_ID: 'cid',
    ABDM_CLIENT_SECRET: 'csec',
    CHIP_KEY_ENCRYPTION_KEY: keyHex
  });
  if (!config.databaseConfigured) {
    t.skip('DATABASE_URL not configured');
    return;
  }

  // Verify invalid master key fails closed instead of silently falling back
  const badKeyCfg = buildConfig({ NODE_ENV: 'test', CHIP_KEY_ENCRYPTION_KEY: 'too-short-invalid-key' });
  assert.equal(badKeyCfg.keyEncryptionKeyInvalid, true);
  assert.equal(badKeyCfg.keyEncryptionKey, null);

  const pool = createDbPool(config);
  const hiuRepo = createHiuRepository(pool);
  const hiuKeys = generateEphemeralKeyMaterial();
  const plainPem = hiuKeys.privateKey.export({ type: 'pkcs8', format: 'pem' });
  const artId = `art-mig-${crypto.randomUUID()}`;
  const txnId = `txn-mig-${crypto.randomUUID()}`;
  const drId = crypto.randomUUID();
  const retryArtId = `art-ret-prot-${crypto.randomUUID()}`;
  const retryTxnId = `txn-ret-prot-${crypto.randomUUID()}`;
  const retryDrId = crypto.randomUUID();

  const hiuService = createHiuService({
    config,
    dbPool: pool,
    abdmFoundation: {
      async callWithGatewayAuth() {
        return { status: 202, data: {} };
      }
    },
    hiuRepository: hiuRepo,
    recordRepository: null
  });

  try {
    // 1. Insert legacy synthetic plaintext PEM row and run non-destructive migration
    await pool.query(
      `INSERT INTO hiu_consent_artefacts (artefact_id, status, patient_abha_address, hi_types, data_erase_at)
       VALUES ($1, 'GRANTED', 'child.mig@sbx', '["ImmunizationRecord"]'::jsonb, NOW() + INTERVAL '2 days')`,
      [artId]
    );
    await pool.query(
      `INSERT INTO hiu_data_requests (id, artefact_id, request_id, transaction_id, data_push_url, date_from, date_to, ephemeral_public_key, ephemeral_private_key_pem, hiu_nonce, tx_status)
       VALUES ($1, $2, $3, $4, 'https://hiu.example.org/push', NOW() - INTERVAL '5 days', NOW(), $5, $6, $7, 'acknowledged')`,
      [drId, artId, crypto.randomUUID(), txnId, hiuKeys.publicKeyBase64, plainPem, hiuKeys.nonceBase64]
    );

    const migSummary = await migratePlaintextEphemeralKeys({ dbPool: pool, masterKeyBuffer: config.keyEncryptionKey });
    assert.ok(migSummary.migrated >= 1);
    const migCheck = await pool.query(`SELECT ephemeral_private_key_pem FROM hiu_data_requests WHERE id = $1`, [drId]);
    assert.ok(migCheck.rows[0].ephemeral_private_key_pem.startsWith('enc:v1:'));

    // 2. Stage 6 Association Failure: bundle has OPConsultRecord when consent only permits ImmunizationRecord -> ERRORED + FAILED
    const wrongTypeBundle = buildFhirDocumentBundle({
      hiType: 'OPConsultRecord',
      child: { id: 'c1', full_name: 'Child Mig', gender: 'M', date_of_birth: '2022-01-01', abha_address: 'child.mig@sbx' },
      record: { title: 'OPD Visit', practitionerName: 'Dr. X', clinicalData: { chiefComplaint: 'Fever' } },
      facility: { hipId: 'HIP-1', hipName: 'Clinic' }
    });
    const wrongEnc = encryptHealthInformation({
      plaintext: JSON.stringify(wrongTypeBundle),
      hiuPublicKeyBase64: hiuKeys.publicKeyBase64,
      hiuNonceBase64: hiuKeys.nonceBase64
    });
    const badAssocRes = await hiuService.handleDataPush({
      transactionId: txnId,
      entries: [{ content: wrongEnc.encryptedContent, checksum: wrongEnc.checksum, careContextReference: 'CC-1' }],
      keyMaterial: wrongEnc.keyMaterial
    });
    assert.equal(badAssocRes.sessionStatus, 'FAILED');
    assert.equal(badAssocRes.stages.consentAssociation, false);
    assert.equal(badAssocRes.statusResponses[0].hiStatus, 'ERRORED');

    // 3. Valid ImmunizationRecord decrypts with the migrated encrypted private key and succeeds
    const validBundle = buildFhirDocumentBundle({
      hiType: 'ImmunizationRecord',
      child: { id: 'c1', full_name: 'Child Mig', gender: 'M', date_of_birth: '2022-01-01', abha_address: 'child.mig@sbx' },
      record: { title: 'BCG', practitionerName: 'Dr. X', clinicalData: { vaccineName: 'BCG', vaccineCode: '19' } },
      facility: { hipId: 'HIP-1', hipName: 'Clinic' }
    });
    const okEnc = encryptHealthInformation({
      plaintext: JSON.stringify(validBundle),
      hiuPublicKeyBase64: hiuKeys.publicKeyBase64,
      hiuNonceBase64: hiuKeys.nonceBase64
    });
    const okRes = await hiuService.handleDataPush({
      transactionId: txnId,
      entries: [{ content: okEnc.encryptedContent, checksum: okEnc.checksum, careContextReference: 'CC-2' }],
      keyMaterial: okEnc.keyMaterial
    });
    assert.equal(okRes.sessionStatus, 'RECEIVED');
    assert.equal(okRes.stages.consentAssociation, true);
    assert.equal(okRes.stages.dbPersistence, true);

    // 4. Retention cleanup must NOT erase rows with notify_status='failed' (required retry pending)
    await pool.query(
      `INSERT INTO hiu_consent_artefacts (artefact_id, status, data_erase_at) VALUES ($1, 'GRANTED', NOW() - INTERVAL '1 hour')`,
      [retryArtId]
    );
    await pool.query(
      `INSERT INTO hiu_data_requests (id, artefact_id, request_id, transaction_id, data_push_url, date_from, date_to, ephemeral_public_key, ephemeral_private_key_pem, hiu_nonce, tx_status, notify_status)
       VALUES ($1, $2, $3, $4, 'https://hiu.example.org/push', NOW() - INTERVAL '2 days', NOW() - INTERVAL '1 day', 'pub', 'enc:v1:keepme', 'nonce', 'validated', 'failed')`,
      [retryDrId, retryArtId, crypto.randomUUID(), retryTxnId]
    );
    await pool.query(
      `INSERT INTO hiu_received_records (hiu_data_request_id, transaction_id, artefact_id, care_context_reference, hi_type, fhir_bundle, fhir_valid, bundle_sha256, checksum_verified)
       VALUES ($1, $2, $3, 'CC-KEEP', 'ImmunizationRecord', '{"resourceType":"Bundle"}'::jsonb, TRUE, 'sha-keep', TRUE)`,
      [retryDrId, retryTxnId, retryArtId]
    );

    await hiuService.cleanupExpiredHealthInformation();
    const keptRec = await pool.query(`SELECT erased_at FROM hiu_received_records WHERE transaction_id = $1`, [retryTxnId]);
    assert.equal(keptRec.rows[0].erased_at, null);
  } finally {
    await pool.query(`DELETE FROM abdm_outbound_notifications WHERE correlation_id = $1`, [txnId]);
    await pool.query(`DELETE FROM hiu_received_records WHERE transaction_id IN ($1, $2)`, [txnId, retryTxnId]);
    await pool.query(`DELETE FROM hiu_data_requests WHERE id IN ($1, $2)`, [drId, retryDrId]);
    await pool.query(`DELETE FROM hiu_consent_artefacts WHERE artefact_id IN ($1, $2)`, [artId, retryArtId]);
    await pool.end();
  }
});

test('Operator RBAC & anti-IDOR isolation prevent cross-user ID guessing and protect admin endpoints', async (t) => {
  loadRootEnv();
  const baseConfig = buildConfig({
    ...process.env,
    NODE_ENV: 'test',
    CHIP_OPERATOR_AUTH_ENABLED: 'true',
    CHIP_OPERATOR_SESSION_SECRET: 'priority1-rbac-secret-32-chars-minimum'
  });
  if (!baseConfig.databaseConfigured) {
    t.skip('DATABASE_URL not configured');
    return;
  }

  const pool = createDbPool(baseConfig);
  const { hashOperatorPassword } = await import('../src/services/auth/operatorAuth.js');
  const opA = `staff_a_${crypto.randomUUID().slice(0, 8)}`;
  const opB = `staff_b_${crypto.randomUUID().slice(0, 8)}`;
  const adminUser = `admin_${crypto.randomUUID().slice(0, 8)}`;
  const guardianA = crypto.randomUUID();
  let childA = null;
  let recordA = null;

  const app = createApp({ config: baseConfig, dbPool: pool });
  const srv = await startTestServer(app);

  try {
    const resA = await pool.query(
      `INSERT INTO chip_operators (username, password_hash, role) VALUES ($1, $2, 'staff') RETURNING id`,
      [opA, hashOperatorPassword('PassAlpha123!')]
    );
    const resB = await pool.query(
      `INSERT INTO chip_operators (username, password_hash, role) VALUES ($1, $2, 'staff') RETURNING id`,
      [opB, hashOperatorPassword('PassBeta123!')]
    );
    await pool.query(
      `INSERT INTO chip_operators (username, password_hash, role) VALUES ($1, $2, 'admin') RETURNING id`,
      [adminUser, hashOperatorPassword('PassAdmin123!')]
    );
    const opAId = resA.rows[0].id;

    const rnd4 = () => String(Math.floor(1000 + Math.random() * 9000));
    // Seed guardian owned by Operator A (XX-XXXX-XXXX-XXXX format)
    await pool.query(
      `INSERT INTO guardians (id, abha_number, preferred_abha_address, full_name, created_by_operator_id)
       VALUES ($1, $2, 'ga@sbx', 'Guardian A', $3)`,
      [guardianA, `91-${rnd4()}-${rnd4()}-${rnd4()}`, opAId]
    );

    const login = async (username, password) => {
      const r = await fetch(`${srv.baseUrl}/api/operator/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });
      return r.headers.get('set-cookie').split(';')[0];
    };

    const cookieA = await login(opA, 'PassAlpha123!');
    const cookieB = await login(opB, 'PassBeta123!');
    const cookieAdmin = await login(adminUser, 'PassAdmin123!');

    // Operator A registers child & creates M2 record
    const chRes = await fetch(`${srv.baseUrl}/api/m1/guardians/${guardianA}/children`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({ fullName: 'Baby A', dateOfBirth: '2024-01-15', gender: 'F' })
    });
    assert.equal(chRes.status, 201);
    childA = (await chRes.json()).child.id;

    const recRes = await fetch(`${srv.baseUrl}/api/m2/records`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({
        childId: childA,
        hiType: 'ImmunizationRecord',
        title: 'BCG Dose',
        practitionerName: 'Dr. A',
        clinicalData: { vaccineName: 'BCG', vaccineCode: '19' }
      })
    });
    assert.equal(recRes.status, 201);
    recordA = (await recRes.json()).healthRecord.id;

    // Operator B CANNOT retrieve Operator A's guardian, add child to it, list her records, or guess record/child UUIDs
    assert.equal((await fetch(`${srv.baseUrl}/api/m1/guardians/${guardianA}`, { headers: { Cookie: cookieB } })).status, 403);
    assert.equal((await fetch(`${srv.baseUrl}/api/m2/records/${recordA}`, { headers: { Cookie: cookieB } })).status, 403);
    assert.equal((await fetch(`${srv.baseUrl}/api/m2/records?childId=${childA}`, { headers: { Cookie: cookieB } })).status, 403);

    // Operator B CANNOT execute admin-only actions (retention cleanup, bridge-links, operator registration)
    assert.equal((await fetch(`${srv.baseUrl}/api/m3/retention/cleanup`, { method: 'POST', headers: { Cookie: cookieB } })).status, 403);
    assert.equal(
      (await fetch(`${srv.baseUrl}/api/operator/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieB },
        body: JSON.stringify({ username: 'hacker', password: 'Password123!' })
      })).status,
      403
    );

    // Admin CAN view & run admin cleanup
    assert.equal((await fetch(`${srv.baseUrl}/api/m2/records/${recordA}`, { headers: { Cookie: cookieAdmin } })).status, 200);
    assert.equal((await fetch(`${srv.baseUrl}/api/m3/retention/cleanup`, { method: 'POST', headers: { Cookie: cookieAdmin } })).status, 200);

    // Logout immediately invalidates cookie
    const out = await fetch(`${srv.baseUrl}/api/operator/logout`, { method: 'POST', headers: { Cookie: cookieA } });
    assert.equal(out.status, 200);
    assert.equal((await fetch(`${srv.baseUrl}/api/m2/records/${recordA}`, { headers: { Cookie: cookieA } })).status, 401);
  } finally {
    await srv.close();
    await pool.query(`DELETE FROM guardian_child_links WHERE guardian_id = $1`, [guardianA]);
    if (childA) await pool.query(`DELETE FROM children WHERE id = $1`, [childA]);
    await pool.query(`DELETE FROM guardians WHERE id = $1`, [guardianA]);
    await pool.query(`DELETE FROM chip_operators WHERE username IN ($1, $2, $3)`, [opA, opB, adminUser]);
    await pool.end();
  }
});

test('M3 initiateHealthInfoRequest uses Curve25519 and initiateConsentRequest persists distinct requestExpiry, consentExpiry, and dataEraseAt', async (t) => {
  loadRootEnv();
  const config = buildConfig({
    ...process.env,
    NODE_ENV: 'test',
    ABDM_HIU_ID: 'CHIP-HIU-01',
    ABDM_CLIENT_ID: 'cid',
    ABDM_CLIENT_SECRET: 'csec'
  });
  if (!config.databaseConfigured) {
    t.skip('DATABASE_URL not configured');
    return;
  }

  const pool = createDbPool(config);
  const hiuRepo = createHiuRepository(pool);
  const sentPayloads = [];
  const svc = createHiuService({
    config,
    dbPool: pool,
    abdmFoundation: {
      async callWithGatewayAuth({ path, body }) {
        sentPayloads.push({ path, body });
        return { status: 202, data: {} };
      }
    },
    hiuRepository: hiuRepo,
    recordRepository: null
  });

  const artId = `art-curve-${crypto.randomUUID()}`;
  let consentReqId = null;

  try {
    const cr = await svc.initiateConsentRequest({
      patientAbhaAddress: 'child.ts@sbx',
      hiTypes: ['ImmunizationRecord'],
      dateFrom: '2026-01-01T00:00:00.000Z',
      dateTo: '2026-03-31T23:59:59.000Z',
      requestExpiry: '2026-04-07T23:59:59.000Z',
      consentExpiry: '2026-06-30T23:59:59.000Z',
      dataEraseAt: '2026-07-15T23:59:59.000Z'
    });
    consentReqId = cr.requestId;
    const dbCr = await pool.query(
      `SELECT date_from, date_to, request_expiry, consent_expiry, data_erase_at FROM hiu_consent_requests WHERE request_id = $1`,
      [consentReqId]
    );
    assert.equal(new Date(dbCr.rows[0].date_from).toISOString(), '2026-01-01T00:00:00.000Z');
    assert.equal(new Date(dbCr.rows[0].date_to).toISOString(), '2026-03-31T23:59:59.000Z');
    assert.equal(new Date(dbCr.rows[0].request_expiry).toISOString(), '2026-04-07T23:59:59.000Z');
    assert.equal(new Date(dbCr.rows[0].consent_expiry).toISOString(), '2026-06-30T23:59:59.000Z');
    assert.equal(new Date(dbCr.rows[0].data_erase_at).toISOString(), '2026-07-15T23:59:59.000Z');

    await pool.query(
      `INSERT INTO hiu_consent_artefacts (artefact_id, status, date_from, date_to, data_erase_at)
       VALUES ($1, 'GRANTED', '2026-01-01T00:00:00.000Z', '2026-03-31T23:59:59.000Z', '2030-01-01T00:00:00.000Z')`,
      [artId]
    );

    await svc.initiateHealthInfoRequest({ artefactId: artId });
    const hiPayload = sentPayloads.find((p) => p.path === '/api/hiecm/data-flow/v3/health-information/request');
    assert.equal(hiPayload.body.hiRequest.keyMaterial.curve, 'Curve25519');
    assert.equal(hiPayload.body.hiRequest.keyMaterial.cryptoAlg, 'ECDH');
  } finally {
    await pool.query(`DELETE FROM hiu_data_requests WHERE artefact_id = $1`, [artId]);
    await pool.query(`DELETE FROM hiu_consent_artefacts WHERE artefact_id = $1`, [artId]);
    if (consentReqId) await pool.query(`DELETE FROM hiu_consent_requests WHERE request_id = $1`, [consentReqId]);
    await pool.end();
  }
});
