import { AbdmApiError } from '../abdm/errorNormalizer.js';
import { createGuardianRepository, parseDobToIsoDate } from './guardianRepository.js';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ALLOWED_GENDERS = new Set(['M', 'F', 'O']);

function calculateAgeYears(isoDob) {
  if (!isoDob || !ISO_DATE_RE.test(isoDob)) return null;
  const [y, m, d] = isoDob.split('-').map(Number);
  const now = new Date();
  let age = now.getUTCFullYear() - y;
  const monthDiff = now.getUTCMonth() + 1 - m;
  if (monthDiff < 0 || (monthDiff === 0 && now.getUTCDate() < d)) {
    age -= 1;
  }
  return age;
}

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

  async function fetchAndSyncAbhaProfile(
    { authSessionId = null, enrolmentId = null, guardianId = null },
    actor = null
  ) {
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

    let guardian;
    try {
      guardian = await guardianRepo.upsertGuardianFromAbhaProfile({
        profile,
        createdByOperatorId: actor?.operatorId || null,
        guardianId: guardianId || null
      });
    } catch (err) {
      if (err?.code === 'ABHA_ALREADY_LINKED_TO_OTHER_GUARDIAN') {
        throw new AbdmApiError({
          message: 'This ABHA is already linked to another parent account.',
          httpStatus: 409,
          abdmCode: 'CHIP-ABHA-CONFLICT',
          abdmMessage: 'This ABHA is already linked to another parent account.'
        });
      }
      throw err;
    }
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

  function validateChildInputs({ fullName, dateOfBirth, gender }) {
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
    return {
      fullName: fullName.trim(),
      dateOfBirth: dateOfBirth.trim(),
      gender: normalizedGender
    };
  }

  async function registerChild(
    {
      guardianId = null,
      chipPatientCode = null,
      fullName,
      dateOfBirth,
      gender,
      relationship = 'parent_guardian',
      nomineeRole = 'nominee_guardian',
      parentConsent = false,
      bloodGroup = null,
      notes = null
    },
    actor = null
  ) {
    if (!guardianId) {
      throw new AbdmApiError({
        message: 'A parent or guardian account is required to register a child patient.',
        httpStatus: 400,
        abdmCode: 'CHIP-GUARDIAN-REQUIRED',
        abdmMessage: 'A parent or guardian account is required to register a child patient.'
      });
    }
    const clean = validateChildInputs({ fullName, dateOfBirth, gender });
    const result = await guardianRepo.registerChildIndependent({
      guardianId: guardianId || null,
      chipPatientCode: chipPatientCode ? String(chipPatientCode).trim() : null,
      fullName: clean.fullName,
      dateOfBirth: clean.dateOfBirth,
      gender: clean.gender,
      relationship: typeof relationship === 'string' && relationship.trim() ? relationship.trim() : 'parent_guardian',
      nomineeRole: typeof nomineeRole === 'string' && nomineeRole.trim() ? nomineeRole.trim() : 'nominee_guardian',
      parentConsent: Boolean(parentConsent),
      bloodGroup: bloodGroup ? String(bloodGroup).trim() : null,
      notes: notes ? String(notes).trim() : null,
      createdByOperatorId: actor?.role !== 'admin' ? actor?.operatorId || null : null
    });

    if (result.guardianForbidden) {
      throw new AbdmApiError({
        message: 'Forbidden: you do not have access to this parent account.',
        httpStatus: 403,
        abdmCode: 'RECORD_ACCESS_DENIED',
        abdmMessage: 'Forbidden: you do not have access to this parent account.'
      });
    }
    if (result.guardianNotFound) {
      throw new AbdmApiError({
        message: 'Parent account not found.',
        httpStatus: 404,
        abdmCode: 'CHIP-GUARDIAN-NOT-FOUND',
        abdmMessage: 'Parent account not found.'
      });
    }
    return result;
  }

  async function getChildProfile({ childId }, actor = null) {
    if (!dbPool) {
      throw new AbdmApiError({
        message: 'PostgreSQL is not configured.',
        httpStatus: 503,
        abdmCode: 'CHIP-DB-UNAVAILABLE',
        abdmMessage: 'PostgreSQL is not configured.'
      });
    }
    const result = await guardianRepo.getChildWithGuardians(childId);
    if (!result) {
      throw new AbdmApiError({
        message: 'Child patient record not found.',
        httpStatus: 404,
        abdmCode: 'CHIP-CHILD-NOT-FOUND',
        abdmMessage: 'Child patient record not found.'
      });
    }
    if (
      actor &&
      actor.role !== 'admin' &&
      result.child?.createdByOperatorId &&
      result.child.createdByOperatorId !== actor.operatorId
    ) {
      throw new AbdmApiError({
        message: 'Forbidden: you do not have access to this child patient record.',
        httpStatus: 403,
        abdmCode: 'RECORD_ACCESS_DENIED',
        abdmMessage: 'Forbidden: you do not have access to this child patient record.'
      });
    }
    return result;
  }

  async function associateGuardianToChild(
    {
      childId,
      guardianId,
      relationship = 'parent_guardian',
      nomineeRole = 'secondary_guardian',
      isPrimary = false,
      parentConsent = false
    },
    actor = null
  ) {
    if (!guardianId) {
      throw new AbdmApiError({
        message: 'guardianId is required to associate a guardian with a child.',
        httpStatus: 400,
        abdmCode: 'CHIP-GUARDIAN-ID-REQUIRED',
        abdmMessage: 'guardianId is required.'
      });
    }
    if (dbPool && actor && actor.role !== 'admin') {
      const existing = await guardianRepo.getChildWithGuardians(childId);
      if (existing?.child?.createdByOperatorId && existing.child.createdByOperatorId !== actor.operatorId) {
        throw new AbdmApiError({
          message: 'Forbidden: you do not have access to this child patient record.',
          httpStatus: 403,
          abdmCode: 'RECORD_ACCESS_DENIED',
          abdmMessage: 'Forbidden: you do not have access to this child patient record.'
        });
      }
    }

    const res = await guardianRepo.linkGuardianToChild({
      childId,
      guardianId,
      relationship: typeof relationship === 'string' && relationship.trim() ? relationship.trim() : 'parent_guardian',
      nomineeRole: typeof nomineeRole === 'string' && nomineeRole.trim() ? nomineeRole.trim() : 'secondary_guardian',
      isPrimary: Boolean(isPrimary),
      parentConsent: Boolean(parentConsent)
    });

    if (res.childNotFound) {
      throw new AbdmApiError({
        message: 'Child patient record not found.',
        httpStatus: 404,
        abdmCode: 'CHIP-CHILD-NOT-FOUND',
        abdmMessage: 'Child patient record not found.'
      });
    }
    if (res.guardianNotFound) {
      throw new AbdmApiError({
        message: 'Parent or guardian account not found.',
        httpStatus: 404,
        abdmCode: 'CHIP-GUARDIAN-NOT-FOUND',
        abdmMessage: 'Parent or guardian account not found.'
      });
    }
    return res;
  }

  function checkChildAbhaEligibility({ guardian = null, authSessionId = null, enrolmentId = null } = {}) {
    const integratorType = String(config.abdm.integratorType || 'unconfirmed').toLowerCase();
    const hasBenefitName = Boolean(config.abdm.benefitName && String(config.abdm.benefitName).trim());

    if (integratorType !== 'government' || !hasBenefitName) {
      return {
        eligible: false,
        reasonCode: 'CHIP-CHILD-ABHA-UNAVAILABLE',
        userMessage:
          'Child ABHA creation is not available under the current programme configuration. Your child remains registered in CHIP without an ABHA.'
      };
    }

    if (!authSessionId && !enrolmentId) {
      return {
        eligible: false,
        reasonCode: 'CHIP-PARENT-ABHA-AUTH-REQUIRED',
        userMessage:
          'Please sign in to the parent or guardian ABHA account before creating or syncing a child ABHA.'
      };
    }

    if (guardian?.dateOfBirth) {
      const dobIso =
        guardian.dateOfBirth instanceof Date
          ? guardian.dateOfBirth.toISOString().slice(0, 10)
          : parseDobToIsoDate(String(guardian.dateOfBirth));
      const age = calculateAgeYears(dobIso);
      if (age !== null && age < 18) {
        return {
          eligible: false,
          reasonCode: 'CHIP-PARENT-AGE-INELIGIBLE',
          userMessage:
            'The parent or guardian must be at least 18 years old to create a child ABHA.'
        };
      }
    }

    return {
      eligible: true,
      reasonCode: null,
      userMessage: 'Eligible for NHA-approved child ABHA workflow.'
    };
  }

  async function enrolChildAbha(
    { childId, guardianId = null, authSessionId = null, enrolmentId = null, parentConsent = false },
    actor = null
  ) {
    const childData = dbPool ? await getChildProfile({ childId }, actor) : null;
    const child = childData?.child;
    if (dbPool && !child) {
      throw new AbdmApiError({
        message: 'Child patient record not found.',
        httpStatus: 404,
        abdmCode: 'CHIP-CHILD-NOT-FOUND',
        abdmMessage: 'Child patient record not found.'
      });
    }

    const parentData = guardianId && dbPool ? await guardianRepo.getGuardianWithChildren(guardianId) : null;
    const eligibility = checkChildAbhaEligibility({
      guardian: parentData?.guardian || null,
      authSessionId,
      enrolmentId
    });

    if (!eligibility.eligible) {
      if (dbPool && childId) {
        await guardianRepo.markChildAbhaUnavailable(childId);
      }
      throw new AbdmApiError({
        message: eligibility.userMessage,
        httpStatus: 403,
        abdmCode: eligibility.reasonCode,
        abdmMessage: eligibility.userMessage
      });
    }

    if (parentConsent !== true) {
      throw new AbdmApiError({
        message: 'Explicit parent or guardian consent is required to create a child ABHA.',
        httpStatus: 400,
        abdmCode: 'CHIP-PARENT-CONSENT-REQUIRED',
        abdmMessage: 'Explicit parent or guardian consent is required.'
      });
    }

    const tokenCtx = resolveTokenContext({ authSessionId, enrolmentId });
    const dobIso =
      child?.dateOfBirth instanceof Date
        ? child.dateOfBirth.toISOString().slice(0, 10)
        : String(child?.dateOfBirth || '').slice(0, 10);
    const [yearOfBirth, monthOfBirth, dayOfBirth] = dobIso.split('-');

    const response = await abdmFoundation.callWithGatewayAuth({
      baseUrl: config.abdm.abhaBaseUrl,
      path: '/abha/api/v3/enrollment/enrol/byAadhaar',
      method: 'POST',
      headers: {
        BENEFIT_NAME: config.abdm.benefitName,
        'X-token': `Bearer ${tokenCtx.xToken}`
      },
      body: {
        authData: {
          authMethods: ['child'],
          child: {
            name: child?.fullName,
            dayOfBirth,
            monthOfBirth,
            yearOfBirth,
            gender: child?.gender,
            parentConsent: 'true'
          }
        },
        consent: {
          code: 'abha-enrollment',
          version: '1.4'
        }
      },
      operationType: 'm1_enrol_child_abha',
      milestone: 'M1'
    });

    const profile = response.data?.ABHAProfile;
    if (!profile?.ABHANumber) {
      throw new AbdmApiError({
        message: 'ABDM child ABHA response did not include an ABHA number.',
        httpStatus: 502,
        abdmCode: 'CHIP-ABDM-INVALID-RESPONSE',
        abdmMessage: 'ABDM child ABHA response did not include an ABHA number.',
        requestId: response.requestId
      });
    }

    const phrList = Array.isArray(profile.phrAddress) ? profile.phrAddress : [];
    const childAbhaAddress = profile.preferredAbhaAddress || phrList[0] || null;

    let linked;
    try {
      linked = await guardianRepo.updateChildAbhaLinkage({
        childId,
        childAbhaNumber: profile.ABHANumber,
        childAbhaAddress,
        abhaStatus: 'linked',
        abhaVerified: true,
        verificationMethod: 'abdm_child_enrol'
      });
    } catch (err) {
      if (err?.code === 'GUARDIAN_CHILD_ABHA_MISMATCH') {
        throw new AbdmApiError({
          message: 'Parent ABHA cannot be assigned to a child patient record.',
          httpStatus: 400,
          abdmCode: 'GUARDIAN_CHILD_ABHA_MISMATCH',
          abdmMessage: err.message
        });
      }
      throw err;
    }

    return {
      ...linked,
      isNew: Boolean(response.data?.isNew),
      message: 'Child ABHA created and linked to the child patient profile.'
    };
  }

  async function syncChildrenFromParentAbha(
    { guardianId = null, authSessionId = null, enrolmentId = null },
    actor = null
  ) {
    const parentData = guardianId && dbPool ? await guardianRepo.getGuardianWithChildren(guardianId) : null;
    const eligibility = checkChildAbhaEligibility({
      guardian: parentData?.guardian || null,
      authSessionId,
      enrolmentId
    });
    if (!eligibility.eligible) {
      throw new AbdmApiError({
        message: eligibility.userMessage,
        httpStatus: 403,
        abdmCode: eligibility.reasonCode,
        abdmMessage: eligibility.userMessage
      });
    }

    const tokenCtx = resolveTokenContext({ authSessionId, enrolmentId });
    const response = await abdmFoundation.callWithGatewayAuth({
      baseUrl: config.abdm.abhaBaseUrl,
      path: '/abha/api/v3/enrollment/profile/children',
      method: 'GET',
      headers: {
        BENEFIT_NAME: config.abdm.benefitName,
        'X-token': `Bearer ${tokenCtx.xToken}`
      },
      operationType: 'm1_list_children_abha',
      milestone: 'M1',
      idempotent: true
    });

    const abdmChildren = Array.isArray(response.data?.children) ? response.data.children : [];
    const localChildren = parentData?.children || [];
    const matched = [];

    for (const remoteChild of abdmChildren) {
      if (!remoteChild?.ABHANumber) continue;
      const remoteDob = parseDobToIsoDate(String(remoteChild.dateOfBirth || ''));
      const localMatch = localChildren.find((lc) => {
        const lcDob =
          lc.dateOfBirth instanceof Date
            ? lc.dateOfBirth.toISOString().slice(0, 10)
            : String(lc.dateOfBirth || '').slice(0, 10);
        return (
          lc.fullName?.trim().toLowerCase() === String(remoteChild.name || '').trim().toLowerCase() &&
          (!remoteDob || lcDob === remoteDob)
        );
      });

      if (localMatch) {
        const updated = await guardianRepo.updateChildAbhaLinkage({
          childId: localMatch.id,
          childAbhaNumber: remoteChild.ABHANumber,
          childAbhaAddress: remoteChild.phrAddress || null,
          abhaStatus: 'verified',
          abhaVerified: true,
          verificationMethod: 'abdm_child_list'
        });
        matched.push(updated);
      }
    }

    return {
      retrievedCount: abdmChildren.length,
      linkedCount: matched.length,
      linkedChildren: matched
    };
  }

  async function linkVerifiedChildAbha(
    { childId, childAuthSessionId = null, childEnrolmentId = null },
    actor = null
  ) {
    if (!childAuthSessionId && !childEnrolmentId) {
      throw new AbdmApiError({
        message:
          'An existing child ABHA cannot be linked without completing official ABDM verification first.',
        httpStatus: 400,
        abdmCode: 'CHIP-CHILD-ABHA-VERIFICATION-REQUIRED',
        abdmMessage: 'Official ABDM verification is required before linking a child ABHA.'
      });
    }

    const childData = dbPool ? await getChildProfile({ childId }, actor) : null;
    if (dbPool && !childData?.child) {
      throw new AbdmApiError({
        message: 'Child patient record not found.',
        httpStatus: 404,
        abdmCode: 'CHIP-CHILD-NOT-FOUND',
        abdmMessage: 'Child patient record not found.'
      });
    }

    const tokenCtx = resolveTokenContext({
      authSessionId: childAuthSessionId,
      enrolmentId: childEnrolmentId
    });
    const response = await abdmFoundation.callWithGatewayAuth({
      baseUrl: config.abdm.abhaBaseUrl,
      path: '/abha/api/v3/profile/account',
      method: 'GET',
      headers: {
        'X-token': `Bearer ${tokenCtx.xToken}`
      },
      operationType: 'm1_verify_existing_child_abha',
      milestone: 'M1',
      idempotent: true
    });

    const profile = response.data;
    if (!profile?.ABHANumber) {
      throw new AbdmApiError({
        message: 'Verified ABDM profile did not include an ABHA number.',
        httpStatus: 502,
        abdmCode: 'CHIP-ABDM-INVALID-RESPONSE',
        abdmMessage: 'Verified ABDM profile did not include an ABHA number.'
      });
    }

    const phrList = Array.isArray(profile.phrAddress) ? profile.phrAddress : [];
    const childAbhaAddress = profile.preferredAbhaAddress || phrList[0] || null;

    let linked;
    try {
      linked = await guardianRepo.updateChildAbhaLinkage({
        childId,
        childAbhaNumber: profile.ABHANumber,
        childAbhaAddress,
        abhaStatus: 'verified',
        abhaVerified: true,
        verificationMethod: 'abdm_abha_login'
      });
    } catch (err) {
      if (err?.code === 'GUARDIAN_CHILD_ABHA_MISMATCH') {
        throw new AbdmApiError({
          message: 'A parent or guardian ABHA cannot be linked as the child patient ABHA.',
          httpStatus: 400,
          abdmCode: 'GUARDIAN_CHILD_ABHA_MISMATCH',
          abdmMessage: err.message
        });
      }
      if (err?.code === 'TAGGING_UNIQUEPATIENTID_UNIQUEABHANUMBER') {
        throw new AbdmApiError({
          message: 'This ABHA is already linked to another child patient profile.',
          httpStatus: 409,
          abdmCode: 'TAGGING_UNIQUEPATIENTID_UNIQUEABHANUMBER',
          abdmMessage: err.message
        });
      }
      throw err;
    }

    return {
      ...linked,
      message: 'Existing child ABHA verified and linked to the child patient profile.'
    };
  }

  async function listGuardians(actor = null) {
    const guardians = await guardianRepo.listGuardians(actor);
    return { guardians };
  }

  return {
    fetchAndSyncAbhaProfile,
    listGuardians,
    getGuardianSummary,
    registerChildForGuardian,
    registerChild,
    getChildProfile,
    associateGuardianToChild,
    checkChildAbhaEligibility,
    enrolChildAbha,
    syncChildrenFromParentAbha,
    linkVerifiedChildAbha
  };
}
