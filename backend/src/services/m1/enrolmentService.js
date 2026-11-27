import {
  ABHA_ENROLMENT_CONSENT_CODE,
  ABHA_ENROLMENT_CONSENT_VERSION,
  getEnrolmentConsentConfig
} from '../../config/consentTemplates.js';
import { AbdmApiError } from '../abdm/errorNormalizer.js';
import { createEnrolmentSessionStore } from './enrolmentSessionStore.js';
import { createGuardianRepository } from './guardianRepository.js';

const AADHAAR_RE = /^\d{12}$/;
const OTP_RE = /^\d{6}$/;
const MOBILE_RE = /^[1-9]\d{9}$/;

/**
 * Validates and normalizes an ABHA address candidate per ABDM CRT_ABHA_112 rules:
 * - Total length with `@sbx` or `@abdm` must be 8..18 characters
 * - Local part contains alphanumeric characters with at most one `.` and at most one `_`
 * - Neither `.` nor `_` may appear at the beginning or end of the local part
 * Returns `{ localPart, fullAddress }` (since enrol/abha-address expects localPart without @ suffix).
 */
export function validateAndNormalizeAbhaAddress(rawAddress, abdmEnv = 'sandbox') {
  if (typeof rawAddress !== 'string' || !rawAddress.trim()) {
    throw new AbdmApiError({
      message: 'ABHA address is required.',
      httpStatus: 400,
      abdmCode: 'CHIP-INVALID-ABHA-ADDRESS',
      abdmMessage: 'ABHA address is required.'
    });
  }

  const trimmed = rawAddress.trim().toLowerCase();
  const expectedSuffix = abdmEnv === 'production' ? '@abdm' : '@sbx';

  let localPart = trimmed;
  let suffix = expectedSuffix;
  if (trimmed.includes('@')) {
    const parts = trimmed.split('@');
    if (parts.length !== 2 || (parts[1] !== 'sbx' && parts[1] !== 'abdm')) {
      throw new AbdmApiError({
        message: 'ABHA address suffix must be @sbx or @abdm.',
        httpStatus: 400,
        abdmCode: 'CHIP-INVALID-ABHA-ADDRESS',
        abdmMessage: 'ABHA address suffix must be @sbx or @abdm.'
      });
    }
    localPart = parts[0];
    suffix = `@${parts[1]}`;
  }

  const fullAddress = `${localPart}${suffix}`;
  if (fullAddress.length < 8 || fullAddress.length > 18) {
    throw new AbdmApiError({
      message: 'ABHA address must be between 8 and 18 characters including @sbx/@abdm.',
      httpStatus: 400,
      abdmCode: 'CHIP-INVALID-ABHA-ADDRESS',
      abdmMessage: 'ABHA address must be between 8 and 18 characters including @sbx/@abdm.'
    });
  }

  if (!/^[a-z0-9._]+$/.test(localPart)) {
    throw new AbdmApiError({
      message: 'ABHA address may only contain letters, digits, at most one dot, and at most one underscore.',
      httpStatus: 400,
      abdmCode: 'CHIP-INVALID-ABHA-ADDRESS',
      abdmMessage:
        'ABHA address may only contain letters, digits, at most one dot, and at most one underscore.'
    });
  }

  const dotCount = (localPart.match(/\./g) || []).length;
  const underscoreCount = (localPart.match(/_/g) || []).length;
  if (
    dotCount > 1 ||
    underscoreCount > 1 ||
    localPart.startsWith('.') ||
    localPart.endsWith('.') ||
    localPart.startsWith('_') ||
    localPart.endsWith('_')
  ) {
    throw new AbdmApiError({
      message:
        'ABHA address may have at most one dot and one underscore, and neither at the start or end.',
      httpStatus: 400,
      abdmCode: 'CHIP-INVALID-ABHA-ADDRESS',
      abdmMessage:
        'ABHA address may have at most one dot and one underscore, and neither at the start or end.'
    });
  }

  return { localPart, fullAddress };
}

function assertValidAadhaar(aadhaarNumber) {
  if (typeof aadhaarNumber !== 'string' || !AADHAAR_RE.test(aadhaarNumber.trim())) {
    throw new AbdmApiError({
      message: 'Aadhaar Number is not valid',
      httpStatus: 400,
      abdmCode: 'CHIP-INVALID-AADHAAR',
      abdmMessage: 'Aadhaar Number is not valid'
    });
  }
  return aadhaarNumber.trim();
}

function assertValidOtp(otp) {
  if (typeof otp !== 'string' || !OTP_RE.test(otp.trim())) {
    throw new AbdmApiError({
      message: 'OTP must be exactly 6 numeric digits.',
      httpStatus: 400,
      abdmCode: 'CHIP-INVALID-OTP',
      abdmMessage: 'OTP must be exactly 6 numeric digits.'
    });
  }
  return otp.trim();
}

function assertValidMobile(mobile) {
  if (typeof mobile !== 'string' || !MOBILE_RE.test(mobile.trim())) {
    throw new AbdmApiError({
      message: 'Mobile number must be 10 digits starting with 1-9.',
      httpStatus: 400,
      abdmCode: 'CHIP-INVALID-MOBILE',
      abdmMessage: 'Mobile number must be 10 digits starting with 1-9.'
    });
  }
  return mobile.trim();
}

/**
 * Implements Phase 3 Parent/Guardian Aadhaar OTP ABHA enrolment workflows.
 * Keeps Child ABHA explicitly disabled until WombTo18/NHA eligibility is confirmed.
 */
export function createM1EnrolmentService({
  config,
  abdmFoundation,
  dbPool = null,
  logger = null,
  nowFn = () => Date.now(),
  sessionStore = createEnrolmentSessionStore({ nowFn }),
  guardianRepo = createGuardianRepository({ dbPool, logger })
}) {
  function getConsentConfig() {
    return getEnrolmentConsentConfig(config.abdm.integratorType);
  }

  async function requestAadhaarOtp({
    aadhaarNumber,
    consentAccepted,
    consentCode = ABHA_ENROLMENT_CONSENT_CODE,
    consentVersion = ABHA_ENROLMENT_CONSENT_VERSION,
    operatorName = null,
    beneficiaryName = null,
    declarationsAccepted = {}
  }) {
    if (consentAccepted !== true) {
      throw new AbdmApiError({
        message: 'Explicit ABHA enrolment consent agreement is required before submitting Aadhaar.',
        httpStatus: 400,
        abdmCode: 'CHIP-CONSENT-REQUIRED',
        abdmMessage: 'Explicit ABHA enrolment consent agreement is required before submitting Aadhaar.'
      });
    }

    if (
      consentCode !== ABHA_ENROLMENT_CONSENT_CODE ||
      consentVersion !== ABHA_ENROLMENT_CONSENT_VERSION
    ) {
      throw new AbdmApiError({
        message: 'Consent code must be abha-enrollment and version must be 1.4.',
        httpStatus: 400,
        abdmCode: 'CHIP-INVALID-CONSENT-VERSION',
        abdmMessage: 'Consent code must be abha-enrollment and version must be 1.4.'
      });
    }

    const cleanAadhaar = assertValidAadhaar(aadhaarNumber);
    const encryptedAadhaar = await abdmFoundation.certificateService.encryptField({
      value: cleanAadhaar,
      type: 'aadhaar'
    });

    const response = await abdmFoundation.callWithGatewayAuth({
      baseUrl: config.abdm.abhaBaseUrl,
      path: '/abha/api/v3/enrollment/request/otp',
      method: 'POST',
      body: {
        scope: ['abha-enrol'],
        loginHint: 'aadhaar',
        loginId: encryptedAadhaar,
        otpSystem: 'aadhaar'
      },
      operationType: 'm1_enrol_request_aadhaar_otp',
      milestone: 'M1'
    });

    const abdmTxnId = response.data?.txnId;
    if (!abdmTxnId) {
      throw new AbdmApiError({
        message: 'ABDM OTP response did not include txnId.',
        httpStatus: 502,
        abdmCode: 'CHIP-ABDM-INVALID-RESPONSE',
        abdmMessage: 'ABDM OTP response did not include txnId.',
        requestId: response.requestId
      });
    }

    const consentRecord = await guardianRepo.insertConsentRecord({
      abdmTxnId,
      consentCode,
      consentVersion,
      integratorClassification: config.abdm.integratorType,
      operatorName,
      beneficiaryName,
      declarationsAccepted
    });

    const session = sessionStore.createSession({
      abdmTxnId,
      encryptedAadhaar,
      maskedMobileMessage: response.data?.message || '',
      consentRecordId: consentRecord.id,
      integratorClassification: config.abdm.integratorType
    });

    return {
      ...sessionStore.toPublicSummary(session),
      consentRecordId: consentRecord.id,
      consentPersisted: consentRecord.persisted,
      integratorClassification: config.abdm.integratorType,
      facilityConsentFinalized: config.abdm.integratorType !== 'unconfirmed'
    };
  }

  async function resendAadhaarOtp({ enrolmentId, aadhaarNumber = null }) {
    const session = sessionStore.getSession(enrolmentId);
    if (!session) {
      throw new AbdmApiError({
        message: 'Enrolment session not found.',
        httpStatus: 404,
        abdmCode: 'CHIP-SESSION-NOT-FOUND',
        abdmMessage: 'Enrolment session not found.'
      });
    }

    const eligibility = sessionStore.checkAadhaarResendEligibility(session);
    if (!eligibility.allowed) {
      throw new AbdmApiError({
        message: eligibility.message,
        httpStatus: eligibility.httpStatus,
        abdmCode: eligibility.code,
        abdmMessage: eligibility.message,
        txnId: session.abdmTxnId
      });
    }

    let encryptedAadhaar = session.encryptedAadhaar;
    if (aadhaarNumber !== null && aadhaarNumber !== undefined && String(aadhaarNumber).trim() !== '') {
      const cleanAadhaar = assertValidAadhaar(aadhaarNumber);
      encryptedAadhaar = await abdmFoundation.certificateService.encryptField({
        value: cleanAadhaar,
        type: 'aadhaar'
      });
    }
    if (!encryptedAadhaar) {
      throw new AbdmApiError({
        message: 'Aadhaar Number is required to resend OTP for this session.',
        httpStatus: 400,
        abdmCode: 'CHIP-AADHAAR-REQUIRED',
        abdmMessage: 'Aadhaar Number is required to resend OTP for this session.'
      });
    }

    const response = await abdmFoundation.callWithGatewayAuth({
      baseUrl: config.abdm.abhaBaseUrl,
      path: '/abha/api/v3/enrollment/request/otp',
      method: 'POST',
      body: {
        txnId: session.abdmTxnId,
        scope: ['abha-enrol'],
        loginHint: 'aadhaar',
        loginId: encryptedAadhaar,
        otpSystem: 'aadhaar'
      },
      operationType: 'm1_enrol_resend_aadhaar_otp',
      milestone: 'M1'
    });

    sessionStore.recordAadhaarResend(session, encryptedAadhaar);
    if (response.data?.message) {
      session.maskedMobileMessage = response.data.message;
    }

    return sessionStore.toPublicSummary(session);
  }

  async function verifyAadhaarOtpAndEnrol({ enrolmentId, otp, mobile = null }) {
    const session = sessionStore.getSession(enrolmentId);
    if (!session) {
      throw new AbdmApiError({
        message: 'Enrolment session not found.',
        httpStatus: 404,
        abdmCode: 'CHIP-SESSION-NOT-FOUND',
        abdmMessage: 'Enrolment session not found.'
      });
    }

    const cleanOtp = assertValidOtp(otp);
    const cleanMobile = mobile ? assertValidMobile(mobile) : null;
    const encryptedOtp = await abdmFoundation.certificateService.encryptField({
      value: cleanOtp,
      type: 'otp'
    });

    const extraHeaders = config.abdm.benefitName
      ? { BENEFIT_NAME: config.abdm.benefitName }
      : {};

    const response = await abdmFoundation.callWithGatewayAuth({
      baseUrl: config.abdm.abhaBaseUrl,
      path: '/abha/api/v3/enrollment/enrol/byAadhaar',
      method: 'POST',
      headers: extraHeaders,
      body: {
        authData: {
          authMethods: ['otp'],
          otp: {
            txnId: session.abdmTxnId,
            otpValue: encryptedOtp,
            ...(cleanMobile ? { mobile: cleanMobile } : {})
          }
        },
        consent: {
          code: ABHA_ENROLMENT_CONSENT_CODE,
          version: ABHA_ENROLMENT_CONSENT_VERSION
        }
      },
      operationType: 'm1_enrol_verify_aadhaar_otp',
      milestone: 'M1'
    });

    const profile = response.data?.ABHAProfile;
    if (!profile?.ABHANumber) {
      throw new AbdmApiError({
        message: 'ABDM enrolment response missing ABHAProfile.ABHANumber.',
        httpStatus: 502,
        abdmCode: 'CHIP-ABDM-INVALID-RESPONSE',
        abdmMessage: 'ABDM enrolment response missing ABHAProfile.ABHANumber.',
        requestId: response.requestId
      });
    }

    const guardian = await guardianRepo.upsertGuardianFromAbhaProfile({
      profile,
      consentRecordId: session.consentRecordId
    });

    const isNew = Boolean(response.data?.isNew);
    sessionStore.completeEnrolment(session, {
      guardianId: guardian.id,
      abhaNumber: guardian.abhaNumber,
      preferredAbhaAddress: guardian.preferredAbhaAddress,
      isNew,
      tokens: response.data?.tokens || null
    });

    return {
      ...sessionStore.toPublicSummary(session),
      message: response.data?.message || (isNew ? 'Account created successfully' : 'This account already exist'),
      isNew,
      guardian: {
        id: guardian.id,
        abhaNumber: guardian.abhaNumber,
        preferredAbhaAddress: guardian.preferredAbhaAddress,
        fullName: guardian.fullName,
        dob: profile.dob || null,
        gender: profile.gender || null,
        mobileMasked: profile.mobile || null,
        phrAddress: Array.isArray(profile.phrAddress) ? profile.phrAddress : [],
        abhaStatus: profile.abhaStatus || null,
        persisted: guardian.persisted
      }
    };
  }

  async function requestCommunicationMobileOtp({ enrolmentId, mobile }) {
    const session = sessionStore.getSession(enrolmentId);
    if (!session) {
      throw new AbdmApiError({
        message: 'Enrolment session not found.',
        httpStatus: 404,
        abdmCode: 'CHIP-SESSION-NOT-FOUND',
        abdmMessage: 'Enrolment session not found.'
      });
    }

    const eligibility = sessionStore.checkMobileResendEligibility(session);
    if (!eligibility.allowed) {
      throw new AbdmApiError({
        message: eligibility.message,
        httpStatus: eligibility.httpStatus,
        abdmCode: eligibility.code,
        abdmMessage: eligibility.message,
        txnId: session.mobileVerifyTxnId || session.abdmTxnId
      });
    }

    const cleanMobile = assertValidMobile(mobile);
    const encryptedMobile = await abdmFoundation.certificateService.encryptField({
      value: cleanMobile,
      type: 'mobile'
    });

    const response = await abdmFoundation.callWithGatewayAuth({
      baseUrl: config.abdm.abhaBaseUrl,
      path: '/abha/api/v3/enrollment/request/otp',
      method: 'POST',
      body: {
        txnId: session.mobileVerifyTxnId || session.abdmTxnId,
        scope: ['abha-enrol', 'mobile-verify'],
        loginHint: 'mobile',
        loginId: encryptedMobile,
        otpSystem: 'abdm'
      },
      operationType: 'm1_enrol_request_mobile_otp',
      milestone: 'M1'
    });

    const mobileTxnId = response.data?.txnId || session.abdmTxnId;
    sessionStore.recordMobileOtpSend(session, mobileTxnId, !eligibility.isFirstSend);

    return {
      enrolmentId: session.id,
      abdmTxnId: mobileTxnId,
      message: response.data?.message || 'OTP sent to communication mobile number'
    };
  }

  async function verifyCommunicationMobileOtp({ enrolmentId, otp }) {
    const session = sessionStore.getSession(enrolmentId);
    if (!session) {
      throw new AbdmApiError({
        message: 'Enrolment session not found.',
        httpStatus: 404,
        abdmCode: 'CHIP-SESSION-NOT-FOUND',
        abdmMessage: 'Enrolment session not found.'
      });
    }

    const cleanOtp = assertValidOtp(otp);
    const encryptedOtp = await abdmFoundation.certificateService.encryptField({
      value: cleanOtp,
      type: 'otp'
    });

    const txnId = session.mobileVerifyTxnId || session.abdmTxnId;
    const response = await abdmFoundation.callWithGatewayAuth({
      baseUrl: config.abdm.abhaBaseUrl,
      path: '/abha/api/v3/enrollment/auth/byAbdm',
      method: 'POST',
      body: {
        scope: ['abha-enrol', 'mobile-verify'],
        authData: {
          authMethods: ['otp'],
          otp: {
            txnId,
            otpValue: encryptedOtp
          }
        }
      },
      operationType: 'm1_enrol_verify_mobile_otp',
      milestone: 'M1'
    });

    return {
      enrolmentId: session.id,
      abdmTxnId: response.data?.txnId || txnId,
      authResult: response.data?.authResult || 'success',
      message: response.data?.message || 'Mobile verified successfully'
    };
  }

  async function getAbhaAddressSuggestions({ enrolmentId }) {
    const session = sessionStore.getSession(enrolmentId);
    if (!session) {
      throw new AbdmApiError({
        message: 'Enrolment session not found.',
        httpStatus: 404,
        abdmCode: 'CHIP-SESSION-NOT-FOUND',
        abdmMessage: 'Enrolment session not found.'
      });
    }

    const response = await abdmFoundation.callWithGatewayAuth({
      baseUrl: config.abdm.abhaBaseUrl,
      path: '/abha/api/v3/enrollment/enrol/suggestion',
      method: 'GET',
      headers: {
        TRANSACTION_ID: session.abdmTxnId
      },
      operationType: 'm1_enrol_get_abha_suggestions',
      milestone: 'M1',
      idempotent: true
    });

    return {
      enrolmentId: session.id,
      abdmTxnId: response.data?.txnId || session.abdmTxnId,
      abhaAddressList: Array.isArray(response.data?.abhaAddressList)
        ? response.data.abhaAddressList
        : []
    };
  }

  async function assignPreferredAbhaAddress({ enrolmentId, abhaAddress }) {
    const session = sessionStore.getSession(enrolmentId);
    if (!session) {
      throw new AbdmApiError({
        message: 'Enrolment session not found.',
        httpStatus: 404,
        abdmCode: 'CHIP-SESSION-NOT-FOUND',
        abdmMessage: 'Enrolment session not found.'
      });
    }

    const { localPart, fullAddress } = validateAndNormalizeAbhaAddress(
      abhaAddress,
      config.abdm.env
    );

    const response = await abdmFoundation.callWithGatewayAuth({
      baseUrl: config.abdm.abhaBaseUrl,
      path: '/abha/api/v3/enrollment/enrol/abha-address',
      method: 'POST',
      body: {
        txnId: session.abdmTxnId,
        abhaAddress: localPart,
        preferred: 1
      },
      operationType: 'm1_enrol_create_abha_address',
      milestone: 'M1'
    });

    const preferredAbhaAddress =
      response.data?.preferredAbhaAddress || response.data?.abhaAddress || fullAddress;

    sessionStore.updatePreferredAddress(session, preferredAbhaAddress);
    await guardianRepo.updateGuardianPreferredAddress({
      guardianId: session.guardianId,
      preferredAbhaAddress
    });

    return {
      ...sessionStore.toPublicSummary(session),
      healthIdNumber: response.data?.healthIdNumber || session.abhaNumber,
      preferredAbhaAddress
    };
  }

  function assertChildAbhaDisabled() {
    const allowed =
      config.abdm.childAbhaEnabled &&
      config.abdm.integratorType === 'government' &&
      Boolean(config.abdm.benefitName);

    if (!allowed) {
      throw new AbdmApiError({
        message:
          'Dedicated Child ABHA creation is disabled pending NHA Government-integrator approval and BENEFIT_NAME confirmation from WombTo18.',
        httpStatus: 403,
        abdmCode: 'CHIP-CHILD-ABHA-DISABLED',
        abdmMessage:
          'Dedicated Child ABHA creation is disabled pending NHA Government-integrator approval and BENEFIT_NAME confirmation from WombTo18.'
      });
    }

    throw new AbdmApiError({
      message: 'Child ABHA workflow is not implemented yet pending sandbox verification.',
      httpStatus: 501,
      abdmCode: 'CHIP-CHILD-ABHA-NOT-IMPLEMENTED',
      abdmMessage: 'Child ABHA workflow is not implemented yet pending sandbox verification.'
    });
  }

  return {
    getConsentConfig,
    requestAadhaarOtp,
    resendAadhaarOtp,
    verifyAadhaarOtpAndEnrol,
    requestCommunicationMobileOtp,
    verifyCommunicationMobileOtp,
    getAbhaAddressSuggestions,
    assignPreferredAbhaAddress,
    assertChildAbhaDisabled,
    sessionStore
  };
}
