import crypto from 'node:crypto';

const RESEND_COOLDOWN_MS = 60_000;
const MAX_RESENDS = 2;
const SESSION_TTL_MS = 60 * 60 * 1000; // 1 hour
const MAX_SESSIONS = 1000;

/**
 * In-memory server-side store for active M1 enrolment transactions and user tokens.
 * Never stores plaintext Aadhaar, OTPs, or raw DB secrets, and evicts expired/excess sessions.
 */
export function createEnrolmentSessionStore({
  nowFn = () => Date.now(),
  sessionTtlMs = SESSION_TTL_MS,
  maxSessions = MAX_SESSIONS
} = {}) {
  const sessions = new Map();

  function isExpired(session, now = nowFn()) {
    return now - session.updatedAtMs >= sessionTtlMs;
  }

  function pruneSessions(now = nowFn()) {
    for (const [id, s] of sessions) {
      if (isExpired(s, now)) {
        sessions.delete(id);
      }
    }
    while (sessions.size >= maxSessions) {
      const oldestKey = sessions.keys().next().value;
      if (!oldestKey) break;
      sessions.delete(oldestKey);
    }
  }

  function createSession({
    abdmTxnId,
    encryptedAadhaar = null,
    maskedMobileMessage = '',
    consentRecordId = null,
    integratorClassification = 'unconfirmed'
  }) {
    const now = nowFn();
    pruneSessions(now);
    const id = crypto.randomUUID();
    const session = {
      id,
      abdmTxnId,
      encryptedAadhaar,
      maskedMobileMessage,
      consentRecordId,
      integratorClassification,
      aadhaarResendCount: 0,
      aadhaarNextResendAtMs: now + RESEND_COOLDOWN_MS,
      mobileVerifyTxnId: null,
      mobileResendCount: 0,
      mobileNextResendAtMs: 0,
      guardianId: null,
      abhaNumber: null,
      preferredAbhaAddress: null,
      isNew: null,
      tokens: null,
      createdAtMs: now,
      updatedAtMs: now
    };
    sessions.set(id, session);
    return session;
  }

  function getSession(id) {
    const session = sessions.get(id);
    if (!session) return null;
    if (isExpired(session)) {
      sessions.delete(id);
      return null;
    }
    return session;
  }

  function checkResendEligibility(count, nextAllowedMs) {
    const now = nowFn();
    if (count >= MAX_RESENDS) {
      return {
        allowed: false,
        httpStatus: 429,
        code: 'CHIP-OTP-RESEND-LIMIT',
        message: 'Maximum OTP resend attempts reached. Please try again after 30 mins'
      };
    }
    if (now < nextAllowedMs) {
      const waitSeconds = Math.ceil((nextAllowedMs - now) / 1000);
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

  function checkAadhaarResendEligibility(session) {
    return checkResendEligibility(session.aadhaarResendCount, session.aadhaarNextResendAtMs);
  }

  function recordAadhaarResend(session, encryptedAadhaar = null) {
    const now = nowFn();
    session.aadhaarResendCount += 1;
    session.aadhaarNextResendAtMs = now + RESEND_COOLDOWN_MS;
    if (encryptedAadhaar) {
      session.encryptedAadhaar = encryptedAadhaar;
    }
    session.updatedAtMs = now;
  }

  function checkMobileResendEligibility(session) {
    if (!session.mobileVerifyTxnId) {
      return { allowed: true, isFirstSend: true };
    }
    return {
      ...checkResendEligibility(session.mobileResendCount, session.mobileNextResendAtMs),
      isFirstSend: false
    };
  }

  function recordMobileOtpSend(session, mobileVerifyTxnId, isResend = false) {
    const now = nowFn();
    session.mobileVerifyTxnId = mobileVerifyTxnId;
    if (isResend) {
      session.mobileResendCount += 1;
    }
    session.mobileNextResendAtMs = now + RESEND_COOLDOWN_MS;
    session.updatedAtMs = now;
  }

  function completeEnrolment(
    session,
    { guardianId = null, abhaNumber, preferredAbhaAddress = null, isNew, tokens = null }
  ) {
    session.encryptedAadhaar = null;
    session.guardianId = guardianId;
    session.abhaNumber = abhaNumber;
    session.preferredAbhaAddress = preferredAbhaAddress;
    session.isNew = isNew;
    session.tokens = tokens;
    session.updatedAtMs = nowFn();
  }

  function updatePreferredAddress(session, preferredAbhaAddress) {
    session.preferredAbhaAddress = preferredAbhaAddress;
    session.updatedAtMs = nowFn();
  }

  function toPublicSummary(session) {
    const now = nowFn();
    return {
      enrolmentId: session.id,
      abdmTxnId: session.abdmTxnId,
      maskedMobileMessage: session.maskedMobileMessage,
      aadhaarResendsRemaining: Math.max(0, MAX_RESENDS - session.aadhaarResendCount),
      aadhaarResendCooldownSeconds: Math.max(
        0,
        Math.ceil((session.aadhaarNextResendAtMs - now) / 1000)
      ),
      guardianId: session.guardianId,
      abhaNumber: session.abhaNumber,
      preferredAbhaAddress: session.preferredAbhaAddress,
      isNew: session.isNew,
      hasActiveUserToken: Boolean(session.tokens?.token)
    };
  }

  return {
    createSession,
    getSession,
    checkAadhaarResendEligibility,
    recordAadhaarResend,
    checkMobileResendEligibility,
    recordMobileOtpSend,
    completeEnrolment,
    updatePreferredAddress,
    toPublicSummary
  };
}
