import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import { parseMasterKey } from '../utils/keyVault.js';

const ALLOWED_INTEGRATOR_TYPES = new Set(['unconfirmed', 'private', 'government']);
const PLACEHOLDER_SECRETS = new Set([
  '',
  'CHANGE_ME_LOCAL_DB_PASSWORD',
  'YOUR_SANDBOX_CLIENT_ID',
  'YOUR_SANDBOX_CLIENT_SECRET',
  'YOUR_SANDBOX_HIP_ID',
  'YOUR_SANDBOX_HFR_ID',
  'YOUR_SANDBOX_HIU_ID',
  'YOUR_SANDBOX_BRIDGE_ID'
]);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');

/**
 * Loads `.env` from the repository root without overwriting already-set env vars.
 */
export function loadRootEnv(envPath = path.join(REPO_ROOT, '.env')) {
  dotenv.config({ path: envPath, quiet: true });
}

/**
 * Parses and validates runtime configuration from environment variables.
 */
export function buildConfig(env = process.env) {
  const port = Number.parseInt(env.PORT || '4000', 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid PORT value: "${env.PORT}"`);
  }

  const integratorType = (env.ABDM_INTEGRATOR_TYPE || 'unconfirmed').trim().toLowerCase();
  if (!ALLOWED_INTEGRATOR_TYPES.has(integratorType)) {
    throw new Error(
      `Invalid ABDM_INTEGRATOR_TYPE "${env.ABDM_INTEGRATOR_TYPE}". Expected: unconfirmed, private, or government.`
    );
  }

  const certCacheTtlMs = Number.parseInt(env.ABDM_CERT_CACHE_TTL_MS || '3600000', 10);
  if (!Number.isInteger(certCacheTtlMs) || certCacheTtlMs < 1000) {
    throw new Error(`Invalid ABDM_CERT_CACHE_TTL_MS value: "${env.ABDM_CERT_CACHE_TTL_MS}"`);
  }

  const rawDatabaseUrl = (env.DATABASE_URL || '').trim();
  const hasPlaceholderPassword = rawDatabaseUrl.includes('CHANGE_ME_LOCAL_DB_PASSWORD');

  const nodeEnv = (env.NODE_ENV || 'development').trim();
  const abdmClientId = (env.ABDM_CLIENT_ID || '').trim();
  const abdmClientSecret = (env.ABDM_CLIENT_SECRET || '').trim();

  const rawKeyEnc = (env.CHIP_KEY_ENCRYPTION_KEY || '').trim();
  const keyEncryptionPlaceholder = PLACEHOLDER_SECRETS.has(rawKeyEnc);
  const parsedKeyEnc = rawKeyEnc && !keyEncryptionPlaceholder ? parseMasterKey(rawKeyEnc) : null;
  const keyEncryptionKeyInvalid = Boolean(rawKeyEnc) && !keyEncryptionPlaceholder && !parsedKeyEnc;
  // In non-production local dev/test when unset, derive a stable workspace-local 32-byte key so pending
  // dev transactions survive local restarts without hardcoding secrets. Never mask invalid keys or run in production.
  const keyEncryptionKey = keyEncryptionKeyInvalid
    ? null
    : parsedKeyEnc ||
      (nodeEnv !== 'production'
        ? crypto.createHash('sha256').update(`chip-local-dev-${REPO_ROOT}`).digest()
        : null);

  const isNodeTestRunner = Boolean(env.NODE_TEST_CONTEXT);
  const operatorAuthEnabled =
    env.CHIP_OPERATOR_AUTH_ENABLED !== undefined && env.CHIP_OPERATOR_AUTH_ENABLED !== ''
      ? String(env.CHIP_OPERATOR_AUTH_ENABLED).toLowerCase() === 'true'
      : nodeEnv !== 'test' && !isNodeTestRunner;

  const dataPushTimeoutMs = Math.max(
    500,
    Number.parseInt(env.ABDM_DATA_PUSH_TIMEOUT_MS || '15000', 10) || 15000
  );

  const integrationMode = (env.ABDM_INTEGRATION_MODE || 'local').trim().toLowerCase();
  const requirePublicHttps =
    String(env.ABDM_REQUIRE_PUBLIC_HTTPS || 'false').toLowerCase() === 'true' ||
    nodeEnv === 'production' ||
    integrationMode === 'integration' ||
    integrationMode === 'external';

  return {
    nodeEnv,
    integrationMode,
    port,
    frontendOrigin: (env.FRONTEND_ORIGIN || 'http://localhost:5173').trim(),
    databaseUrl: rawDatabaseUrl,
    databaseConfigured: Boolean(rawDatabaseUrl) && !hasPlaceholderPassword,
    pgSsl: String(env.PG_SSL || 'false').toLowerCase() === 'true',
    requirePublicHttps,
    keyEncryptionKey,
    keyEncryptionKeyConfigured: Boolean(parsedKeyEnc),
    keyEncryptionKeyInvalid,
    operatorAuthEnabled,
    operatorSessionSecret: (env.CHIP_OPERATOR_SESSION_SECRET || '').trim(),
    abdm: {
      env: (env.ABDM_ENV || 'sandbox').trim(),
      gatewayBaseUrl: (env.ABDM_GATEWAY_BASE_URL || 'https://dev.abdm.gov.in').trim(),
      abhaBaseUrl: (env.ABDM_ABHA_BASE_URL || 'https://abhasbx.abdm.gov.in').trim(),
      cmId: (env.ABDM_CM_ID || 'sbx').trim(),
      clientId: abdmClientId,
      clientSecret: abdmClientSecret,
      credentialsConfigured:
        Boolean(abdmClientId) &&
        Boolean(abdmClientSecret) &&
        !PLACEHOLDER_SECRETS.has(abdmClientId) &&
        !PLACEHOLDER_SECRETS.has(abdmClientSecret),
      certCacheTtlMs,
      dataPushTimeoutMs,
      callbackJwtPublicKey: (env.ABDM_CALLBACK_JWT_PUBLIC_KEY || '').trim(),
      callbackJwksUrl: (env.ABDM_CALLBACK_JWKS_URL || '').trim(),
      callbackJwtIssuer: (env.ABDM_CALLBACK_JWT_ISSUER || '').trim(),
      callbackJwtAudience: (env.ABDM_CALLBACK_JWT_AUDIENCE || '').trim(),
      integratorType,
      childAbhaEnabled: String(env.ABDM_CHILD_ABHA_ENABLED || 'false').toLowerCase() === 'true',
      benefitName: (env.ABDM_BENEFIT_NAME || '').trim(),
      hipId: (env.ABDM_HIP_ID || '').trim(),
      hipName: (env.ABDM_HIP_NAME || 'CHIP Child Health Sandbox Clinic').trim(),
      hfrId: (env.ABDM_HFR_ID || '').trim(),
      bridgeCallbackUrl: (env.ABDM_BRIDGE_CALLBACK_URL || '').trim(),
      hipConfigured:
        Boolean((env.ABDM_HIP_ID || '').trim()) &&
        !PLACEHOLDER_SECRETS.has((env.ABDM_HIP_ID || '').trim()),
      allowUnverifiedGuardianLinking:
        String(env.ABDM_ALLOW_UNVERIFIED_GUARDIAN_LINKING || 'false').toLowerCase() === 'true',
      hiuId: (env.ABDM_HIU_ID || '').trim(),
      hiuName: (env.ABDM_HIU_NAME || 'CHIP Child Health HIU').trim(),
      hiuDataPushUrl: (env.ABDM_HIU_DATA_PUSH_URL || `http://localhost:${port}/api/m3/data-push`).trim(),
      hiuConfigured:
        Boolean((env.ABDM_HIU_ID || '').trim()) &&
        !PLACEHOLDER_SECRETS.has((env.ABDM_HIU_ID || '').trim()),
      nhprBaseUrl: (env.ABDM_NHPR_BASE_URL || 'https://apihspsbx.abdm.gov.in/v4/int').trim(),
      bridgeId: (env.ABDM_BRIDGE_ID || '').trim(),
      bridgeConfigured:
        Boolean((env.ABDM_BRIDGE_ID || '').trim()) &&
        !PLACEHOLDER_SECRETS.has((env.ABDM_BRIDGE_ID || '').trim())
    }
  };
}
