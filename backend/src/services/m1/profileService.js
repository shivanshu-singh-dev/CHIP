import { AbdmApiError } from '../abdm/errorNormalizer.js';
import { createGuardianRepository } from './guardianRepository.js';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ALLOWED_GENDERS = new Set(['M', 'F', 'O']);

/**
 * Implements Phase 5 ABHA profile retrieval (`GET /abha/api/v3/profile/account`)
 * and Guardian-to-Child internal record association.
 */
export function createM1ProfileService({
  config,
  abdmFoundation,
  authService,
  enrolmentService,
  dbPool = null,
  logger = null,
  guardianRepo = createGuardianRepository({ dbPool, logger })
}) {
  function resolveTokenContext({ authSessionId = null, enrolmentId = null }) {
    if (authSessionId) {
      const authSession = authService.userSessionStore.getSession(authSessionId);
      if (!authSession || !authSession.xToken) {
        throw new AbdmApiError({
          message: 'Authenticated ABHA user session not found.',
          httpStatus: 404,
          abdmCode: 'CHIP-USER-SESSION-NOT-FOUND',
          abdmMessage: 'Authenticated ABHA user session not found.'
        });
      }
      return {
        xToken: authSession.xToken,
        refreshFn: () => authService.refreshUserToken({ authSessionId }),
        getLatestXToken: () => authService.userSessionStore.getSession(authSessionId)?.xToken
      };
    }

    if (enrolmentId) {
      const enrolSession = enrolmentService.sessionStore.getSession(enrolmentId);
      if (!enrolSession || !enrolSession.tokens?.token) {
        throw new AbdmApiError({
          message: 'Enrolment user token not found.',
          httpStatus: 404,
          abdmCode: 'CHIP-USER-SESSION-NOT-FOUND',
          abdmMessage: 'Enrolment user token not found.'
        });
      }
      return {
        xToken: enrolSession.tokens.token,
        refreshFn: null,
        getLatestXToken: () => enrolSession.tokens?.token
      };
    }

    throw new AbdmApiError({
      message: 'Either authSessionId or enrolmentId is required.',
      httpStatus: 400,
      abdmCode: 'CHIP-SESSION-ID-REQUIRED',
      abdmMessage: 'Either authSessionId or enrolmentId is required.'
    });
  }

  async function fetchAndSyncAbhaProfile({ authSessionId = null, enrolmentId = null }, actor = null) {
    const tokenCtx = resolveTokenContext({ authSessionId, enrolmentId });
    let activeXToken = tokenCtx.xToken;
    let response = null;

    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        response = await abdmFoundation.callWithGatewayAuth({
          baseUrl: config.abdm.abhaBaseUrl,
          path: '/abha/api/v3/profile/account',
          method: 'GET',
          headers: {
            'X-token': `Bearer ${activeXToken}`
          },
          operationType: 'm1_get_abha_profile',
          milestone: 'M1',
          idempotent: true
        });
        break;
      } catch (err) {
        const isExpiredUserToken =
          err instanceof AbdmApiError &&
          (err.httpStatus === 401 || err.abdmCode === 'ABDM-1094');
        if (isExpiredUserToken && attempt === 1 && tokenCtx.refreshFn) {
          await tokenCtx.refreshFn();
          activeXToken = tokenCtx.getLatestXToken();
          continue;
        }
        throw err;
      }
    }

    const profile = response.data;
    if (!profile?.ABHANumber) {
      throw new AbdmApiError({
        message: 'ABDM profile response missing ABHANumber.',
        httpStatus: 502,
        abdmCode: 'CHIP-ABDM-INVALID-RESPONSE',
        abdmMessage: 'ABDM profile response missing ABHANumber.',
        requestId: response.requestId
      });
    }

    const guardian = await guardianRepo.upsertGuardianFromAbhaProfile({
      profile,
      createdByOperatorId: actor?.operatorId || null
    });
    const withChildren = dbPool ? await guardianRepo.getGuardianWithChildren(guardian.id) : null;

    return {
      guardian: {
        id: guardian.id,
        abhaNumber: guardian.abhaNumber,
        preferredAbhaAddress: guardian.preferredAbhaAddress,
        fullName: guardian.fullName,
        dob:
          profile.dob ||
          [profile.dayOfBirth, profile.monthOfBirth, profile.yearOfBirth]
            .filter(Boolean)
            .join('-') ||
          null,
        gender: profile.gender || null,
        mobileMasked: profile.mobile || null,
        kycVerified: Boolean(profile.kycVerified),
        verificationStatus: profile.verificationStatus || null,
        abhaStatus: profile.abhaStatus || null,
        persisted: guardian.persisted
      },
      children: withChildren?.children || []
    };
  }

  async function getGuardianSummary({ guardianId }, actor = null) {
    if (!dbPool) {
      throw new AbdmApiError({
        message: 'PostgreSQL is not configured.',
        httpStatus: 503,
        abdmCode: 'CHIP-DB-UNAVAILABLE',
        abdmMessage: 'PostgreSQL is not configured.'
      });
    }
    const result = await guardianRepo.getGuardianWithChildren(guardianId);
    if (!result) {
      throw new AbdmApiError({
        message: 'Guardian record not found.',
        httpStatus: 404,
        abdmCode: 'CHIP-GUARDIAN-NOT-FOUND',
        abdmMessage: 'Guardian record not found.'
      });
    }
    if (
      actor &&
      actor.role !== 'admin' &&
      result.guardian?.createdByOperatorId &&
      result.guardian.createdByOperatorId !== actor.operatorId
    ) {
      throw new AbdmApiError({
        message: 'Forbidden: you do not have access to this guardian record.',
        httpStatus: 403,
        abdmCode: 'RECORD_ACCESS_DENIED',
        abdmMessage: 'Forbidden: you do not have access to this guardian record.'
      });
    }
    return result;
  }

  async function registerChildForGuardian({
    guardianId,
    chipPatientCode = null,
    fullName,
    dateOfBirth,
    gender,
    relationship = 'parent_guardian'
  }, actor = null) {
    if (typeof fullName !== 'string' || !fullName.trim()) {
      throw new AbdmApiError({
        message: 'Child fullName is required.',
        httpStatus: 400,
        abdmCode: 'CHIP-INVALID-CHILD-DATA',
        abdmMessage: 'Child fullName is required.'
      });
    }
    if (typeof dateOfBirth !== 'string' || !ISO_DATE_RE.test(dateOfBirth.trim())) {
      throw new AbdmApiError({
        message: 'Child dateOfBirth must be in YYYY-MM-DD format.',
        httpStatus: 400,
        abdmCode: 'CHIP-INVALID-CHILD-DATA',
        abdmMessage: 'Child dateOfBirth must be in YYYY-MM-DD format.'
      });
    }
    const normalizedGender = typeof gender === 'string' ? gender.trim().toUpperCase() : '';
    if (!ALLOWED_GENDERS.has(normalizedGender)) {
      throw new AbdmApiError({
        message: 'Child gender must be M, F, or O.',
        httpStatus: 400,
        abdmCode: 'CHIP-INVALID-CHILD-DATA',
        abdmMessage: 'Child gender must be M, F, or O.'
      });
    }

    const result = await guardianRepo.registerOrLinkChildToGuardian({
      guardianId,
      chipPatientCode: chipPatientCode ? String(chipPatientCode).trim() : null,
      fullName: fullName.trim(),
      dateOfBirth: dateOfBirth.trim(),
      gender: normalizedGender,
      relationship: typeof relationship === 'string' && relationship.trim()
        ? relationship.trim()
        : 'parent_guardian',
      createdByOperatorId: actor?.role !== 'admin' ? actor?.operatorId || null : null
    });

    if (result.guardianForbidden) {
      throw new AbdmApiError({
        message: 'Forbidden: you do not have access to this guardian record.',
        httpStatus: 403,
        abdmCode: 'RECORD_ACCESS_DENIED',
        abdmMessage: 'Forbidden: you do not have access to this guardian record.'
      });
    }

    if (result.guardianNotFound) {
      throw new AbdmApiError({
        message: 'Guardian record not found.',
        httpStatus: 404,
        abdmCode: 'CHIP-GUARDIAN-NOT-FOUND',
        abdmMessage: 'Guardian record not found.'
      });
    }

    return result;
  }

  return {
    fetchAndSyncAbhaProfile,
    getGuardianSummary,
    registerChildForGuardian
  };
}
