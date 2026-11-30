import crypto from 'node:crypto';

// ASN.1 SPKI DER prefix for raw 32-byte X25519 public key (RFC 8410)
const X25519_SPKI_PREFIX = Buffer.from('302a300506032b656e032100', 'hex');

function parseX25519PublicKey(keyValueBase64) {
  const buf = Buffer.from(keyValueBase64, 'base64');
  if (buf.length === 32) {
    return crypto.createPublicKey({
      key: Buffer.concat([X25519_SPKI_PREFIX, buf]),
      format: 'der',
      type: 'spki'
    });
  }
  return crypto.createPublicKey({
    key: buf,
    format: 'der',
    type: 'spki'
  });
}

function decodeNonce32(nonceInput) {
  const b64 = Buffer.from(String(nonceInput || ''), 'base64');
  if (b64.length === 32) {
    return b64;
  }
  // Fallback for non-base64 test nonces: derive deterministic 32-byte buffer
  return crypto.createHash('sha256').update(String(nonceInput || '')).digest();
}

function xorBuffers(a, b) {
  const out = Buffer.alloc(Math.min(a.length, b.length));
  for (let i = 0; i < out.length; i += 1) {
    out[i] = a[i] ^ b[i];
  }
  return out;
}

/**
 * Generates an ephemeral X25519 key pair and 32-byte nonce for testing or HIU simulation.
 */
export function generateEphemeralKeyMaterial() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
  const spkiDer = publicKey.export({ format: 'der', type: 'spki' });
  const rawPublic = spkiDer.subarray(X25519_SPKI_PREFIX.length);
  const nonce = crypto.randomBytes(32);

  return {
    privateKey,
    publicKeyBase64: rawPublic.toString('base64'),
    spkiPublicKeyBase64: spkiDer.toString('base64'),
    nonceBase64: nonce.toString('base64')
  };
}

/**
 * Encrypts a FHIR JSON bundle using ABDM ECDH (Curve25519/X25519) + HKDF-SHA256 + AES-256-GCM.
 */
export function encryptHealthInformation({ plaintext, hiuPublicKeyBase64, hiuNonceBase64, expiry }) {
  const hiuPublicKey = parseX25519PublicKey(hiuPublicKeyBase64);
  const randU = decodeNonce32(hiuNonceBase64);

  const { publicKey: hipPublicKey, privateKey: hipPrivateKey } = crypto.generateKeyPairSync('x25519');
  const randP = crypto.randomBytes(32);

  const sharedSecret = crypto.diffieHellman({
    privateKey: hipPrivateKey,
    publicKey: hiuPublicKey
  });

  const xored = xorBuffers(randP, randU);
  const salt = xored.subarray(0, 20);
  const iv = xored.subarray(20, 32);

  const sessionKey = Buffer.from(
    crypto.hkdfSync('sha256', sharedSecret, salt, Buffer.alloc(0), 32)
  );

  const cipher = crypto.createCipheriv('aes-256-gcm', sessionKey, iv);
  const inputBuf = Buffer.isBuffer(plaintext) ? plaintext : Buffer.from(String(plaintext), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(inputBuf), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const encryptedBase64 = Buffer.concat([ciphertext, authTag]).toString('base64');

  const checksum = crypto.createHash('md5').update(inputBuf).digest('hex');
  const hipSpkiDer = hipPublicKey.export({ format: 'der', type: 'spki' });
  const hipRawPub = hipSpkiDer.subarray(X25519_SPKI_PREFIX.length);

  return {
    encryptedContent: encryptedBase64,
    checksum,
    keyMaterial: {
      cryptoAlg: 'ECDH',
      curve: 'Curve25519',
      dhPublicKey: {
        expiry: expiry || new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        parameters: 'Curve25519/32byte random key',
        keyValue: hipRawPub.toString('base64')
      },
      nonce: randP.toString('base64')
    }
  };
}

/**
 * Decrypts an ABDM encrypted payload (used in unit tests to verify round-trip compatibility).
 */
export function decryptHealthInformation({
  encryptedContentBase64,
  hiuPrivateKey,
  hipPublicKeyBase64,
  hiuNonceBase64,
  hipNonceBase64
}) {
  const hipPublicKey = parseX25519PublicKey(hipPublicKeyBase64);
  const randU = decodeNonce32(hiuNonceBase64);
  const randP = decodeNonce32(hipNonceBase64);

  const sharedSecret = crypto.diffieHellman({
    privateKey: hiuPrivateKey,
    publicKey: hipPublicKey
  });

  const xored = xorBuffers(randP, randU);
  const salt = xored.subarray(0, 20);
  const iv = xored.subarray(20, 32);

  const sessionKey = Buffer.from(
    crypto.hkdfSync('sha256', sharedSecret, salt, Buffer.alloc(0), 32)
  );

  if (!encryptedContentBase64 || typeof encryptedContentBase64 !== 'string') {
    throw new Error('Encrypted payload must be a non-empty base64 string.');
  }
  const combined = Buffer.from(encryptedContentBase64, 'base64');
  if (combined.length < 16) {
    throw new Error('Invalid encrypted payload: shorter than 16-byte GCM authentication tag.');
  }
  const authTag = combined.subarray(combined.length - 16);
  const ciphertext = combined.subarray(0, combined.length - 16);

  const decipher = crypto.createDecipheriv('aes-256-gcm', sessionKey, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}
