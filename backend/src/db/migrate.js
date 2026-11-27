import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildConfig, loadRootEnv } from '../config/env.js';
import { createDbPool } from './pool.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const MIGRATIONS_DIR = path.join(__dirname, 'migrations');

/**
 * Applies SQL migrations in lexicographical order inside per-file transactions.
 */
export async function runMigrations(pool, migrationsDir = MIGRATIONS_DIR) {
  if (!pool) {
    throw new Error('PostgreSQL is not configured. Copy .env.example to .env and configure DATABASE_URL.');
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version VARCHAR(255) PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const files = (await fs.readdir(migrationsDir))
    .filter((name) => name.endsWith('.sql'))
    .sort();

  const existing = await pool.query('SELECT version FROM schema_migrations');
  const appliedSet = new Set(existing.rows.map((row) => row.version));

  const appliedNow = [];
  for (const file of files) {
    if (appliedSet.has(file)) {
      continue;
    }

    const sql = await fs.readFile(path.join(migrationsDir, file), 'utf8');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [file]);
      await client.query('COMMIT');
      appliedNow.push(file);
    } catch (error) {
      await client.query('ROLLBACK');
      throw new Error(`Migration ${file} failed: ${error.message}`);
    } finally {
      client.release();
    }
  }

  return {
    totalFiles: files.length,
    alreadyApplied: appliedSet.size,
    appliedNow
  };
}

async function main() {
  loadRootEnv();
  const config = buildConfig();
  const pool = createDbPool(config);

  try {
    const summary = await runMigrations(pool);
    console.log(JSON.stringify({ status: 'ok', ...summary }));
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
