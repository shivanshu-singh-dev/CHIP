import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { buildConfig } from '../src/config/env.js';
import { sanitizeForLog } from '../src/utils/logger.js';
import { checkDatabaseHealth } from '../src/db/pool.js';
import { MIGRATIONS_DIR, runMigrations } from '../src/db/migrate.js';
import { createApp } from '../src/app.js';

async function withServer(app, fn) {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('buildConfig rejects invalid ABDM_INTEGRATOR_TYPE and detects placeholders', () => {
  assert.throws(
    () => buildConfig({ ABDM_INTEGRATOR_TYPE: 'invalid_value' }),
    /Invalid ABDM_INTEGRATOR_TYPE/
  );

  const cfg = buildConfig({
    PORT: '4000',
    DATABASE_URL: 'postgres://chip_app:CHANGE_ME_LOCAL_DB_PASSWORD@localhost:5432/chip',
    ABDM_CLIENT_ID: 'YOUR_SANDBOX_CLIENT_ID',
    ABDM_CLIENT_SECRET: 'YOUR_SANDBOX_CLIENT_SECRET'
  });

  assert.equal(cfg.databaseConfigured, false);
  assert.equal(cfg.abdm.credentialsConfigured, false);
  assert.equal(cfg.abdm.integratorType, 'unconfirmed');
  assert.equal(cfg.abdm.childAbhaEnabled, false);
});

test('sanitizeForLog redacts credentials, tokens, Aadhaar, OTP, and postgres URLs', () => {
  const sanitized = sanitizeForLog({
    authorization: 'Bearer secret-token',
    'X-token': 'Bearer user-token',
    aadhaar: '999999990019',
    otp: '123456',
    nested: {
      clientSecret: 'abc',
      message: 'Failed connecting postgres://chip_app:supersecret@localhost:5432/chip'
    }
  });

  assert.equal(sanitized.authorization, '[REDACTED]');
  assert.equal(sanitized['X-token'], '[REDACTED]');
  assert.equal(sanitized.aadhaar, '[REDACTED]');
  assert.equal(sanitized.otp, '[REDACTED]');
  assert.equal(sanitized.nested.clientSecret, '[REDACTED]');
  assert.equal(
    sanitized.nested.message,
    'Failed connecting postgres://chip_app:[REDACTED]@localhost:5432/chip'
  );
});

test('checkDatabaseHealth handles missing pool and simulated DB errors safely', async () => {
  const missing = await checkDatabaseHealth(null);
  assert.deepEqual(missing, {
    connected: false,
    configured: false,
    reason: 'PostgreSQL connection string is not configured in .env.'
  });

  const failingPool = {
    async query() {
      const err = new Error('password authentication failed for postgres://user:pass@localhost/chip');
      err.code = '28P01';
      throw err;
    }
  };
  const failed = await checkDatabaseHealth(failingPool);
  assert.equal(failed.connected, false);
  assert.equal(failed.configured, true);
  assert.equal(failed.reason, 'PostgreSQL connection failed (28P01).');
});

test('001_m1_foundation.sql exists and runMigrations tracks applied files transactionally', async () => {
  const files = await fs.readdir(MIGRATIONS_DIR);
  assert.ok(files.includes('001_m1_foundation.sql'));
  const sqlContent = await fs.readFile(path.join(MIGRATIONS_DIR, '001_m1_foundation.sql'), 'utf8');
  assert.match(sqlContent, /CREATE TABLE IF NOT EXISTS guardians/);
  assert.match(sqlContent, /CREATE TABLE IF NOT EXISTS children/);
  assert.match(sqlContent, /CREATE TABLE IF NOT EXISTS guardian_child_links/);
  assert.match(sqlContent, /CREATE TABLE IF NOT EXISTS consent_records/);
  assert.match(sqlContent, /CREATE TABLE IF NOT EXISTS abdm_transactions/);

  const queries = [];
  const mockPool = {
    async query(sql) {
      queries.push(sql.trim().split('\n')[0]);
      if (sql.includes('SELECT version FROM schema_migrations')) {
        return { rows: [] };
      }
      return { rows: [] };
    },
    async connect() {
      return {
        async query(sql) {
          queries.push(sql.trim().split('\n')[0]);
          return { rows: [] };
        },
        release() {}
      };
    }
  };

  const summary = await runMigrations(mockPool);
  assert.deepEqual(summary.appliedNow, [
    '001_m1_foundation.sql',
    '002_m2_hip_records.sql',
    '003_m3_hiu_consent.sql',
    '004_m4_hpr_hfr.sql',
    '005_security_and_reliability.sql',
    '006_priority1_reliability_security.sql',
    '007_priority2_retention_audit.sql',
    '008_edit1_child_identity_model.sql'
  ]);
  assert.ok(queries.some((q) => q === 'BEGIN'));
  assert.ok(queries.some((q) => q === 'COMMIT'));
});

test('Express endpoints expose health, DB status, M1 capabilities, and OpenAPI spec', async () => {
  const config = buildConfig({
    NODE_ENV: 'test',
    ABDM_INTEGRATOR_TYPE: 'unconfirmed',
    ABDM_CHILD_ABHA_ENABLED: 'true',
    ABDM_BENEFIT_NAME: ''
  });

  const mockPool = {
    async query() {
      return { rows: [{ ok: 1, database_name: 'chip', db_user: 'chip_app' }] };
    }
  };

  const app = createApp({ config, dbPool: mockPool });
  await withServer(app, async (baseUrl) => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthBody = await healthRes.json();
    assert.equal(healthBody.status, 'ok');
    assert.equal(healthBody.service, 'chip-backend');

    const dbRes = await fetch(`${baseUrl}/api/health/db`);
    assert.equal(dbRes.status, 200);
    const dbBody = await dbRes.json();
    assert.equal(dbBody.status, 'connected');
    assert.equal(dbBody.database, 'chip');

    const capRes = await fetch(`${baseUrl}/api/m1/capabilities`);
    assert.equal(capRes.status, 200);
    const capBody = await capRes.json();
    assert.equal(capBody.identityStrategy, 'parent_managed_child_primary');
    assert.equal(capBody.childAbhaEnabled, false);
    assert.equal(capBody.consentWordingsFinalized, false);
    assert.equal(capBody.operations.childAbhaCreation, 'disabled_pending_nha_approval');

    const specRes = await fetch(`${baseUrl}/api-docs.json`);
    assert.equal(specRes.status, 200);
    const specBody = await specRes.json();
    assert.equal(specBody.openapi, '3.0.3');
    assert.ok(specBody.paths['/api/health']);
  });
});

test('GET /api/health/db returns 503 when PostgreSQL is unconfigured', async () => {
  const app = createApp({ config: buildConfig({ NODE_ENV: 'test' }), dbPool: null });
  await withServer(app, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/health/db`);
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.status, 'unavailable');
    assert.equal(body.configured, false);
  });
});
