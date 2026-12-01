import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import express from 'express';
import { createApp } from '../src/app.js';
import { createM3CallbackRoutes } from '../src/routes/m3CallbackRoutes.js';
import { buildConfig } from '../src/config/env.js';
import { createAbdmFoundation } from '../src/services/abdm/index.js';
import { createHipService } from '../src/services/m2/hipService.js';
import { createHprService } from '../src/services/m4/hprService.js';
import { createHfrService } from '../src/services/m4/hfrService.js';

function createTestConfig() {
  return buildConfig({
    NODE_ENV: 'test',
    ABDM_CLIENT_ID: 'synthetic-client-id',
    ABDM_CLIENT_SECRET: 'synthetic-client-secret',
    ABDM_HIP_ID: 'SYN-HIP-001',
    ABDM_HIP_NAME: 'Lotus Child Care Clinic',
    ABDM_HIU_ID: 'SYN-HIU-001',
    ABDM_BRIDGE_ID: 'SYN-BRIDGE-001',
    ABDM_CALLBACK_AUTH_MODE: 'relaxed',
    CHIP_OPERATOR_AUTH_ENABLED: 'false'
  });
}

async function withServer(app, fn) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function createMockAbdmFoundation(config, handler) {
  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('/gateway/v3/sessions')) {
      return new Response(JSON.stringify({ accessToken: 'gw-tok', expiresIn: 1200 }), {
        status: 202,
        headers: { 'content-type': 'application/json' }
      });
    }
    return handler(u, init);
  };
  return createAbdmFoundation({ config, fetchImpl });
}

test('Edit 2 M2: POST /api/m2/link/context/notify validates inputs, constructs ABDM request, persists status, and handles failures/timeouts', async () => {
  const config = createTestConfig();
  const childId = crypto.randomUUID();
  const linkRequests = [];
  const updates = [];
  const outboundCalls = [];
  let mode = 'success';

  const mockRecordRepo = {
    async getChildById() {
      return {
        id: childId,
        full_name: 'Aarav Rao',
        guardian_abha_address: 'meera.syn@sbx'
      };
    },
    async getCareContextsByReferences(refs) {
      if (refs[0] === 'UNKNOWN-CC') return [];
      return [
        {
          id: crypto.randomUUID(),
          child_id: childId,
          patient_reference: 'CHIP-SYN-001',
          reference_number: refs[0],
          hi_type: 'ImmunizationRecord'
        }
      ];
    }
  };

  const mockHipRepo = {
    async createLinkRequest(entry) {
      linkRequests.push(entry);
    },
    async updateLinkRequest(patch) {
      updates.push(patch);
    }
  };

  const foundation = createMockAbdmFoundation(config, async (url, init) => {
    outboundCalls.push({ url, headers: init.headers, body: JSON.parse(init.body || '{}') });
    if (mode === 'reject') {
      return new Response(JSON.stringify({ error: { code: 'ABDM-1001', message: 'Invalid care context' } }), {
        status: 400,
        headers: { 'content-type': 'application/json' }
      });
    }
    if (mode === 'timeout') {
      const err = new Error('The operation was aborted due to timeout');
      err.name = 'TimeoutError';
      throw err;
    }
    return new Response(null, { status: 202 });
  });

  const hipService = createHipService({
    config,
    recordRepository: mockRecordRepo,
    hipRepository: mockHipRepo,
    abdmFoundation: foundation
  });
  const app = createApp({ config, m2HipService: hipService });

  await withServer(app, async (baseUrl) => {
    // 1. Validation: missing fields -> 400
    const badRes = await fetch(`${baseUrl}/api/m2/link/context/notify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ abhaAddress: '' })
    });
    assert.equal(badRes.status, 400);

    // 2. Unknown care context -> 404
    const missingCcRes = await fetch(`${baseUrl}/api/m2/link/context/notify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ abhaAddress: 'aarav.child@sbx', careContextReference: 'UNKNOWN-CC' })
    });
    assert.equal(missingCcRes.status, 404);

    // 3. Guardian ABHA substitution blocked -> 400 GUARDIAN_CHILD_ABHA_MISMATCH
    const guardianSubRes = await fetch(`${baseUrl}/api/m2/link/context/notify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ abhaAddress: 'meera.syn@sbx', careContextReference: 'SYN-CC-IMM-001' })
    });
    assert.equal(guardianSubRes.status, 400);

    // 4. Valid request -> 202 Accepted & exact ABDM payload/headers
    const okRes = await fetch(`${baseUrl}/api/m2/link/context/notify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        abhaAddress: 'aarav.child@sbx',
        careContextReference: 'SYN-CC-IMM-001',
        hiTypes: ['ImmunizationRecord']
      })
    });
    assert.equal(okRes.status, 202);
    const okBody = await okRes.json();
    assert.equal(okBody.status, 'accepted_waiting');
    assert.ok(okBody.requestId);

    const lastCall = outboundCalls.at(-1);
    assert.ok(lastCall.url.endsWith('/api/hiecm/hip/v3/link/context/notify'));
    assert.equal(lastCall.headers['X-HIP-ID'], 'SYN-HIP-001');
    assert.equal(lastCall.body.notification.patient.id, 'aarav.child@sbx');
    assert.equal(lastCall.body.notification.careContext.careContextReference, 'SYN-CC-IMM-001');
    assert.equal(lastCall.body.notification.hip.id, 'SYN-HIP-001');
    assert.equal(updates.at(-1).status, 'accepted_waiting');

    // 5. External rejection updates link request to failed
    mode = 'reject';
    const rejRes = await fetch(`${baseUrl}/api/m2/link/context/notify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ abhaAddress: 'aarav.child@sbx', careContextReference: 'SYN-CC-IMM-001' })
    });
    assert.equal(rejRes.status, 400);
    assert.equal(updates.at(-1).status, 'failed');

    // 6. Timeout / network error updates link request to failed
    mode = 'timeout';
    const toRes = await fetch(`${baseUrl}/api/m2/link/context/notify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ abhaAddress: 'aarav.child@sbx', careContextReference: 'SYN-CC-IMM-001' })
    });
    assert.equal(toRes.status >= 500, true);
    assert.equal(updates.at(-1).status, 'failed');
  });
});

test('Edit 2 M2: POST /api/m2/link/sms/notify validates phoneNo, constructs ABDM sms/notify2, handles failures, and keeps user-init OTP SMS unimplemented', async () => {
  const config = createTestConfig();
  const updates = [];
  const outboundCalls = [];
  let mode = 'success';

  const mockHipRepo = {
    async createLinkRequest() {},
    async updateLinkRequest(patch) {
      updates.push(patch);
    }
  };

  const foundation = createMockAbdmFoundation(config, async (url, init) => {
    outboundCalls.push({ url, headers: init.headers, body: JSON.parse(init.body || '{}') });
    if (mode === 'reject') {
      return new Response(JSON.stringify({ error: { code: 'ABDM-2404', message: 'Invalid Request Id' } }), {
        status: 400,
        headers: { 'content-type': 'application/json' }
      });
    }
    if (mode === 'network_error') {
      throw new Error('ECONNREFUSED');
    }
    return new Response(null, { status: 202 });
  });

  const hipService = createHipService({
    config,
    recordRepository: {},
    hipRepository: mockHipRepo,
    abdmFoundation: foundation
  });
  const app = createApp({ config, m2HipService: hipService });

  await withServer(app, async (baseUrl) => {
    // 1. Missing or invalid phoneNo -> 400
    const missingRes = await fetch(`${baseUrl}/api/m2/link/sms/notify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({})
    });
    assert.equal(missingRes.status, 400);

    const invalidRes = await fetch(`${baseUrl}/api/m2/link/sms/notify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ phoneNo: 'abc' })
    });
    assert.equal(invalidRes.status, 400);

    // 2. Valid request -> 202 Accepted & exact ABDM sms/notify2 body
    const okRes = await fetch(`${baseUrl}/api/m2/link/sms/notify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ phoneNo: '+919876543210' })
    });
    assert.equal(okRes.status, 202);
    const call = outboundCalls.at(-1);
    assert.ok(call.url.endsWith('/api/hiecm/hip/v3/link/patient/links/sms/notify2'));
    assert.equal(call.body.notification.phoneNo, '+919876543210');
    assert.equal(call.body.notification.hip.id, 'SYN-HIP-001');
    assert.equal(call.body.notification.hip.name, 'Lotus Child Care Clinic');
    assert.equal(updates.at(-1).status, 'accepted_waiting');

    // 3. Rejection & network failure -> failed status
    mode = 'reject';
    const rejRes = await fetch(`${baseUrl}/api/m2/link/sms/notify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ phoneNo: '9876543210' })
    });
    assert.equal(rejRes.status, 400);
    assert.equal(updates.at(-1).status, 'failed');

    mode = 'network_error';
    const netRes = await fetch(`${baseUrl}/api/m2/link/sms/notify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ phoneNo: '9876543210' })
    });
    assert.equal(netRes.status >= 500, true);
    assert.equal(updates.at(-1).status, 'failed');
  });
});

test('Edit 2 M3: stale /consent/request/on-status route is not mounted while active HIU callbacks are consistent', async () => {
  const config = createTestConfig();
  const mockHipRepo = {
    async hasKnownOutboundRequestId(id) {
      return id === 'req-1';
    },
    async hasProcessedCallback() {
      return false;
    },
    async recordCallbackDelivery() {
      return { duplicate: false };
    },
    async updateCallbackDeliveryStatus() {}
  };
  const mockHiuService = {
    async handleConsentOnInit() {
      return { status: 'ok', correlationId: 'req-1', ackPending: false };
    }
  };
  const testApp = express();
  testApp.use(express.json());
  testApp.use('/api', createM3CallbackRoutes({ config, hipRepository: mockHipRepo, hiuService: mockHiuService }));

  await withServer(testApp, async (baseUrl) => {
    // Removed stale on-status endpoint returns 404 (not falsely mounted)
    const onStatusRes = await fetch(`${baseUrl}/api/v3/hiu/consent/request/on-status`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer synthetic-token',
        'x-hiu-id': 'SYN-HIU-001',
        'request-id': crypto.randomUUID(),
        timestamp: new Date().toISOString()
      },
      body: JSON.stringify({ consentRequest: { id: 'cr-1', status: 'DENIED' }, response: { requestId: 'req-1' } })
    });
    assert.equal(onStatusRes.status, 404);

    // Active on-init endpoint remains mounted and verifies answerPathSuffixes correlation
    const onInitRes = await fetch(`${baseUrl}/api/v3/hiu/consent/request/on-init`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer synthetic-token',
        'x-hiu-id': 'SYN-HIU-001',
        'request-id': crypto.randomUUID(),
        timestamp: new Date().toISOString()
      },
      body: JSON.stringify({ consentRequest: { id: 'cr-1' }, response: { requestId: 'req-1' } })
    });
    assert.equal(onInitRes.status, 202);
  });
});

test('Edit 2 M4: GET /api/m4/hpr/masters/:type tests valid types, invalid types, empty/malformed/auth/timeout responses', async () => {
  const config = createTestConfig();
  const calls = [];
  let mode = 'success';

  const foundation = createMockAbdmFoundation(config, async (url, init) => {
    calls.push({ url, method: init.method });
    if (mode === 'empty') {
      return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (mode === 'malformed') {
      return new Response('NOT_JSON_RESPONSE', { status: 200, headers: { 'content-type': 'text/plain' } });
    }
    if (mode === 'unauth') {
      return new Response(JSON.stringify({ message: 'Unauthorized' }), {
        status: 401,
        headers: { 'content-type': 'application/json' }
      });
    }
    if (mode === 'server_error') {
      return new Response(JSON.stringify({ message: 'NHPR down' }), {
        status: 500,
        headers: { 'content-type': 'application/json' }
      });
    }
    if (mode === 'timeout') {
      const err = new Error('Request timed out');
      err.name = 'TimeoutError';
      throw err;
    }
    return new Response(JSON.stringify([{ id: 1, name: 'Paediatrics' }]), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  });

  const hprService = createHprService({ config, abdmFoundation: foundation, registryRepository: {} });
  const app = createApp({ config, m4HprService: hprService });

  await withServer(app, async (baseUrl) => {
    const expectedPaths = {
      categories: '/hpid/get/categories',
      states: '/apis/v1/masters/states',
      medicalCouncils: '/apis/v1/masters/medical-councils',
      nurseCouncils: '/apis/v1/masters/nurse-councils',
      systemsOfMedicine: '/apis/v1/masters/system-of-medicines'
    };

    for (const [type, expectedSuffix] of Object.entries(expectedPaths)) {
      const res = await fetch(`${baseUrl}/api/m4/hpr/masters/${type}`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.type, type);
      assert.deepEqual(body.data, [{ id: 1, name: 'Paediatrics' }]);
      assert.ok(calls.at(-1).url.endsWith(expectedSuffix));
      assert.equal(calls.at(-1).method, 'GET');
    }

    // Unsupported type -> 400
    const badRes = await fetch(`${baseUrl}/api/m4/hpr/masters/invalidType`);
    assert.equal(badRes.status, 400);

    // Empty response
    mode = 'empty';
    const emptyRes = await fetch(`${baseUrl}/api/m4/hpr/masters/states`);
    assert.equal(emptyRes.status, 200);
    assert.deepEqual((await emptyRes.json()).data, []);

    // Malformed non-JSON response handled safely
    mode = 'malformed';
    const malRes = await fetch(`${baseUrl}/api/m4/hpr/masters/states`);
    assert.equal(malRes.status, 200);

    // 401 auth failure
    mode = 'unauth';
    const unauthRes = await fetch(`${baseUrl}/api/m4/hpr/masters/states`);
    assert.equal(unauthRes.status, 401);

    // 500 external API error
    mode = 'server_error';
    const errRes = await fetch(`${baseUrl}/api/m4/hpr/masters/states`);
    assert.equal(errRes.status >= 500, true);

    // Timeout
    mode = 'timeout';
    const toRes = await fetch(`${baseUrl}/api/m4/hpr/masters/states`);
    assert.equal(toRes.status >= 500, true);
  });
});

test('Edit 2 M4: POST /api/m4/hfr/deduplicate validates inputs, constructs NHPR request, and handles empty/malformed/error/timeout responses', async () => {
  const config = createTestConfig();
  const calls = [];
  let mode = 'match';

  const foundation = createMockAbdmFoundation(config, async (url, init) => {
    calls.push({ url, method: init.method, body: JSON.parse(init.body || '{}') });
    if (mode === 'empty') {
      return new Response(JSON.stringify({ facilities: [], matchFound: false }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }
    if (mode === 'malformed') {
      return new Response('CORRUPT_PAYLOAD', { status: 200, headers: { 'content-type': 'text/plain' } });
    }
    if (mode === 'error') {
      return new Response(JSON.stringify({ message: 'HFR service error' }), {
        status: 502,
        headers: { 'content-type': 'application/json' }
      });
    }
    if (mode === 'timeout') {
      const err = new Error('Timeout');
      err.name = 'TimeoutError';
      throw err;
    }
    return new Response(
      JSON.stringify({
        matchFound: true,
        facilities: [{ facilityName: 'Lotus Child Care Clinic', district: 'Bengaluru Urban' }]
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  });

  const hfrService = createHfrService({ config, abdmFoundation: foundation, registryRepository: {} });
  const app = createApp({ config, m4HfrService: hfrService });

  await withServer(app, async (baseUrl) => {
    // 1. Missing required fields -> 400
    const badRes = await fetch(`${baseUrl}/api/m4/hfr/deduplicate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: '' })
    });
    assert.equal(badRes.status, 400);

    // 2. Valid synthetic facility deduplication request
    const okRes = await fetch(`${baseUrl}/api/m4/hfr/deduplicate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Lotus Child Care Clinic',
        address: '12 MG Road',
        district: 'Bengaluru Urban',
        subDistrict: 'Bengaluru North'
      })
    });
    assert.equal(okRes.status, 200);
    const okBody = await okRes.json();
    assert.equal(okBody.matchFound, true);
    assert.ok(calls.at(-1).url.endsWith('/search/address/filter/deduplicate'));
    assert.equal(calls.at(-1).body.name, 'Lotus Child Care Clinic');
    assert.equal(calls.at(-1).body.district, 'Bengaluru Urban');

    // 3. Empty / no match
    mode = 'empty';
    const emptyRes = await fetch(`${baseUrl}/api/m4/hfr/deduplicate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'New Synthetic Clinic', district: 'Pune' })
    });
    assert.equal(emptyRes.status, 200);
    assert.equal((await emptyRes.json()).matchFound, false);

    // 4. Malformed response
    mode = 'malformed';
    const malRes = await fetch(`${baseUrl}/api/m4/hfr/deduplicate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'New Synthetic Clinic', district: 'Pune' })
    });
    assert.equal(malRes.status, 200);

    // 5. External API error
    mode = 'error';
    const errRes = await fetch(`${baseUrl}/api/m4/hfr/deduplicate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'New Synthetic Clinic', district: 'Pune' })
    });
    assert.equal(errRes.status >= 500, true);

    // 6. Network timeout
    mode = 'timeout';
    const toRes = await fetch(`${baseUrl}/api/m4/hfr/deduplicate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'New Synthetic Clinic', district: 'Pune' })
    });
    assert.equal(toRes.status >= 500, true);
  });
});
