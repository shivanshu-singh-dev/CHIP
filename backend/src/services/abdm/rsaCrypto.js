import crypto from 'node:crypto';

const ABHA_NUMBER_DASHED_RE = /^\d{2}-\d{4}-\d{4}-\d{4}$/;
const AADHAAR_RE = /^\d{12}$/;
const MOBILE_RE = /^(?:\+91|0)?([1-9]\d{9})$/;
const OTP_RE = /^\d{6}$/;

/**
 * Converts a bare base64 DER public key string from ABDM into PEM format.
 * Passes through keys that already carry PEM armour.
 */
export function toPemPublicKey(rawPublicKey) {
  if (typeof rawPublicKey !== 'string' || !rawPublicKey.trim()) {
    throw new Error('ABDM public certificate key is empty.');
  }

  const trimmed = rawPublicKey.trim();
  if (trimmed.includes('-----BEGIN PUBLIC KEY-----')) {
    return trimmed;
  }

  const cleanBase64 = trimmed.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/=]+$/.test(cleanBase64)) {
    throw new Error('ABDM public certificate key is not valid base64.');
  }

  const wrapped = cleanBase64.match(/.{1,64}/g)?.join('\n') || cleanBase64;
  return `-----BEGIN PUBLIC KEY-----\n${wrapped}\n-----END PUBLIC KEY-----`;
}

/**
 * Translates ABDM's published `encryptionAlgorithm` string into Node crypto options.
 * Never falls back silently to an unrecognised default.
 */
export function resolveEncryptionPadding(encryptionAlgorithm) {
  if (typeof encryptionAlgorithm !== 'string' || !encryptionAlgorithm.trim()) {
    throw new Error('ABDM certificate encryptionAlgorithm is missing.');
  }

  switch (encryptionAlgorithm.trim()) {
    case 'RSA/ECB/OAEPWithSHA-1AndMGF1Padding':
      return {
        padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
        oaepHash: 'sha1'
      };
    case 'RSA/ECB/OAEPWithSHA-256AndMGF1Padding':
      return {
        padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
        oaepHash: 'sha256'
      };
    case 'RSA/ECB/PKCS1Padding':
      return {
        padding: crypto.constants.RSA_PKCS1_PADDING
      };
    default:
      throw new Error(`Unsupported ABDM encryptionAlgorithm: "${encryptionAlgorithm}"`);
  }
}

/**
 * Validates and formats plaintext identifiers into exact ABDM M1 shapes before RSA encryption.
 * Notably preserves dashes on 14-digit ABHA numbers (NN-NNNN-NNNN-NNNN).
 */
export function formatPlaintextIdentifier(type, value) {
  if (typeof value !== 'string') {
    throw new Error(`Identifier for "${type}" must be a string.`);
  }
  const trimmed = value.trim();

  switch (type) {
    case 'abhaNumber':
      if (!ABHA_NUMBER_DASHED_RE.test(trimmed)) {
        throw new Error('ABHA number must retain dashes in NN-NNNN-NNNN-NNNN format.');
      }
      return trimmed;

    case 'aadhaar':
      if (!AADHAAR_RE.test(trimmed)) {
        throw new Error('Aadhaar number must be exactly 12 digits with no spaces.');
      }
      return trimmed;

    case 'mobile': {
      const match = MOBILE_RE.exec(trimmed);
      if (!match) {
        throw new Error('Mobile number must be 10 digits starting with 1-9 (optional +91 or 0 prefix).');
      }
      return trimmed;
    }

    case 'otp':
      if (!OTP_RE.test(trimmed)) {
        throw new Error('OTP value must be exactly 6 digits.');
      }
      return trimmed;

    case 'email':
    case 'password':
    case 'index':
    case 'raw':
      if (!trimmed) {
        throw new Error(`Plaintext value for "${type}" cannot be empty.`);
      }
      return trimmed;

    default:
      throw new Error(`Unknown encryption identifier type: "${type}"`);
  }
}

/**
 * Encrypts a sensitive ABDM field locally inside the Node process using the published certificate.
 * Returns standard Base64 ciphertext without logging or transmitting plaintext elsewhere.
 */
export function encryptSensitiveField({ value, type = 'raw', publicKey, encryptionAlgorithm }) {
  const plaintext = formatPlaintextIdentifier(type, value);
  const pemKey = toPemPublicKey(publicKey);
  const paddingOptions = resolveEncryptionPadding(encryptionAlgorithm);

  const encryptedBuffer = crypto.publicEncrypt(
    {
      key: pemKey,
      ...paddingOptions
    },
    Buffer.from(plaintext, 'utf8')
  );

  return encryptedBuffer.toString('base64');
}
