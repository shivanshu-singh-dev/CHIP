import crypto from 'node:crypto';
import { AbdmApiError } from '../abdm/errorNormalizer.js';
import { createGuardianRepository } from './guardianRepository.js';
import { assertValidMobile, assertValidOtp } from './validators.js';

const OTP_TTL_MS = 5 * 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

function maskMobileNumber(cleanMobile) {
  const digits = String(cleanMobile || '').replace(/\D/g, '');
  if (digits.length < 4) return '******';
  return `${'*'.repeat(Math.max(0, digits.length - 4))}${digits.slice(-4)}`;
}

function hashOtp(otp, salt) {
  return crypto.createHash('sha256').update(`${salt}:${otp}`).digest('hex');
}

/**
 * Manages Parent/Guardian CHIP Accounts (mandatory mobile + OTP registration,
 * mobile OTP login, account recovery, and linking the parent's own ABHA).
 * Never requires or stores Aadhaar numbers, and never persists OTPs.
 */
export function createParentAccountService({
  dbPool = null,
  logger = null,
  profileService = null,
  nowFn = () => Date.now(),
  otpGeneratorFn = () => String(crypto.randomInt(100000, 1000000)),
  otpDeliveryFn = null,
  guardianRepo = createGuardianRepository({ dbPool, logger })
} = {}) {
  const challenges = new Map();
  const accountSessions = new Map();

  function pruneExpired(now = nowFn()) {
    for (const [id, ch] of challenges) {
      if (now >= ch.expiresAtMs) challenges.delete(id);
    }
    for (const [id, sess] of accountSessions) {
      if (now >= sess.expiresAtMs) accountSessions.delete(id);
    }
  }

  function createChallenge({ purpose, mobileNumber, fullName = null, email = null, guardianId = null }) {
    const now = nowFn();
    pruneExpired(now);
    const otp = assertValidOtp(otpGeneratorFn());
    const salt = crypto.randomBytes(16).toString('hex');
    const challengeId = crypto.randomUUID();
    const challenge = {
      id: challengeId,
      purpose,
      mobileNumber,
      mobileMasked: maskMobileNumber(mobileNumber),
      fullName: fullName ? fullName.trim() : null,
      email: email ? email.trim() : null,
      guardianId,
      salt,
      otpHash: hashOtp(otp, salt),
      attempts: 0,
      expiresAtMs: now + OTP_TTL_MS,
      createdAtMs: now
    };
    challenges.set(challengeId, challenge);
    return { challenge, otp };
  }

  function verifyChallenge({ challengeId, otp, expectedPurpose }) {
    const now = nowFn();
    pruneExpired(now);
    const challenge = challenges.get(challengeId);
    if (!challenge || (expectedPurpose && challenge.purpose !== expectedPurpose)) {
      throw new AbdmApiError({
        message: 'Verification session expired or not found. Please request a new OTP.',
        httpStatus: 404,
        abdmCode: 'CHIP-OTP-CHALLENGE-NOT-FOUND',
        abdmMessage: 'Verification session expired or not found.'
      });
    }

    const cleanOtp = assertValidOtp(otp);
    challenge.attempts += 1;
    if (challenge.attempts > MAX_OTP_ATTEMPTS) {
      challenges.delete(challengeId);
      throw new AbdmApiError({
        message: 'Maximum OTP verification attempts exceeded. Please request a new OTP.',
        httpStatus: 429,
        abdmCode: 'CHIP-OTP-MAX-ATTEMPTS',
        abdmMessage: 'Maximum OTP verification attempts exceeded.'
      });
    }

    const candidateHash = hashOtp(cleanOtp, challenge.salt);
    const valid = crypto.timingSafeEqual(
      Buffer.from(candidateHash, 'hex'),
      Buffer.from(challenge.otpHash, 'hex')
    );
    if (!valid) {
      throw new AbdmApiError({
        message: 'Invalid verification code. Please check the OTP and try again.',
        httpStatus: 400,
        abdmCode: 'CHIP-INVALID-OTP',
        abdmMessage: 'Invalid verification code.'
      });
    }

    // Single-use: delete immediately after verification
    challenges.delete(challengeId);
    return challenge;
  }

  function createAccountSession(guardian) {
    const now = nowFn();
    pruneExpired(now);
    const sessionId = crypto.randomUUID();
    const session = {
      id: sessionId,
      guardianId: guardian.id,
      mobileMasked: guardian.mobileMasked,
      createdAtMs: now,
      expiresAtMs: now + SESSION_TTL_MS
    };
    accountSessions.set(sessionId, session);
    return session;
  }

  function getAccountSession(sessionId) {
    if (!sessionId) return null;
    const sess = accountSessions.get(sessionId);
    if (!sess) return null;
    if (nowFn() >= sess.expiresAtMs) {
      accountSessions.delete(sessionId);
      return null;
    }
    return sess;
  }

  function assertOtpDeliveryConfigured() {
    if (typeof otpDeliveryFn !== 'function') {
      throw new AbdmApiError({
        message: 'Mobile OTP delivery is unavailable because no SMS delivery provider is configured.',
        httpStatus: 503,
        abdmCode: 'CHIP-SMS-DELIVERY-NOT-CONFIGURED',
        abdmMessage: 'Mobile OTP delivery is unavailable because no SMS delivery provider is configured.'
      });
    }
  }

  async function requestRegistrationOtp({ fullName, mobile, email = null }) {
    if (typeof fullName !== 'string' || !fullName.trim()) {
      throw new AbdmApiError({
        message: 'Parent or guardian full name is required.',
        httpStatus: 400,
        abdmCode: 'CHIP-NAME-REQUIRED',
        abdmMessage: 'Parent or guardian full name is required.'
      });
    }
    if (mobile === undefined || mobile === null || String(mobile).trim() === '') {
      throw new AbdmApiError({
        message: 'A valid mobile number is mandatory for parent account registration.',
        httpStatus: 400,
        abdmCode: 'CHIP-MOBILE-REQUIRED',
        abdmMessage: 'A valid mobile number is mandatory for parent account registration.'
      });
    }
    const cleanMobile = assertValidMobile(mobile);
    assertOtpDeliveryConfigured();

    const { challenge, otp } = createChallenge({
      purpose: 'register',
      mobileNumber: cleanMobile,
      fullName,
      email
    });

    await otpDeliveryFn({
      mobile: cleanMobile,
      otp,
      purpose: 'register',
      challengeId: challenge.id
    });

    return {
      challengeId: challenge.id,
      mobileMasked: challenge.mobileMasked,
      expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
      message: `Verification code sent to ${challenge.mobileMasked}.`
    };
  }

  async function verifyRegistrationOtp({ challengeId, otp }, actor = null) {
    const challenge = verifyChallenge({ challengeId, otp, expectedPurpose: 'register' });
    const guardian = await guardianRepo.upsertGuardianChipAccount({
      fullName: challenge.fullName,
      mobileNumber: challenge.mobileNumber,
      mobileMasked: challenge.mobileMasked,
      email: challenge.email,
      createdByOperatorId: actor?.operatorId || null
    });

    const session = createAccountSession(guardian);
    const summary = dbPool ? await guardianRepo.getGuardianWithChildren(guardian.id) : null;

    return {
      accountSessionId: session.id,
      guardian: summary?.guardian || guardian,
      children: summary?.children || [],
      message: 'Parent CHIP account registered and mobile number verified.'
    };
  }

  async function requestLoginOtp({ mobile }) {
    if (mobile === undefined || mobile === null || String(mobile).trim() === '') {
      throw new AbdmApiError({
        message: 'Registered mobile number is required to sign in.',
        httpStatus: 400,
        abdmCode: 'CHIP-MOBILE-REQUIRED',
        abdmMessage: 'Registered mobile number is required to sign in.'
      });
    }
    const cleanMobile = assertValidMobile(mobile);
    assertOtpDeliveryConfigured();
    const existing = await guardianRepo.findGuardianByMobile(cleanMobile);
    if (!existing) {
      throw new AbdmApiError({
        message: 'No parent CHIP account is registered with this mobile number.',
        httpStatus: 404,
        abdmCode: 'CHIP-ACCOUNT-NOT-FOUND',
        abdmMessage: 'No parent CHIP account is registered with this mobile number.'
      });
    }
    if (!existing.mobileVerified) {
      throw new AbdmApiError({
        message: 'Mobile number is not verified for this account. Please complete registration verification.',
        httpStatus: 403,
        abdmCode: 'CHIP-MOBILE-NOT-VERIFIED',
        abdmMessage: 'Mobile number is not verified for this account.'
      });
    }

    const { challenge, otp } = createChallenge({
      purpose: 'login',
      mobileNumber: cleanMobile,
      guardianId: existing.id
    });

    await otpDeliveryFn({
      mobile: cleanMobile,
      otp,
      purpose: 'login',
      challengeId: challenge.id
    });

    return {
      challengeId: challenge.id,
      mobileMasked: challenge.mobileMasked,
      expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
      message: `Login verification code sent to ${challenge.mobileMasked}.`
    };
  }

  async function verifyLoginOtp({ challengeId, otp }) {
    const challenge = verifyChallenge({ challengeId, otp, expectedPurpose: 'login' });
    const summary = dbPool
      ? await guardianRepo.getGuardianWithChildren(challenge.guardianId)
      : {
          guardian: {
            id: challenge.guardianId,
            mobileMasked: challenge.mobileMasked,
            mobileVerified: true,
            abhaLinked: false
          },
          children: []
        };

    if (!summary) {
      throw new AbdmApiError({
        message: 'Parent CHIP account not found.',
        httpStatus: 404,
        abdmCode: 'CHIP-ACCOUNT-NOT-FOUND',
        abdmMessage: 'Parent CHIP account not found.'
      });
    }

    const session = createAccountSession(summary.guardian);
    return {
      accountSessionId: session.id,
      guardian: summary.guardian,
      children: summary.children,
      message: 'Signed in to parent CHIP account.'
    };
  }

  async function requestRecoveryOtp({ mobile }) {
    if (mobile === undefined || mobile === null || String(mobile).trim() === '') {
      throw new AbdmApiError({
        message: 'Registered mobile number is required for account recovery.',
        httpStatus: 400,
        abdmCode: 'CHIP-MOBILE-REQUIRED',
        abdmMessage: 'Registered mobile number is required for account recovery.'
      });
    }
    const cleanMobile = assertValidMobile(mobile);
    assertOtpDeliveryConfigured();
    const existing = await guardianRepo.findGuardianByMobile(cleanMobile);
    if (!existing) {
      throw new AbdmApiError({
        message: 'No parent CHIP account found for this mobile number.',
        httpStatus: 404,
        abdmCode: 'CHIP-ACCOUNT-NOT-FOUND',
        abdmMessage: 'No parent CHIP account found for this mobile number.'
      });
    }

    const { challenge, otp } = createChallenge({
      purpose: 'recover',
      mobileNumber: cleanMobile,
      guardianId: existing.id
    });

    await otpDeliveryFn({
      mobile: cleanMobile,
      otp,
      purpose: 'recover',
      challengeId: challenge.id
    });

    return {
      challengeId: challenge.id,
      mobileMasked: challenge.mobileMasked,
      expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
      message: `Account recovery code sent to ${challenge.mobileMasked}.`
    };
  }

  async function verifyRecoveryOtp({ challengeId, otp }) {
    const challenge = verifyChallenge({ challengeId, otp, expectedPurpose: 'recover' });
    await guardianRepo.markGuardianRecoveryVerified(challenge.guardianId);
    const summary = dbPool
      ? await guardianRepo.getGuardianWithChildren(challenge.guardianId)
      : { guardian: { id: challenge.guardianId, mobileMasked: challenge.mobileMasked }, children: [] };

    const session = createAccountSession(summary.guardian);
    return {
      accountSessionId: session.id,
      guardian: summary.guardian,
      children: summary.children,
      message: 'Parent CHIP account recovered.'
    };
  }

  async function linkParentAbha({ accountSessionId = null, guardianId = null, authSessionId = null, enrolmentId = null }, actor = null) {
    const resolvedGuardianId =
      guardianId || getAccountSession(accountSessionId)?.guardianId || null;
    if (!resolvedGuardianId) {
      throw new AbdmApiError({
        message: 'An active parent CHIP account is required before linking a parent ABHA.',
        httpStatus: 400,
        abdmCode: 'CHIP-ACCOUNT-REQUIRED',
        abdmMessage: 'An active parent CHIP account is required.'
      });
    }
    if (!profileService) {
      throw new Error('profileService is required to link parent ABHA.');
    }

    return profileService.fetchAndSyncAbhaProfile(
      { authSessionId, enrolmentId, guardianId: resolvedGuardianId },
      actor
    );
  }

  return {
    getAccountSession,
    requestRegistrationOtp,
    verifyRegistrationOtp,
    requestLoginOtp,
    verifyLoginOtp,
    requestRecoveryOtp,
    verifyRecoveryOtp,
    linkParentAbha
  };
}
