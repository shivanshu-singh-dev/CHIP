import crypto from 'node:crypto';

const RESEND_COOLDOWN_MS = 60_000;
const MAX_RESENDS = 2;
const TOKEN_EXPIRY_SKEW_MS = 30_000;

/**
 * Server-side store for M1 login/authentication flows and active user tokens (T-token, X-token, R-token).
 * Keeps all ABDM user tokens strictly on the backend.
 */
export function createUserSessionStore({ nowFn = () => Date.now() } = {}) {
  const sessions = new Map();

  function createAuthSession({ method, abdmTxnId, encryptedLoginId = null, maskedMessage = '' }) {
    const id = crypto.randomUUID();
    const now = nowFn();
    const session = {
      id,
      method,
      step: 'otp_sent',
      abdmTxnId,
      encryptedLoginId,
      maskedMessage,
      resendCount: 0,
      nextResendAtMs: now + RESEND_COOLDOWN_MS,
      tToken: null,
      accounts: [],
      xToken: null,
      xTokenExpiresAtMs: 0,
      refreshToken: null,
      refreshExpiresAtMs: 0,
      guardianId: null,
      abhaNumber: null,
      preferredAbhaAddress: null,
      createdAtMs: now,
      updatedAtMs: now
    };
    sessions.set(id, session);
    return session;
  }

  function getSession(id) {
    return sessions.get(id) || null;
  }

  function checkResendEligibility(session) {
    const now = nowFn();
    if (session.resendCount >= MAX_RESENDS) {
      return {
        allowed: false,
        httpStatus: 429,
        code: 'CHIP-OTP-RESEND-LIMIT',
        message: 'Maximum OTP resend attempts reached. Please try again after 30 mins'
      };
    }
    if (now < session.nextResendAtMs) {
      const waitSeconds = Math.ceil((session.nextResendAtMs - now) / 1000);
      return {
        allowed: false,
        httpStatus: 429,
        code: 'CHIP-OTP-RESEND-COOLDOWN',
        message: `Please wait ${waitSeconds} seconds before resending OTP.`,
        retryAfterSeconds: waitSeconds
      };
    }
    return { allowed: true };
  }

  function recordResend(session, maskedMessage = null) {
    const now = nowFn();
    session.resendCount += 1;
    session.nextResendAtMs = now + RESEND_COOLDOWN_MS;
    if (maskedMessage) {
      session.maskedMessage = maskedMessage;
    }
    session.updatedAtMs = now;
  }

  function setAccountSelection(session, { tToken, accounts = [], maskedMessage = '' }) {
    session.step = 'select_account';
    session.encryptedLoginId = null;
    session.tToken = tToken;
    session.accounts = accounts.map((acc) => ({
      ABHANumber: acc.ABHANumber || null,
      preferredAbhaAddress: acc.preferredAbhaAddress || null,
      name: acc.name || null,
      gender: acc.gender || null,
      dob: acc.dob || null,
      kycVerified: Boolean(acc.kycVerified),
      status: acc.status || null
    }));
    if (maskedMessage) {
      session.maskedMessage = maskedMessage;
    }
    session.updatedAtMs = nowFn();
  }

  function setAuthenticatedTokens(
    session,
    {
      token,
      expiresIn = 1800,
      refreshToken = null,
      refreshExpiresIn = 1296000,
      guardianId = null,
      abhaNumber = null,
      preferredAbhaAddress = null
    }
  ) {
    const now = nowFn();
    session.step = 'authenticated';
    session.encryptedLoginId = null;
    session.tToken = null;
    session.xToken = token;
    session.xTokenExpiresAtMs = now + (Number(expiresIn) > 0 ? Number(expiresIn) * 1000 : 1800_000);
    if (refreshToken) {
      session.refreshToken = refreshToken;
      session.refreshExpiresAtMs =
        now + (Number(refreshExpiresIn) > 0 ? Number(refreshExpiresIn) * 1000 : 1296000_000);
    }
    if (guardianId) {
      session.guardianId = guardianId;
    }
    if (abhaNumber) {
      session.abhaNumber = abhaNumber;
    }
    if (preferredAbhaAddress) {
      session.preferredAbhaAddress = preferredAbhaAddress;
    }
    session.updatedAtMs = now;
  }

  function isXTokenUsable(session) {
    return Boolean(session?.xToken && nowFn() + TOKEN_EXPIRY_SKEW_MS < session.xTokenExpiresAtMs);
  }

  function toPublicSummary(session) {
    const now = nowFn();
    return {
      authSessionId: session.id,
      method: session.method,
      step: session.step,
      abdmTxnId: session.abdmTxnId,
      maskedMessage: session.maskedMessage,
      resendsRemaining: Math.max(0, MAX_RESENDS - session.resendCount),
      resendCooldownSeconds: Math.max(0, Math.ceil((session.nextResendAtMs - now) / 1000)),
      accounts: session.step === 'select_account' ? session.accounts : [],
      guardianId: session.guardianId,
      abhaNumber: session.abhaNumber,
      preferredAbhaAddress: session.preferredAbhaAddress,
      hasActiveUserToken: Boolean(session.xToken),
      tokenExpiresAt: session.xTokenExpiresAtMs
        ? new Date(session.xTokenExpiresAtMs).toISOString()
        : null
    };
  }

  return {
    createAuthSession,
    getSession,
    checkResendEligibility,
    recordResend,
    setAccountSelection,
    setAuthenticatedTokens,
    isXTokenUsable,
    toPublicSummary
  };
}
