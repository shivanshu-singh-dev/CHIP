import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildConfig, loadRootEnv } from '../config/env.js';
import { checkDatabaseHealth, createDbPool } from './pool.js';

const EXPECTED_M1_TABLES = [
  'schema_migrations',
  'guardians',
  'children',
  'guardian_child_links',
  'consent_records',
  'abdm_transactions',
  'care_contexts',
  'health_records',
  'hip_link_tokens',
  'hip_link_requests',
  'hip_consents',
  'hip_data_requests',
  'abdm_callback_deliveries',
  'hiu_consent_requests',
  'hiu_consent_artefacts',
  'hiu_data_requests',
  'hiu_received_records',
  'hpr_auth_sessions',
  'hpr_professionals',
  'hfr_facilities',
  'professional_facility_links',
  'facility_bridge_links',
  'chip_operators',
  'abdm_outbound_notifications',
  'retention_cleanup_runs',
  'identity_remediation_audit'
];

/**
 * Inspects PostgreSQL connection and M1 table presence without printing credentials.
 */
export async function inspectDatabase(pool) {
  const health = await checkDatabaseHealth(pool);
  if (!health.connected) {
    return { ...health, tables: [] };
  }

  const res = await pool.query(
    `SELECT tablename
     FROM pg_tables
     WHERE schemaname = 'public'
       AND tablename = ANY($1::text[])
     ORDER BY tablename`,
    [EXPECTED_M1_TABLES]
  );

  const presentTables = res.rows.map((row) => row.tablename);
  const missingTables = EXPECTED_M1_TABLES.filter((t) => !presentTables.includes(t));

  return {
    ...health,
    presentTables,
    missingTables
  };
}

async function main() {
  loadRootEnv();
  const config = buildConfig();
  const pool = createDbPool(config);

  try {
    const report = await inspectDatabase(pool);
    console.log(JSON.stringify(report, null, 2));
    if (!report.connected) {
      process.exitCode = 1;
    }
  } finally {
    if (pool) {
      await pool.end();
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
