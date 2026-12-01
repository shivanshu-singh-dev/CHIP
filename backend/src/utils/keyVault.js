import crypto from 'node:crypto';

const ENC_PREFIX = 'enc:v1:';

/**
 * Parses a 32-byte master encryption key from 64-char hex or base64.
 */
export function parseMasterKey(rawKey) {
  if (!rawKey || typeof rawKey !== 'string') {
    return null;
  }
  const trimmed = rawKey.trim();
  if (/^[0-9a-f]{64}$/i.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }
  if (/^[A-Za-z0-9+/=]{43,44}$/.test(trimmed)) {
    const b64 = Buffer.from(trimmed, 'base64');
    if (b64.length === 32) {
      return b64;
    }
  }
  return null;
}

/**
 * Encrypts sensitive ephemeral private key PEM at rest using AES-256-GCM.
 */
export function encryptAtRest(plaintext, masterKeyBuffer) {
  if (!plaintext || typeof plaintext !== 'string') {
    const err = new Error('Plaintext is required for encryption at rest.');
    err.status = 400;
    err.code = 'KEY_PLAINTEXT_REQUIRED';
    throw err;
  }
  if (!Buffer.isBuffer(masterKeyBuffer) || masterKeyBuffer.length !== 32) {
    const err = new Error('Valid 32-byte CHIP_KEY_ENCRYPTION_KEY is required to protect ephemeral keys at rest.');
    err.status = 500;
    err.code = 'KEY_ENCRYPTION_KEY_MISSING';
    throw err;
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', masterKeyBuffer, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${ciphertext.toString('base64')}`;
}

/**
 * Decrypts an AES-256-GCM encrypted key at rest.
 * Rejects erased keys, unsupported envelopes, tampered tags, or invalid master keys.
 */
export function decryptAtRest(storedValue, masterKeyBuffer) {
  if (!storedValue || typeof storedValue !== 'string') {
    const err = new Error('Stored key material is missing.');
    err.status = 409;
    err.code = 'KEY_MATERIAL_MISSING';
    throw err;
  }
  if (storedValue === '[ERASED]') {
    const err = new Error('Ephemeral private key has already been erased.');
    err.status = 409;
    err.code = 'KEY_ALREADY_ERASED';
    throw err;
  }
  if (!storedValue.startsWith(ENC_PREFIX)) {
    if (storedValue.includes('-----BEGIN PRIVATE KEY-----')) {
      return storedValue;
    }
    const err = new Error('Unsupported or corrupted key-at-rest format.');
    err.status = 500;
    err.code = 'KEY_FORMAT_INVALID';
    throw err;
  }
  if (!Buffer.isBuffer(masterKeyBuffer) || masterKeyBuffer.length !== 32) {
    const err = new Error('Valid 32-byte CHIP_KEY_ENCRYPTION_KEY is required to decrypt stored key.');
    err.status = 500;
    err.code = 'KEY_ENCRYPTION_KEY_MISSING';
    throw err;
  }
  const parts = storedValue.slice(ENC_PREFIX.length).split(':');
  if (parts.length !== 3) {
    const err = new Error('Corrupted encrypted key-at-rest envelope.');
    err.status = 500;
    err.code = 'KEY_DECRYPTION_FAILED';
    throw err;
  }
  const [ivB64, tagB64, ctB64] = parts;
  const iv = Buffer.from(ivB64, 'base64');
  const tag = Buffer.from(tagB64, 'base64');
  const ciphertext = Buffer.from(ctB64, 'base64');
  if (iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) {
    const err = new Error('Invalid IV or authentication tag length in encrypted key.');
    err.status = 500;
    err.code = 'KEY_DECRYPTION_FAILED';
    throw err;
  }
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', masterKeyBuffer, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    const err = new Error('Failed to decrypt ephemeral key at rest (invalid key or tampered ciphertext).');
    err.status = 500;
    err.code = 'KEY_DECRYPTION_FAILED';
    throw err;
  }
}

/**
 * Safely encrypts any legacy plaintext PEM ephemeral keys in `hiu_data_requests`
 * inside a transaction without deleting or overwriting pending transactions.
 */
export async function migratePlaintextEphemeralKeys({ dbPool, masterKeyBuffer }) {
  if (!dbPool) {
    throw new Error('PostgreSQL pool is required for key migration.');
  }
  if (!Buffer.isBuffer(masterKeyBuffer) || masterKeyBuffer.length !== 32) {
    const err = new Error('Valid 32-byte CHIP_KEY_ENCRYPTION_KEY is required for key migration.');
    err.code = 'KEY_ENCRYPTION_KEY_MISSING';
    throw err;
  }

  const client = await dbPool.connect();
  let migrated = 0;
  try {
    await client.query('BEGIN');
    const res = await client.query(
      `SELECT id, ephemeral_private_key_pem
       FROM hiu_data_requests
       WHERE ephemeral_private_key_pem IS NOT NULL
         AND ephemeral_private_key_pem <> '[ERASED]'
         AND ephemeral_private_key_pem NOT LIKE 'enc:v1:%'
       FOR UPDATE`
    );

    for (const row of res.rows) {
      if (!row.ephemeral_private_key_pem.includes('-----BEGIN PRIVATE KEY-----')) {
        continue;
      }
      const encrypted = encryptAtRest(row.ephemeral_private_key_pem, masterKeyBuffer);
      await client.query(
        `UPDATE hiu_data_requests
         SET ephemeral_private_key_pem = $2,
             updated_at = NOW()
         WHERE id = $1`,
        [row.id, encrypted]
      );
      migrated += 1;
    }

    await client.query('COMMIT');
    return { scanned: res.rows.length, migrated };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
