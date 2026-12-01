import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildConfig, loadRootEnv } from '../config/env.js';
import { createDbPool } from './pool.js';
import { createHiuRepository } from '../services/m3/hiuRepository.js';

/**
 * CLI runner for idempotent M3 data retention cleanup (safe for cron / manual local execution).
 * Never prints patient identifiers, secrets, or clinical payloads.
 */
async function main() {
  loadRootEnv();
  const config = buildConfig();
  if (!config.databaseConfigured) {
    console.error('Database is not configured. Check DATABASE_URL in .env.');
    process.exitCode = 1;
    return;
  }

  const pool = createDbPool(config);
  const hiuRepo = createHiuRepository(pool);
  try {
    const summary = await hiuRepo.cleanupExpiredData();
    console.log(JSON.stringify({ status: 'completed', ...summary }, null, 2));
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(JSON.stringify({ status: 'failed', error: err.message }));
    process.exit(1);
  });
}
