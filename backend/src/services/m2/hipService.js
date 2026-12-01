import crypto from 'node:crypto';
import { encryptHealthInformation } from './fideliusCrypto.js';
import { validateDataPushUrl } from '../../utils/validation.js';

function sanitizeAbhaNumberForV3(abhaNumber) {
  const digits = String(abhaNumber || '').replace(/\D/g, '');
  if (digits.length !== 14) return undefined;
  return Number(digits);
}

function hashOtp(otp) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(otp || ''), salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

function verifyOtpHash(otp, stored) {
  if (!otp || typeof stored !== 'string' || !stored.includes(':')) {
    return false;
  }
  const [salt, expectedHex] = stored.split(':');
  if (!salt || !expectedHex) return false;
  const actual = crypto.scryptSync(String(otp), salt, 32);
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export function createHipService({
  config,
  abdmFoundation,
  hipRepository,
  recordRepository,
  fetchImpl = fetch,
  otpGenerator = () => String(crypto.randomInt(100000, 1000000)),
  otpDeliveryFn = null
}) {
  function getReadiness() {
    const hipConfigured = Boolean(config.abdm.hipConfigured);
    const callbackConfigured = Boolean(config.abdm.bridgeCallbackUrl);
    const blockers = [];
    const warnings = [];

    if (!hipConfigured) {
      blockers.push('ABDM_HIP_ID is not configured (set a valid HFR/HIP Facility ID in .env).');
    }
    if (!callbackConfigured) {
      warnings.push(
        'ABDM_BRIDGE_CALLBACK_URL is not configured; outbound calls may be accepted (202) but ABDM callbacks will have nowhere to arrive.'
      );
    }

    return {
      hipId: config.abdm.hipId || null,
      hfrId: config.abdm.hfrId || null,
      hipName: config.abdm.hipName,
      hipConfigured,
      bridgeCallbackUrl: config.abdm.bridgeCallbackUrl || null,
      callbackConfigured,
      allowUnverifiedGuardianLinking: Boolean(config.abdm.allowUnverifiedGuardianLinking),
      blockers,
      warnings
    };
  }

  function assertHipConfigured() {
    const readiness = getReadiness();
    if (!readiness.hipConfigured) {
      const err = new Error(readiness.blockers[0]);
      err.status = 400;
      err.code = 'HIP_ID_NOT_CONFIGURED';
      throw err;
    }
    return readiness;
  }

  async function validateChildAbhaPolicy(childId, abhaAddress) {
    if (!childId) return null;
    const child = await recordRepository.getChildById(childId);
    if (!child) {
      const err = new Error('Child not found.');
      err.status = 404;
      throw err;
    }
    if (
      abhaAddress &&
      child.guardian_abha_address &&
      child.guardian_abha_address.toLowerCase() === abhaAddress.toLowerCase() &&
      !config.abdm.allowUnverifiedGuardianLinking
    ) {
      const err = new Error(
        'Guardian ABHA Address cannot be silently used as the child ABHA Address. Create/link the child ABHA first or enable ABDM_ALLOW_UNVERIFIED_GUARDIAN_LINKING explicitly.'
      );
      err.status = 400;
      err.code = 'GUARDIAN_CHILD_ABHA_MISMATCH';
      throw err;
    }
    return child;
  }

  async function sendGatewayPost({ path, body, extraHeaders = {}, operationType, requestId }) {
    return abdmFoundation.callWithGatewayAuth({
      baseUrl: config.abdm.gatewayBaseUrl,
      path,
      method: 'POST',
      headers: {
        'REQUEST-ID': requestId,
        TIMESTAMP: new Date().toISOString(),
        'X-CM-ID': config.abdm.cmId,
        'X-HIP-ID': config.abdm.hipId,
        ...extraHeaders
      },
      body,
      operationType,
      milestone: 'M2'
    });
  }

  return {
    getReadiness,

    async getDashboardState() {
      const [linkTokens, linkRequests, consents, dataRequests, callbackDeliveries] = await Promise.all([
        hipRepository.listLinkTokens(),
        hipRepository.listLinkRequests(),
        hipRepository.listConsents(),
        hipRepository.listDataRequests(),
        hipRepository.listCallbackDeliveries()
      ]);
      return {
        readiness: getReadiness(),
        linkTokens,
        linkRequests,
        consents,
        dataRequests,
        callbackDeliveries
      };
    },

    async generateLinkToken({ childId, abhaAddress, abhaNumber, name, gender, yearOfBirth, forceRefresh = false }) {
      const readiness = assertHipConfigured();
      if (!abhaAddress || !name || !gender || !yearOfBirth) {
        const err = new Error('abhaAddress, name, gender, and yearOfBirth are required.');
        err.status = 400;
        throw err;
      }

      await validateChildAbhaPolicy(childId, abhaAddress);

      if (!forceRefresh) {
        const existing = await hipRepository.findActiveLinkToken({
          abhaAddress,
          hipId: config.abdm.hipId
        });
        if (existing) {
          return {
            status: 'reused',
            reused: true,
            linkToken: {
              id: existing.id,
              abhaAddress: existing.abha_address,
              expiresAt: existing.expires_at,
              status: existing.status
            }
          };
        }

        const recentRefusal = await hipRepository.findRecentRefusedLinkToken({
          abhaAddress,
          hipId: config.abdm.hipId,
          windowSeconds: 90
        });
        if (recentRefusal) {
          const err = new Error(
            `Recent link token request was refused (${recentRefusal.error_code || 'ABDM-1092'}: ${recentRefusal.error_message || 'duplicate window active'}). Wait before retrying.`
          );
          err.status = 409;
          err.code = 'DUPLICATE_REFUSED_REQUEST';
          throw err;
        }
      }

      const requestId = crypto.randomUUID();
      await hipRepository.createLinkTokenRequest({
        childId,
        abhaAddress,
        abhaNumber,
        hipId: config.abdm.hipId,
        requestId
      });
      await hipRepository.createLinkRequest({
        flowType: 'hip_initiated',
        requestId,
        abhaAddress,
        childId,
        status: 'sent'
      });

      const payload = {
        ...(sanitizeAbhaNumberForV3(abhaNumber) ? { abhaNumber: sanitizeAbhaNumberForV3(abhaNumber) } : {}),
        abhaAddress,
        name,
        gender: String(gender).toUpperCase(),
        yearOfBirth: Number(yearOfBirth)
      };

      try {
        const res = await sendGatewayPost({
          path: '/api/hiecm/v3/token/generate-token',
          body: payload,
          operationType: 'm2_generate_link_token',
          requestId
        });
        await hipRepository.updateLinkRequest({
          requestId,
          status: 'accepted_waiting',
          httpStatus: res.status
        });
        return {
          status: 'accepted_waiting',
          reused: false,
          requestId,
          warnings: readiness.warnings
        };
      } catch (err) {
        await hipRepository.updateLinkTokenOutcome({
          requestId,
          status: 'refused',
          errorCode: err.abdmCode || err.code || 'ABDM_ERROR',
          errorMessage: err.message
        });
        await hipRepository.updateLinkRequest({
          requestId,
          status: 'refused',
          httpStatus: err.status || 400,
          errorCode: err.abdmCode || err.code || 'ABDM_ERROR',
          errorMessage: err.message
        });
        throw err;
      }
    },

    async linkCareContexts({ childId, abhaAddress, abhaNumber, careContextReferences }) {
      const readiness = assertHipConfigured();
      if (!abhaAddress || !Array.isArray(careContextReferences) || careContextReferences.length === 0) {
        const err = new Error('abhaAddress and at least one careContextReferences item are required.');
        err.status = 400;
        throw err;
      }

      const child = await validateChildAbhaPolicy(childId, abhaAddress);
      const tokenRow = await hipRepository.findActiveLinkToken({
        abhaAddress,
        hipId: config.abdm.hipId
      });
      if (!tokenRow?.link_token) {
        const err = new Error('No active link token found for this ABHA Address. Generate a link token first.');
        err.status = 400;
        err.code = 'LINK_TOKEN_REQUIRED';
        throw err;
      }

      const contexts = await recordRepository.getCareContextsByReferences(careContextReferences);
      if (contexts.length === 0) {
        const err = new Error('No matching care contexts found.');
        err.status = 404;
        throw err;
      }

      // Group by hiType per ABDM /api/hiecm/hip/v3/link/carecontext schema
      const byHiType = new Map();
      for (const cc of contexts) {
        if (!byHiType.has(cc.hi_type)) {
          byHiType.set(cc.hi_type, []);
        }
        byHiType.get(cc.hi_type).push({
          referenceNumber: cc.reference_number,
          display: cc.display
        });
      }

      const patientGroups = [...byHiType.entries()].map(([hiType, items]) => ({
        referenceNumber: contexts[0].patient_reference,
        display: child ? `${child.full_name} (${contexts[0].patient_reference})` : contexts[0].patient_reference,
        careContexts: items,
        hiType,
        count: items.length
      }));

      const requestId = crypto.randomUUID();
      await hipRepository.createLinkRequest({
        flowType: 'hip_initiated',
        requestId,
        abhaAddress,
        childId: contexts[0].child_id,
        careContextRefs: careContextReferences,
        status: 'sent'
      });

      const body = {
        ...(sanitizeAbhaNumberForV3(abhaNumber) ? { abhaNumber: sanitizeAbhaNumberForV3(abhaNumber) } : {}),
        abhaAddress,
        patient: patientGroups
      };

      try {
        const res = await sendGatewayPost({
          path: '/api/hiecm/hip/v3/link/carecontext',
          body,
          extraHeaders: { 'X-LINK-TOKEN': tokenRow.link_token },
          operationType: 'm2_hip_link_carecontext',
          requestId
        });
        await hipRepository.updateCareContextsLinkStatus({
          referenceNumbers: careContextReferences,
          linkStatus: 'link_pending',
          abhaAddress
        });
        await hipRepository.updateLinkRequest({
          requestId,
          status: 'accepted_waiting',
          httpStatus: res.status
        });
        return {
          status: 'accepted_waiting',
          requestId,
          careContextReferences,
          warnings: readiness.warnings
        };
      } catch (err) {
        await hipRepository.updateLinkRequest({
          requestId,
          status: 'refused',
          httpStatus: err.status || 400,
          errorCode: err.abdmCode || err.code || 'ABDM_ERROR',
          errorMessage: err.message
        });
        throw err;
      }
    },

    async notifyContextChange({ abhaAddress, careContextReference, hiTypes }) {
      assertHipConfigured();
      const contexts = await recordRepository.getCareContextsByReferences([careContextReference]);
      if (!contexts[0]) {
        const err = new Error('Care context not found.');
        err.status = 404;
        throw err;
      }
      const requestId = crypto.randomUUID();
      await hipRepository.createLinkRequest({
        flowType: 'context_notify',
        requestId,
        abhaAddress,
        childId: contexts[0].child_id,
        careContextRefs: [careContextReference],
        status: 'sent'
      });

      const res = await sendGatewayPost({
        path: '/api/hiecm/hip/v3/link/context/notify',
        body: {
          notification: {
            patient: { id: abhaAddress },
            careContext: {
              patientReference: contexts[0].patient_reference,
              careContextReference
            },
            hiTypes: Array.isArray(hiTypes) && hiTypes.length > 0 ? hiTypes : [contexts[0].hi_type],
            date: new Date().toISOString(),
            hip: { id: config.abdm.hipId }
          }
        },
        operationType: 'm2_link_context_notify',
        requestId
      });

      await hipRepository.updateLinkRequest({
        requestId,
        status: 'accepted_waiting',
        httpStatus: res.status
      });
      return { status: 'accepted_waiting', requestId };
    },

    async sendSmsNotification({ phoneNo }) {
      assertHipConfigured();
      if (!phoneNo) {
        const err = new Error('phoneNo is required.');
        err.status = 400;
        throw err;
      }
      const requestId = crypto.randomUUID();
      await hipRepository.createLinkRequest({
        flowType: 'sms_notify',
        requestId,
        status: 'sent'
      });
      const res = await sendGatewayPost({
        path: '/api/hiecm/hip/v3/link/patient/links/sms/notify2',
        body: {
          notification: {
            phoneNo,
            hip: {
              id: config.abdm.hipId,
              name: config.abdm.hipName
            }
          }
        },
        operationType: 'm2_sms_notify',
        requestId
      });
      await hipRepository.updateLinkRequest({
        requestId,
        status: 'accepted_waiting',
        httpStatus: res.status
      });
      return { status: 'accepted_waiting', requestId };
    },

    // --- Inbound ABDM Callback Handlers ---

    async handleOnGenerateToken(body) {
      const requestId = body?.response?.requestId;
      if (!requestId) {
        const err = new Error('response.requestId is required.');
        err.status = 400;
        throw err;
      }
      if (body.error) {
        await hipRepository.updateLinkTokenOutcome({
          requestId,
          status: 'refused',
          errorCode: body.error.code,
          errorMessage: body.error.message
        });
        await hipRepository.updateLinkRequest({
          requestId,
          status: 'answered',
          errorCode: body.error.code,
          errorMessage: body.error.message,
          callbackPayload: body
        });
        return { status: 'refused', requestId };
      }

      const expiresAt = new Date(Date.now() + 180 * 24 * 60 * 60 * 1000).toISOString();
      await hipRepository.updateLinkTokenOutcome({
        requestId,
        status: 'active',
        linkToken: body.linkToken,
        expiresAt
      });
      await hipRepository.updateLinkRequest({
        requestId,
        status: 'answered',
        callbackPayload: { abhaAddress: body.abhaAddress, hasLinkToken: Boolean(body.linkToken) }
      });
      return { status: 'active', requestId, expiresAt };
    },

    async handleOnCareContext(body) {
      const requestId = body?.response?.requestId;
      if (!requestId) {
        const err = new Error('response.requestId is required.');
        err.status = 400;
        throw err;
      }
      const reqRow = await hipRepository.getLinkRequestByRequestId(requestId);
      const refs = Array.isArray(reqRow?.care_context_refs) ? reqRow.care_context_refs : [];

      if (body.error) {
        if (refs.length > 0) {
          await hipRepository.updateCareContextsLinkStatus({
            referenceNumbers: refs,
            linkStatus: 'failed'
          });
        }
        await hipRepository.updateLinkRequest({
          requestId,
          status: 'answered',
          errorCode: body.error.code,
          errorMessage: body.error.message,
          callbackPayload: body
        });
        return { status: 'failed', requestId };
      }

      if (refs.length > 0) {
        await hipRepository.updateCareContextsLinkStatus({
          referenceNumbers: refs,
          linkStatus: 'linked',
          abhaAddress: body.abhaAddress || reqRow?.abha_address
        });
      }
      await hipRepository.updateLinkRequest({
        requestId,
        status: 'answered',
        callbackPayload: body
      });
      return { status: 'linked', requestId };
    },

    async handleUserDiscover(body, inboundRequestId, inboundHiuId = null) {
      const { transactionId, patient = {} } = body || {};
      const abhaAddress = patient.id || '';
      const mobileIdent = [...(patient.verifiedIdentifiers || []), ...(patient.unverifiedIdentifiers || [])].find(
        (i) => String(i.type).toUpperCase() === 'MOBILE' || String(i.type).toUpperCase() === 'MR'
      );
      const contexts = await hipRepository.findDiscoverableCareContexts({
        abhaAddress,
        mobile: mobileIdent?.value || '',
        name: patient.name || ''
      });

      const requestId = crypto.randomUUID();
      await hipRepository.createLinkRequest({
        flowType: 'user_discover',
        requestId,
        transactionId,
        abhaAddress,
        careContextRefs: contexts.map((c) => c.reference_number),
        status: 'answered',
        callbackPayload: { inboundRequestId, matchedCount: contexts.length }
      });

      const byHiType = new Map();
      for (const cc of contexts) {
        if (!byHiType.has(cc.hi_type)) byHiType.set(cc.hi_type, []);
        byHiType.get(cc.hi_type).push({ referenceNumber: cc.reference_number, display: cc.display });
      }

      const onDiscoverBody = {
        transactionId,
        ...(contexts.length > 0
          ? {
              patient: [...byHiType.entries()].map(([hiType, items]) => ({
                referenceNumber: contexts[0].patient_reference,
                display: contexts[0].child_name,
                careContexts: items,
                hiType,
                count: items.length
              })),
              matchedBy: [contexts[0].child_abha_number ? 'ABHA' : 'MOBILE']
            }
          : {
              error: { code: 'ABDM-1001', message: 'No matching unlinked care contexts found.' }
            }),
        response: { requestId: inboundRequestId || transactionId }
      };

      if (config.abdm.hipConfigured && config.abdm.credentialsConfigured) {
        await sendGatewayPost({
          path: '/api/hiecm/user-initiated-linking/v3/patient/care-context/on-discover',
          body: onDiscoverBody,
          extraHeaders: inboundHiuId ? { 'X-HIU-ID': inboundHiuId } : {},
          operationType: 'm2_user_on_discover',
          requestId
        }).catch(() => null);
      }

      return { requestId, matchedCount: contexts.length, onDiscoverBody };
    },

    async handleUserLinkInit(body, inboundRequestId) {
      const { transactionId, abhaAddress, patient = [] } = body || {};
      const linkRefNumber = crypto.randomUUID();
      const otp = String(otpGenerator());
      const otpExpiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
      const requestId = crypto.randomUUID();
      const refs = patient.flatMap((p) => (p.careContexts || []).map((c) => c.referenceNumber));

      await hipRepository.createLinkRequest({
        flowType: 'user_init',
        requestId,
        transactionId,
        linkRefNumber,
        abhaAddress,
        careContextRefs: refs,
        status: 'answered',
        otpCodeHash: hashOtp(otp),
        otpExpiresAt
      });

      if (typeof otpDeliveryFn === 'function') {
        await otpDeliveryFn({ abhaAddress, linkRefNumber, otp, expiresAt: otpExpiresAt });
      }

      const onInitBody = {
        transactionId,
        link: {
          referenceNumber: linkRefNumber,
          authenticationType: 'DIRECT',
          meta: {
            communicationMedium: 'MOBILE',
            communicationHint: 'OTP',
            communicationExpiry: otpExpiresAt
          }
        },
        response: { requestId: inboundRequestId || transactionId }
      };

      if (config.abdm.hipConfigured && config.abdm.credentialsConfigured) {
        await sendGatewayPost({
          path: '/api/hiecm/user-initiated-linking/v3/link/care-context/on-init',
          body: onInitBody,
          operationType: 'm2_user_on_init',
          requestId
        }).catch(() => null);
      }

      return { requestId, linkRefNumber, onInitBody, otpDeliveryConfigured: typeof otpDeliveryFn === 'function' };
    },

    async handleUserLinkConfirm(body, inboundRequestId) {
      const { confirmation = {} } = body || {};
      const otpResult = await hipRepository.verifyAndConsumeLinkOtp({
        linkRefNumber: confirmation.linkRefNumber,
        verifyHashFn: (storedHash) => verifyOtpHash(confirmation.token, storedHash)
      });

      if (otpResult.status === 'not_found') {
        const err = new Error('Unknown linkRefNumber.');
        err.status = 404;
        throw err;
      }

      const initReq = otpResult.row;
      const otpMatches = otpResult.status === 'valid';
      const refs = Array.isArray(initReq.care_context_refs) ? initReq.care_context_refs : [];
      const requestId = crypto.randomUUID();

      let onConfirmBody;
      if (!otpMatches) {
        const reasonMap = {
          already_used: 'OTP token has already been used.',
          expired: 'OTP token has expired.',
          too_many_attempts: 'Maximum OTP verification attempts exceeded.',
          invalid: 'Invalid OTP token.'
        };
        onConfirmBody = {
          error: { code: 'ABDM-1003', message: reasonMap[otpResult.status] || 'Invalid OTP token.' },
          response: { requestId: inboundRequestId || requestId }
        };
      } else {
        const linkedContexts = await hipRepository.updateCareContextsLinkStatus({
          referenceNumbers: refs,
          linkStatus: 'linked',
          abhaAddress: initReq.abha_address
        });
        onConfirmBody = {
          patient: [
            {
              referenceNumber: linkedContexts[0]?.patient_reference || initReq.abha_address,
              display: linkedContexts[0]?.display || 'Linked Care Contexts',
              careContexts: linkedContexts.map((c) => ({
                referenceNumber: c.reference_number,
                display: c.display
              })),
              hiType: linkedContexts[0]?.hi_type || 'ImmunizationRecord',
              count: linkedContexts.length
            }
          ],
          response: { requestId: inboundRequestId || requestId }
        };
      }

      await hipRepository.createLinkRequest({
        flowType: 'user_confirm',
        requestId,
        transactionId: initReq.transaction_id,
        linkRefNumber: confirmation.linkRefNumber,
        abhaAddress: initReq.abha_address,
        careContextRefs: refs,
        status: otpMatches ? 'answered' : 'refused'
      });

      if (config.abdm.hipConfigured && config.abdm.credentialsConfigured) {
        await sendGatewayPost({
          path: '/api/hiecm/user-initiated-linking/v3/link/care-context/on-confirm',
          body: onConfirmBody,
          operationType: 'm2_user_on_confirm',
          requestId
        }).catch(() => null);
      }

      return { requestId, confirmed: otpMatches, onConfirmBody };
    },

    async handleConsentNotify(body, inboundRequestId) {
      const notification = body?.notification || {};
      const detail = notification.consentDetail || {};
      const consentId = notification.consentId || detail.consentId;
      if (!consentId) {
        const err = new Error('consentId is required in consent notify payload.');
        err.status = 400;
        throw err;
      }

      const consent = await hipRepository.upsertConsent({
        consentId,
        requestId: inboundRequestId,
        status: notification.status || 'GRANTED',
        patientAbhaAddress: detail.patient?.id || '',
        hipId: detail.hip?.id || config.abdm.hipId || 'UNKNOWN',
        hiuId: detail.hiu?.id || null,
        hiTypes: detail.hiTypes || [],
        careContextRefs: (detail.careContexts || []).map((c) => c.careContextReference),
        dateFrom: detail.permission?.dateRange?.from || null,
        dateTo: detail.permission?.dateRange?.to || null,
        dataEraseAt: detail.permission?.dataEraseAt || null,
        rawDetail: notification
      });

      const onNotifyBody = {
        acknowledgement: {
          status: 'OK',
          consentId
        },
        response: {
          requestId: inboundRequestId || crypto.randomUUID()
        }
      };

      if (config.abdm.hipConfigured && config.abdm.credentialsConfigured) {
        await sendGatewayPost({
          path: '/api/hiecm/consent/v3/request/hip/on-notify',
          body: onNotifyBody,
          operationType: 'm2_consent_hip_on_notify',
          requestId: crypto.randomUUID()
        }).catch(() => null);
      }

      return { consent, onNotifyBody };
    },

    async handleHealthInfoRequest(body, inboundRequestId) {
      const { transactionId, hiRequest = {} } = body || {};
      const consentId = hiRequest.consent?.id;
      if (!transactionId || !consentId || !hiRequest.dataPushUrl || !hiRequest.keyMaterial) {
        const err = new Error('transactionId, consent.id, dataPushUrl, and keyMaterial are required.');
        err.status = 400;
        throw err;
      }

      const safeDataPushUrl = validateDataPushUrl(hiRequest.dataPushUrl, config.nodeEnv);

      const consent = await hipRepository.getConsentById(consentId);
      if (!consent || consent.status !== 'GRANTED') {
        const err = new Error(`Consent ${consentId} is not GRANTED or not found.`);
        err.status = 400;
        throw err;
      }

      if (consent.data_erase_at && new Date(consent.data_erase_at).getTime() <= Date.now()) {
        const err = new Error(`Consent ${consentId} has expired (dataEraseAt elapsed).`);
        err.status = 403;
        err.code = 'CONSENT_EXPIRED';
        throw err;
      }

      const reqFrom = hiRequest.dateRange?.from || consent.date_from;
      const reqTo = hiRequest.dateRange?.to || consent.date_to;
      if (
        consent.date_from &&
        reqFrom &&
        new Date(reqFrom).getTime() < new Date(consent.date_from).getTime()
      ) {
        const err = new Error('Requested dateRange.from precedes consented dateFrom.');
        err.status = 400;
        err.code = 'OUTSIDE_CONSENT_DATE_RANGE';
        throw err;
      }
      if (
        consent.date_to &&
        reqTo &&
        new Date(reqTo).getTime() > new Date(consent.date_to).getTime()
      ) {
        const err = new Error('Requested dateRange.to exceeds consented dateTo.');
        err.status = 400;
        err.code = 'OUTSIDE_CONSENT_DATE_RANGE';
        throw err;
      }

      await hipRepository.createDataRequest({
        transactionId,
        requestId: inboundRequestId || crypto.randomUUID(),
        consentId,
        dataPushUrl: safeDataPushUrl,
        dateFrom: reqFrom,
        dateTo: reqTo,
        hiuKeyMaterial: hiRequest.keyMaterial
      });

      const onRequestBody = {
        hiRequest: {
          transactionId,
          sessionStatus: 'ACKNOWLEDGED'
        },
        response: {
          requestId: inboundRequestId || crypto.randomUUID()
        }
      };

      await hipRepository.updateDataRequestStatus({
        transactionId,
        status: 'acknowledged'
      });

      if (config.abdm.hipConfigured && config.abdm.credentialsConfigured) {
        await sendGatewayPost({
          path: '/api/hiecm/data-flow/v3/health-information/hip/on-request',
          body: onRequestBody,
          operationType: 'm2_hi_hip_on_request',
          requestId: crypto.randomUUID()
        }).catch(() => null);
      }

      // Fetch FHIR bundles for consented care contexts, enforcing permitted hiTypes & date range
      const careContextRefs = Array.isArray(consent.care_context_refs) ? consent.care_context_refs : [];
      const permittedHiTypes = Array.isArray(consent.hi_types) && consent.hi_types.length > 0
        ? consent.hi_types
        : null;
      const fetchedRecords = await recordRepository.getHealthRecordsForTransfer({
        careContextRefs,
        dateFrom: reqFrom,
        dateTo: reqTo,
        hiTypes: permittedHiTypes
      });
      const records = permittedHiTypes
        ? fetchedRecords.filter((rec) => permittedHiTypes.includes(rec.hi_type))
        : fetchedRecords;

      let encryptedTransferPayload = null;
      const encryptedTransferPayloads = [];
      const statusResponses = [];

      if (records.length > 0) {
        const hiuPub = hiRequest.keyMaterial?.dhPublicKey?.keyValue;
        const hiuNonce = hiRequest.keyMaterial?.nonce;
        let allPagesPushed = true;

        // Encrypt & push one page per record so each entry has a matching fresh keyMaterial without GCM nonce reuse
        for (let pageIdx = 0; pageIdx < records.length; pageIdx += 1) {
          const rec = records[pageIdx];
          const enc = encryptHealthInformation({
            plaintext: JSON.stringify(rec.fhir_bundle),
            hiuPublicKeyBase64: hiuPub,
            hiuNonceBase64: hiuNonce,
            expiry: hiRequest.keyMaterial?.dhPublicKey?.expiry
          });
          const pagePayload = {
            pageNumber: pageIdx,
            pageCount: records.length,
            transactionId,
            entries: [
              {
                content: enc.encryptedContent,
                media: 'application/fhir+json',
                checksum: enc.checksum,
                careContextReference: rec.care_context_reference
              }
            ],
            keyMaterial: enc.keyMaterial
          };
          encryptedTransferPayloads.push(pagePayload);
          if (!encryptedTransferPayload) {
            encryptedTransferPayload = pagePayload;
          }

          let pageOk = false;
          try {
            const pushRes = await fetchImpl(safeDataPushUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(pagePayload)
            });
            pageOk = pushRes.ok;
          } catch {
            pageOk = false;
          }
          if (!pageOk) {
            allPagesPushed = false;
          }

          statusResponses.push({
            careContextReference: rec.care_context_reference,
            hiStatus: pageOk ? 'DELIVERED' : 'ERRORED',
            description: pageOk
              ? 'Encrypted FHIR bundle transferred'
              : 'Encrypted FHIR bundle delivery failed'
          });
        }

        await hipRepository.updateDataRequestStatus({
          transactionId,
          status: allPagesPushed ? 'transferred' : 'failed',
          careContextStatuses: statusResponses,
          ...(allPagesPushed
            ? {}
            : { errorCode: 'DATA_PUSH_FAILED', errorMessage: 'One or more encrypted data-push pages failed.' })
        });

        let notifyStatus = 'skipped';
        let notifyError = null;
        if (config.abdm.hipConfigured && config.abdm.credentialsConfigured) {
          const existingDataReq = hipRepository.getDataRequestByTxnId
            ? await hipRepository.getDataRequestByTxnId(transactionId).catch(() => null)
            : null;
          if (existingDataReq?.notify_status === 'sent') {
            notifyStatus = 'sent';
          } else {
            try {
              await sendGatewayPost({
                path: '/api/hiecm/data-flow/v3/health-information/notify',
                body: {
                  notification: {
                    consentId,
                    transactionId,
                    doneAt: new Date().toISOString(),
                    notifier: { type: 'HIP', id: config.abdm.hipId },
                    statusNotification: {
                      sessionStatus: allPagesPushed ? 'TRANSFERRED' : 'FAILED',
                      hipId: config.abdm.hipId,
                      statusResponses
                    }
                  }
                },
                operationType: 'm2_hi_transfer_notify',
                requestId: crypto.randomUUID()
              });
              notifyStatus = 'sent';
            } catch (notifyErr) {
              notifyStatus = 'failed';
              notifyError = notifyErr?.message || 'ABDM health-information notify failed';
            }
          }
          if (hipRepository.updateDataRequestNotifyOutcome) {
            await hipRepository.updateDataRequestNotifyOutcome({
              transactionId,
              notifyStatus,
              notifyLastError: notifyError
            }).catch(() => null);
          }
        }

        return {
          transactionId,
          sessionStatus: allPagesPushed ? 'TRANSFERRED' : 'FAILED',
          notifyStatus,
          recordCount: records.length,
          statusResponses,
          onRequestBody,
          encryptedTransferPayload,
          encryptedTransferPayloads
        };
      }

      return {
        transactionId,
        sessionStatus: 'TRANSFERRED',
        notifyStatus: 'skipped',
        recordCount: 0,
        statusResponses,
        onRequestBody,
        encryptedTransferPayload,
        encryptedTransferPayloads
      };
    }
  };
}
