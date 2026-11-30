import crypto from 'node:crypto';

export function wrapNhprPublicKeyPem(certOrKey) {
  const trimmed = String(certOrKey || '').trim();
  if (!trimmed) {
    throw new Error('HPR public certificate/key is empty.');
  }
  if (trimmed.includes('-----BEGIN')) {
    return trimmed;
  }
  const lines = trimmed.match(/.{1,64}/g) || [trimmed];
  return `-----BEGIN PUBLIC KEY-----\n${lines.join('\n')}\n-----END PUBLIC KEY-----`;
}

/**
 * Encrypts sensitive M4 fields (mobile, password) using RSA/ECB/PKCS1Padding as specified by NHPR /v4/int.
 */
export function encryptNhprPkcs1({ plaintext, publicKeyOrCert }) {
  if (plaintext === undefined || plaintext === null || plaintext === '') {
    throw new Error('Plaintext value is required for NHPR PKCS1 encryption.');
  }
  const pem = wrapNhprPublicKeyPem(publicKeyOrCert);
  const encrypted = crypto.publicEncrypt(
    {
      key: pem,
      padding: crypto.constants.RSA_PKCS1_PADDING
    },
    Buffer.from(String(plaintext), 'utf8')
  );
  return encrypted.toString('base64');
}

export function normalizeHpid(hprIdNumber) {
  return String(hprIdNumber || '').replace(/\D/g, '');
}

export function isValidHpid(hprIdNumber) {
  return /^\d{14}$/.test(normalizeHpid(hprIdNumber));
}

export function isValidFacilityId(facilityId) {
  return /^IN[A-Z0-9]{10}$/i.test(String(facilityId || '').trim());
}

export function isValidBridgeHipName(hipName) {
  const val = String(hipName || '').trim();
  return val.length >= 1 && val.length <= 15 && /^[A-Za-z0-9 ]+$/.test(val);
}
