import { Pool } from 'pg';

/**
 * Creates a PostgreSQL connection pool when DATABASE_URL is configured.
 * Returns null instead of crashing startup when the local DB is not yet provisioned.
 */
export function createDbPool(config) {
  if (!config?.databaseConfigured || !config.databaseUrl) {
    return null;
  }

  return new Pool({
    connectionString: config.databaseUrl,
    ssl: config.pgSsl ? { rejectUnauthorized: false } : false,
    connectionTimeoutMillis: 3000,
    idleTimeoutMillis: 10000,
    max: 10
  });
}

/**
 * Checks live PostgreSQL connectivity safely without exposing secrets or credentials.
 */
export async function checkDatabaseHealth(pool) {
  if (!pool) {
    return {
      connected: false,
      configured: false,
      reason: 'PostgreSQL connection string is not configured in .env.'
    };
  }

  try {
    const result = await pool.query(
      'SELECT 1 AS ok, current_database() AS database_name, current_user AS db_user'
    );
    const row = result.rows[0] || {};
    return {
      connected: true,
      configured: true,
      database: row.database_name || 'chip',
      user: row.db_user || null
    };
  } catch (err) {
    return {
      connected: false,
      configured: true,
      reason: err?.code ? `PostgreSQL connection failed (${err.code}).` : 'PostgreSQL connection failed.'
    };
  }
}
