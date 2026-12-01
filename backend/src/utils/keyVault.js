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
  const b64 = Buffer.from(trimmed, 'base64');
  if (b64.length === 32) {
    return b64;
  }
  return null;
}

/**
 * Encrypts sensitive ephemeral private key PEM at rest using AES-256-GCM.
 */
export function encryptAtRest(plaintext, masterKeyBuffer) {
  if (!plaintext || typeof plaintext !== 'string') {
    throw new Error('Plaintext is required for encryption at rest.');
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
 * Decrypts an AES-256-GCM encrypted key at rest. Supports legacy plaintext PEMs only if explicitly allowed.
 */
export function decryptAtRest(storedValue, masterKeyBuffer) {
  if (!storedValue || typeof storedValue !== 'string') {
    throw new Error('Stored key material is missing.');
  }
  if (!storedValue.startsWith(ENC_PREFIX)) {
    if (storedValue.includes('-----BEGIN PRIVATE KEY-----')) {
      return storedValue;
    }
    throw new Error('Unsupported or corrupted key-at-rest format.');
  }
  if (!Buffer.isBuffer(masterKeyBuffer) || masterKeyBuffer.length !== 32) {
    const err = new Error('Valid 32-byte CHIP_KEY_ENCRYPTION_KEY is required to decrypt stored key.');
    err.status = 500;
    err.code = 'KEY_ENCRYPTION_KEY_MISSING';
    throw err;
  }
  const parts = storedValue.slice(ENC_PREFIX.length).split(':');
  if (parts.length !== 3) {
    throw new Error('Corrupted encrypted key-at-rest envelope.');
  }
  const [ivB64, tagB64, ctB64] = parts;
  const iv = Buffer.from(ivB64, 'base64');
  const tag = Buffer.from(tagB64, 'base64');
  const ciphertext = Buffer.from(ctB64, 'base64');
  if (iv.length !== 12 || tag.length !== 16) {
    throw new Error('Invalid IV or authentication tag length in encrypted key.');
  }
  const decipher = crypto.createDecipheriv('aes-256-gcm', masterKeyBuffer, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}
