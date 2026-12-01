import { AbdmApiError } from '../abdm/errorNormalizer.js';
import { createGuardianRepository } from './guardianRepository.js';
import { createUserSessionStore } from './userSessionStore.js';
import {
  assertValidAadhaar,
  assertValidAbhaNumber,
  assertValidMobile,
  assertValidOtp
} from './validators.js';

/**
 * Implements Phase 4 M1 Authentication workflows:
 * - Aadhaar OTP login
 * - Mobile OTP login (3-step with T-token account selection via verify/user)
 * - User X-token refresh via R-token
 */
export function createM1AuthService({
  config,
  abdmFoundation,
  dbPool = null,
  logger = null,
  nowFn = () => Date.now(),
  userSessionStore = createUserSessionStore({ nowFn }),
  guardianRepo = createGuardianRepository({ dbPool, logger })
}) {
  async function requestAadhaarLoginOtp({ aadhaarNumber }) {
    const cleanAadhaar = assertValidAadhaar(aadhaarNumber);
    const encryptedAadhaar = await abdmFoundation.certificateService.encryptField({
      value: cleanAadhaar,
      type: 'aadhaar'
    });

    const response = await abdmFoundation.callWithGatewayAuth({
      baseUrl: config.abdm.abhaBaseUrl,
      path: '/abha/api/v3/profile/login/request/otp',
      method: 'POST',
      body: {
        scope: ['abha-login', 'aadhaar-verify'],
        loginHint: 'aadhaar',
        loginId: encryptedAadhaar,
        otpSystem: 'aadhaar'
      },
      operationType: 'm1_login_request_aadhaar_otp',
      milestone: 'M1'
    });

    const abdmTxnId = response.data?.txnId;
    if (!abdmTxnId) {
      throw new AbdmApiError({
        message: 'ABDM login OTP response missing txnId.',
        httpStatus: 502,
        abdmCode: 'CHIP-ABDM-INVALID-RESPONSE',
        abdmMessage: 'ABDM login OTP response missing txnId.',
        requestId: response.requestId
      });
    }

    const session = userSessionStore.createAuthSession({
      method: 'aadhaar_otp',
      abdmTxnId,
      encryptedLoginId: encryptedAadhaar,
      maskedMessage: response.data?.message || ''
    });

    return userSessionStore.toPublicSummary(session);
  }

  async function verifyAadhaarLoginOtp({ authSessionId, otp }) {
    const session = userSessionStore.getSession(authSessionId);
    if (!session || session.method !== 'aadhaar_otp') {
      throw new AbdmApiError({
        message: 'Aadhaar login session not found.',
        httpStatus: 404,
        abdmCode: 'CHIP-AUTH-SESSION-NOT-FOUND',
        abdmMessage: 'Aadhaar login session not found.'
      });
    }

    const cleanOtp = assertValidOtp(otp);
    const encryptedOtp = await abdmFoundation.certificateService.encryptField({
      value: cleanOtp,
      type: 'otp'
    });

    const response = await abdmFoundation.callWithGatewayAuth({
      baseUrl: config.abdm.abhaBaseUrl,
      path: '/abha/api/v3/profile/login/verify',
      method: 'POST',
      body: {
        scope: ['abha-login', 'aadhaar-verify'],
        authData: {
          authMethods: ['otp'],
          otp: {
            txnId: session.abdmTxnId,
            otpValue: encryptedOtp
          }
        }
      },
      operationType: 'm1_login_verify_aadhaar_otp',
      milestone: 'M1'
    });

    const data = response.data || {};
    if (!data.token) {
      throw new AbdmApiError({
        message: 'ABDM login verification response missing user token.',
        httpStatus: 502,
        abdmCode: 'CHIP-ABDM-INVALID-RESPONSE',
        abdmMessage: 'ABDM login verification response missing user token.',
        requestId: response.requestId
      });
    }

    const accounts = Array.isArray(data.accounts) ? data.accounts : [];
    const primaryAccount = accounts[0] || null;
    let guardian = null;
    if (primaryAccount?.ABHANumber) {
      guardian = await guardianRepo.upsertGuardianFromAbhaProfile({
        profile: primaryAccount,
        guardianId: session.guardianId || null
      });
    }
    // Clear transient encrypted loginId (Aadhaar) from server memory after verification
    session.encryptedLoginId = null;

    userSessionStore.setAuthenticatedTokens(session, {
      token: data.token,
      expiresIn: data.expiresIn,
      refreshToken: data.refreshToken,
      refreshExpiresIn: data.refreshExpiresIn,
      guardianId: guardian?.id || null,
      abhaNumber: guardian?.abhaNumber || primaryAccount?.ABHANumber || null,
      preferredAbhaAddress:
        guardian?.preferredAbhaAddress || primaryAccount?.preferredAbhaAddress || null
    });

    return {
      ...userSessionStore.toPublicSummary(session),
      message: data.message || 'OTP verified successfully'
    };
  }

  async function requestMobileLoginOtp({ mobile }) {
    const cleanMobile = assertValidMobile(mobile);
    const encryptedMobile = await abdmFoundation.certificateService.encryptField({
      value: cleanMobile,
      type: 'mobile'
    });

    const response = await abdmFoundation.callWithGatewayAuth({
      baseUrl: config.abdm.abhaBaseUrl,
      path: '/abha/api/v3/profile/login/request/otp',
      method: 'POST',
      body: {
        scope: ['abha-login', 'mobile-verify'],
        loginHint: 'mobile',
        loginId: encryptedMobile,
        otpSystem: 'abdm'
      },
      operationType: 'm1_login_request_mobile_otp',
      milestone: 'M1'
    });

    const abdmTxnId = response.data?.txnId;
    if (!abdmTxnId) {
      throw new AbdmApiError({
        message: 'ABDM mobile login OTP response missing txnId.',
        httpStatus: 502,
        abdmCode: 'CHIP-ABDM-INVALID-RESPONSE',
        abdmMessage: 'ABDM mobile login OTP response missing txnId.',
        requestId: response.requestId
      });
    }

    const session = userSessionStore.createAuthSession({
      method: 'mobile_otp',
      abdmTxnId,
      encryptedLoginId: encryptedMobile,
      maskedMessage: response.data?.message || ''
    });

    return userSessionStore.toPublicSummary(session);
  }

  async function verifyMobileLoginOtp({ authSessionId, otp }) {
    const session = userSessionStore.getSession(authSessionId);
    if (!session || session.method !== 'mobile_otp') {
      throw new AbdmApiError({
        message: 'Mobile login session not found.',
        httpStatus: 404,
        abdmCode: 'CHIP-AUTH-SESSION-NOT-FOUND',
        abdmMessage: 'Mobile login session not found.'
      });
    }

    const cleanOtp = assertValidOtp(otp);
    const encryptedOtp = await abdmFoundation.certificateService.encryptField({
      value: cleanOtp,
      type: 'otp'
    });

    const response = await abdmFoundation.callWithGatewayAuth({
      baseUrl: config.abdm.abhaBaseUrl,
      path: '/abha/api/v3/profile/login/verify',
      method: 'POST',
      body: {
        scope: ['abha-login', 'mobile-verify'],
        authData: {
          authMethods: ['otp'],
          otp: {
            txnId: session.abdmTxnId,
            otpValue: encryptedOtp
          }
        }
      },
      operationType: 'm1_login_verify_mobile_otp',
      milestone: 'M1'
    });

    const data = response.data || {};
    if (!data.token) {
      throw new AbdmApiError({
        message: 'ABDM mobile OTP verification missing T-token.',
        httpStatus: 502,
        abdmCode: 'CHIP-ABDM-INVALID-RESPONSE',
        abdmMessage: 'ABDM mobile OTP verification missing T-token.',
        requestId: response.requestId
      });
    }

    const accounts = Array.isArray(data.accounts) ? data.accounts : [];
    userSessionStore.setAccountSelection(session, {
      tToken: data.token,
      accounts,
      maskedMessage: data.message || 'Select ABHA account to complete sign-in'
    });

    return userSessionStore.toPublicSummary(session);
  }

  async function selectMobileLoginUser({ authSessionId, abhaNumber }) {
    const session = userSessionStore.getSession(authSessionId);
    if (!session || session.method !== 'mobile_otp' || session.step !== 'select_account' || !session.tToken) {
      throw new AbdmApiError({
        message: 'Mobile login account-selection session not ready or expired.',
        httpStatus: 404,
        abdmCode: 'CHIP-AUTH-SESSION-NOT-FOUND',
        abdmMessage: 'Mobile login account-selection session not ready or expired.'
      });
    }

    const cleanAbha = assertValidAbhaNumber(abhaNumber);
    if (
      session.accounts.length > 0 &&
      !session.accounts.some((acc) => acc.ABHANumber === cleanAbha)
    ) {
      throw new AbdmApiError({
        message: 'Selected ABHA number does not belong to the verified mobile session.',
        httpStatus: 400,
        abdmCode: 'CHIP-ABHA-NOT-IN-SESSION',
        abdmMessage: 'Selected ABHA number does not belong to the verified mobile session.'
      });
    }

    const response = await abdmFoundation.callWithGatewayAuth({
      baseUrl: config.abdm.abhaBaseUrl,
      path: '/abha/api/v3/profile/login/verify/user',
      method: 'POST',
      headers: {
        'T-token': `Bearer ${session.tToken}`
      },
      body: {
        ABHANumber: cleanAbha,
        txnId: session.abdmTxnId
      },
      operationType: 'm1_login_verify_user',
      milestone: 'M1'
    });

    const data = response.data || {};
    if (!data.token) {
      throw new AbdmApiError({
        message: 'ABDM verify/user response missing X-token.',
        httpStatus: 502,
        abdmCode: 'CHIP-ABDM-INVALID-RESPONSE',
        abdmMessage: 'ABDM verify/user response missing X-token.',
        requestId: response.requestId
      });
    }

    const matchedAccount = session.accounts.find((acc) => acc.ABHANumber === cleanAbha) || {
      ABHANumber: cleanAbha
    };
    const guardian = await guardianRepo.upsertGuardianFromAbhaProfile({
      profile: matchedAccount
    });

    userSessionStore.setAuthenticatedTokens(session, {
      token: data.token,
      expiresIn: data.expiresIn,
      refreshToken: data.refreshToken,
      refreshExpiresIn: data.refreshExpiresIn,
      guardianId: guardian.id,
      abhaNumber: guardian.abhaNumber,
      preferredAbhaAddress: guardian.preferredAbhaAddress
    });

    return {
      ...userSessionStore.toPublicSummary(session),
      message: 'Mobile login completed'
    };
  }

  async function resendLoginOtp({ authSessionId }) {
    const session = userSessionStore.getSession(authSessionId);
    if (!session || session.step !== 'otp_sent') {
      throw new AbdmApiError({
        message: 'Active OTP login session not found.',
        httpStatus: 404,
        abdmCode: 'CHIP-AUTH-SESSION-NOT-FOUND',
        abdmMessage: 'Active OTP login session not found.'
      });
    }

    const eligibility = userSessionStore.checkResendEligibility(session);
    if (!eligibility.allowed) {
      throw new AbdmApiError({
        message: eligibility.message,
        httpStatus: eligibility.httpStatus,
        abdmCode: eligibility.code,
        abdmMessage: eligibility.message,
        txnId: session.abdmTxnId
      });
    }

    const isAadhaar = session.method === 'aadhaar_otp';
    const response = await abdmFoundation.callWithGatewayAuth({
      baseUrl: config.abdm.abhaBaseUrl,
      path: '/abha/api/v3/profile/login/request/otp',
      method: 'POST',
      body: {
        txnId: session.abdmTxnId,
        scope: ['abha-login', isAadhaar ? 'aadhaar-verify' : 'mobile-verify'],
        loginHint: isAadhaar ? 'aadhaar' : 'mobile',
        loginId: session.encryptedLoginId,
        otpSystem: isAadhaar ? 'aadhaar' : 'abdm'
      },
      operationType: isAadhaar ? 'm1_login_resend_aadhaar_otp' : 'm1_login_resend_mobile_otp',
      milestone: 'M1'
    });

    userSessionStore.recordResend(session, response.data?.message || null);
    return userSessionStore.toPublicSummary(session);
  }

  async function refreshUserToken({ authSessionId }) {
    const session = userSessionStore.getSession(authSessionId);
    if (!session || !session.refreshToken) {
      throw new AbdmApiError({
        message: 'No refresh token available for this session.',
        httpStatus: 404,
        abdmCode: 'CHIP-REFRESH-TOKEN-MISSING',
        abdmMessage: 'No refresh token available for this session.'
      });
    }

    const response = await abdmFoundation.callWithGatewayAuth({
      baseUrl: config.abdm.abhaBaseUrl,
      path: '/abha/api/v3/profile/account/request/token',
      method: 'GET',
      headers: {
        'R-token': `Bearer ${session.refreshToken}`
      },
      operationType: 'm1_user_token_refresh',
      milestone: 'M1',
      idempotent: true
    });

    const data = response.data || {};
    if (!data.token) {
      throw new AbdmApiError({
        message: 'ABDM token refresh response missing X-token.',
        httpStatus: 502,
        abdmCode: 'CHIP-ABDM-INVALID-RESPONSE',
        abdmMessage: 'ABDM token refresh response missing X-token.',
        requestId: response.requestId
      });
    }

    userSessionStore.setAuthenticatedTokens(session, {
      token: data.token,
      expiresIn: data.expiresIn,
      refreshToken: data.refreshToken || session.refreshToken,
      refreshExpiresIn: data.refreshExpiresIn
    });

    return userSessionStore.toPublicSummary(session);
  }

  return {
    requestAadhaarLoginOtp,
    verifyAadhaarLoginOtp,
    requestMobileLoginOtp,
    verifyMobileLoginOtp,
    selectMobileLoginUser,
    resendLoginOtp,
    refreshUserToken,
    userSessionStore
  };
}
