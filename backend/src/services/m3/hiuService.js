import crypto from 'node:crypto';
import { SUPPORTED_M2_HI_TYPES } from '../fhir/profiles.js';
import { validateFhirDocumentBundle } from '../fhir/bundleValidator.js';
import { decryptHealthInformation, generateEphemeralKeyMaterial } from '../m2/fideliusCrypto.js';
import { decryptAtRest, encryptAtRest } from '../../utils/keyVault.js';
import { validateDataPushUrl } from '../../utils/validation.js';

export const ABDM_PURPOSE_CODES = {
  CAREMGT: 'Care Management',
  BTG: 'Break the Glass',
  PUBHLTH: 'Public Health',
  HPAYMT: 'Healthcare Payment',
  DSRCH: 'Disease Specific Healthcare Research',
  PATRQT: 'Self-Requested'
};

function detectHiTypeFromBundle(bundle) {
  const comp = Array.isArray(bundle?.entry) ? bundle.entry[0]?.resource : null;
  if (!comp || comp.resourceType !== 'Composition') {
    return 'Unknown';
  }
  const profiles = Array.isArray(comp.meta?.profile) ? comp.meta.profile : [];
  for (const hiType of SUPPORTED_M2_HI_TYPES) {
    if (profiles.some((p) => p.endsWith(`/${hiType}`))) {
      return hiType;
    }
  }
  const snomedCode = comp.type?.coding?.[0]?.code;
  if (snomedCode === '41000179103') return 'ImmunizationRecord';
  if (snomedCode === '371530004') return 'OPConsultRecord';
  if (comp.type?.text === 'Wellness Record') return 'WellnessRecord';
  return comp.type?.text || comp.type?.coding?.[0]?.display || 'UnsupportedRecord';
}

export function createHiuService({ config, abdmFoundation, hiuRepository, recordRepository }) {
  function getReadiness() {
    const hiuConfigured = Boolean(config.abdm.hiuConfigured);
    const callbackConfigured = Boolean(config.abdm.bridgeCallbackUrl);
    const blockers = [];
    const warnings = [];

    if (!hiuConfigured) {
      blockers.push('ABDM_HIU_ID is not configured (set a valid NHPR/HIU ID in .env).');
    }
    if (!callbackConfigured) {
      warnings.push(
        'ABDM_BRIDGE_CALLBACK_URL is not configured; outbound HIU calls may be accepted (202) but ABDM callbacks will have nowhere to arrive.'
      );
    }

    return {
      hiuId: config.abdm.hiuId || null,
      hiuName: config.abdm.hiuName,
      hiuConfigured,
      hiuDataPushUrl: config.abdm.hiuDataPushUrl,
      bridgeCallbackUrl: config.abdm.bridgeCallbackUrl || null,
      callbackConfigured,
      supportedPurposes: ABDM_PURPOSE_CODES,
      supportedHiTypes: SUPPORTED_M2_HI_TYPES,
      blockers,
      warnings
    };
  }

  function assertHiuConfigured() {
    const readiness = getReadiness();
    if (!readiness.hiuConfigured) {
      const err = new Error(readiness.blockers[0]);
      err.status = 400;
      err.code = 'HIU_ID_NOT_CONFIGURED';
      throw err;
    }
    return readiness;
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
        'X-HIU-ID': config.abdm.hiuId,
        ...extraHeaders
      },
      body,
      operationType,
      milestone: 'M3'
    });
  }

  return {
    getReadiness,

    async getDashboardState() {
      const [consentRequests, artefacts, dataRequests, receivedRecords] = await Promise.all([
        hiuRepository.listConsentRequests(),
        hiuRepository.listArtefacts(),
        hiuRepository.listDataRequests(),
        hiuRepository.listReceivedRecords()
      ]);
      return {
        readiness: getReadiness(),
        consentRequests,
        artefacts,
        dataRequests,
        receivedRecords
      };
    },

    async listReceivedRecords(filters) {
      return hiuRepository.listReceivedRecords(filters);
    },

    async getReceivedRecord(id) {
      const rec = await hiuRepository.getReceivedRecordById(id);
      if (!rec) {
        const err = new Error('Received health record not found.');
        err.status = 404;
        throw err;
      }
      return rec;
    },

    async initiateConsentRequest({
      childId,
      patientAbhaAddress,
      hipId,
      purposeCode = 'CAREMGT',
      hiTypes,
      dateFrom,
      dateTo,
      requestExpiry,
      dataEraseAt = null,
      requesterName
    }) {
      const readiness = assertHiuConfigured();

      if (!patientAbhaAddress || !Array.isArray(hiTypes) || hiTypes.length === 0 || !dateFrom || !dateTo || !requestExpiry) {
        const err = new Error('patientAbhaAddress, hiTypes, dateFrom, dateTo, and requestExpiry are required.');
        err.status = 400;
        throw err;
      }

      if (!ABDM_PURPOSE_CODES[purposeCode]) {
        const err = new Error(`Unsupported purposeCode "${purposeCode}". Allowed: ${Object.keys(ABDM_PURPOSE_CODES).join(', ')}.`);
        err.status = 400;
        throw err;
      }

      const invalidHiTypes = hiTypes.filter((t) => !SUPPORTED_M2_HI_TYPES.includes(t));
      if (invalidHiTypes.length > 0) {
        const err = new Error(
          `Unsupported hiTypes for CHIP M3 Core scope: ${invalidHiTypes.join(', ')}. Allowed: ${SUPPORTED_M2_HI_TYPES.join(', ')}.`
        );
        err.status = 400;
        throw err;
      }

      const fromMs = new Date(dateFrom).getTime();
      const toMs = new Date(dateTo).getTime();
      const expMs = new Date(requestExpiry).getTime();
      const effectiveEraseAt = dataEraseAt || requestExpiry;
      const eraseMs = new Date(effectiveEraseAt).getTime();
      if (Number.isNaN(fromMs) || Number.isNaN(toMs) || Number.isNaN(expMs) || Number.isNaN(eraseMs) || fromMs > toMs) {
        const err = new Error('Invalid dateFrom, dateTo, requestExpiry, or dataEraseAt (dateFrom must be <= dateTo).');
        err.status = 400;
        throw err;
      }
      if (eraseMs < toMs) {
        const err = new Error('dataEraseAt must be >= dateTo.');
        err.status = 400;
        throw err;
      }

      // Enforce Child vs Guardian ABHA boundary
      if (childId && recordRepository) {
        const child = await recordRepository.getChildById(childId);
        if (!child) {
          const err = new Error('Child not found.');
          err.status = 404;
          throw err;
        }
        if (
          child.guardian_abha_address &&
          child.guardian_abha_address.toLowerCase() === patientAbhaAddress.toLowerCase() &&
          !config.abdm.allowUnverifiedGuardianLinking
        ) {
          const err = new Error(
            'Guardian ABHA Address cannot be used as the child ABHA Address in a consent request unless explicitly permitted.'
          );
          err.status = 400;
          err.code = 'GUARDIAN_CHILD_ABHA_MISMATCH';
          throw err;
        }
      }

      const requestId = crypto.randomUUID();
      const effectiveRequester = requesterName || config.abdm.hiuName;
      await hiuRepository.createConsentRequest({
        childId,
        patientAbhaAddress,
        hipId,
        hiuId: config.abdm.hiuId,
        requesterName: effectiveRequester,
        purposeCode,
        purposeText: ABDM_PURPOSE_CODES[purposeCode],
        hiTypes,
        dateFrom: new Date(fromMs).toISOString(),
        dateTo: new Date(toMs).toISOString(),
        requestExpiry: new Date(expMs).toISOString(),
        requestId
      });

      const body = {
        consent: {
          purpose: {
            text: ABDM_PURPOSE_CODES[purposeCode],
            code: purposeCode
          },
          patient: { id: patientAbhaAddress },
          hip: hipId ? { id: hipId } : null,
          hiu: { id: config.abdm.hiuId },
          requester: {
            name: effectiveRequester
          },
          hiTypes,
          permission: {
            accessMode: 'VIEW',
            dateRange: {
              from: new Date(fromMs).toISOString(),
              to: new Date(toMs).toISOString()
            },
            dataEraseAt: new Date(eraseMs).toISOString(),
            frequency: { unit: 'HOUR', value: 1, repeats: 0 }
          }
        }
      };

      try {
        await sendGatewayPost({
          path: '/api/hiecm/consent/v3/request/init',
          body,
          operationType: 'm3_consent_request_init',
          requestId
        });
        await hiuRepository.updateConsentRequestInitOutcome({
          requestId,
          txStatus: 'accepted_waiting'
        });
        return {
          status: 'accepted_waiting',
          requestId,
          warnings: readiness.warnings
        };
      } catch (err) {
        await hiuRepository.updateConsentRequestInitOutcome({
          requestId,
          txStatus: 'refused',
          errorCode: err.abdmCode || err.code || 'ABDM_ERROR',
          errorMessage: err.message
        });
        throw err;
      }
    },

    async fetchConsentArtefact({ artefactId }) {
      assertHiuConfigured();
      if (!artefactId) {
        const err = new Error('artefactId is required.');
        err.status = 400;
        throw err;
      }
      const requestId = crypto.randomUUID();
      await sendGatewayPost({
        path: '/api/hiecm/consent/v3/fetch',
        body: { consentId: artefactId },
        operationType: 'm3_consent_fetch',
        requestId
      });
      return { status: 'accepted_waiting', requestId, artefactId };
    },

    async initiateHealthInfoRequest({ artefactId, dateFrom, dateTo }) {
      const readiness = assertHiuConfigured();
      const artefact = await hiuRepository.getArtefactById(artefactId);
      if (!artefact) {
        const err = new Error('Consent artefact not found.');
        err.status = 404;
        throw err;
      }
      if (artefact.status !== 'GRANTED') {
        const err = new Error(`Cannot request health information: consent artefact status is "${artefact.status}".`);
        err.status = 400;
        err.code = 'CONSENT_NOT_GRANTED';
        throw err;
      }
      if (artefact.data_erase_at && new Date(artefact.data_erase_at).getTime() <= Date.now()) {
        const err = new Error('Cannot request health information: consent artefact has expired.');
        err.status = 400;
        err.code = 'CONSENT_EXPIRED';
        throw err;
      }

      if (dateFrom && Number.isNaN(new Date(dateFrom).getTime())) {
        const err = new Error('Invalid dateFrom timestamp.');
        err.status = 400;
        throw err;
      }
      if (dateTo && Number.isNaN(new Date(dateTo).getTime())) {
        const err = new Error('Invalid dateTo timestamp.');
        err.status = 400;
        throw err;
      }

      const effectiveFrom = dateFrom ? new Date(dateFrom).toISOString() : artefact.date_from;
      const effectiveTo = dateTo ? new Date(dateTo).toISOString() : artefact.date_to;
      if (!effectiveFrom || !effectiveTo) {
        const err = new Error('dateFrom and dateTo are required (either on request or fetched artefact).');
        err.status = 400;
        throw err;
      }
      if (new Date(effectiveFrom).getTime() > new Date(effectiveTo).getTime()) {
        const err = new Error('dateFrom must be <= dateTo.');
        err.status = 400;
        throw err;
      }

      if (artefact.date_from && new Date(effectiveFrom).getTime() < new Date(artefact.date_from).getTime()) {
        const err = new Error('Requested dateFrom is earlier than the consent artefact permitted range.');
        err.status = 400;
        err.code = 'OUTSIDE_CONSENT_DATE_RANGE';
        throw err;
      }
      if (artefact.date_to && new Date(effectiveTo).getTime() > new Date(artefact.date_to).getTime()) {
        const err = new Error('Requested dateTo is later than the consent artefact permitted range.');
        err.status = 400;
        err.code = 'OUTSIDE_CONSENT_DATE_RANGE';
        throw err;
      }

      const dataPushUrl = validateDataPushUrl(
        config.abdm.hiuDataPushUrl,
        config.requirePublicHttps ? 'production' : config.nodeEnv
      );

      const keyMaterial = generateEphemeralKeyMaterial();
      const privateKeyPem = keyMaterial.privateKey.export({ type: 'pkcs8', format: 'pem' });
      const encryptedPrivateKey = encryptAtRest(privateKeyPem, config.keyEncryptionKey);
      const requestId = crypto.randomUUID();
      const keyExpiry = new Date(Date.now() + 60 * 60 * 1000).toISOString();

      await hiuRepository.createDataRequest({
        artefactId,
        childId: artefact.child_id,
        requestId,
        dataPushUrl,
        dateFrom: effectiveFrom,
        dateTo: effectiveTo,
        ephemeralPublicKey: keyMaterial.publicKeyBase64,
        ephemeralPrivateKeyPem: encryptedPrivateKey,
        hiuNonce: keyMaterial.nonceBase64
      });

      const body = {
        hiRequest: {
          consent: { id: artefactId },
          dateRange: { from: effectiveFrom, to: effectiveTo },
          dataPushUrl,
          keyMaterial: {
            cryptoAlg: 'ECDH',
            curve: 'curve25519',
            dhPublicKey: {
              expiry: keyExpiry,
              parameters: 'Curve25519/32byte random key',
              keyValue: keyMaterial.publicKeyBase64
            },
            nonce: keyMaterial.nonceBase64
          }
        }
      };

      try {
        await sendGatewayPost({
          path: '/api/hiecm/data-flow/v3/health-information/request',
          body,
          operationType: 'm3_hi_request',
          requestId
        });
        await hiuRepository.updateDataRequestByRequestId({
          requestId,
          txStatus: 'accepted_waiting'
        });
        return {
          status: 'accepted_waiting',
          requestId,
          artefactId,
          dataPushUrl: config.abdm.hiuDataPushUrl,
          warnings: readiness.warnings
        };
      } catch (err) {
        await hiuRepository.updateDataRequestByRequestId({
          requestId,
          txStatus: 'failed',
          errorCode: err.abdmCode || err.code || 'ABDM_ERROR',
          errorMessage: err.message
        });
        throw err;
      }
    },

    // --- Inbound M3 Bridge Callbacks ---

    async handleConsentOnInit(body) {
      const requestId = body?.response?.requestId;
      if (!requestId) {
        const err = new Error('response.requestId is required.');
        err.status = 400;
        throw err;
      }
      if (body.error) {
        await hiuRepository.updateConsentRequestInitOutcome({
          requestId,
          txStatus: 'failed',
          errorCode: body.error.code,
          errorMessage: body.error.message
        });
        return { status: 'failed', requestId };
      }
      await hiuRepository.updateConsentRequestInitOutcome({
        requestId,
        consentRequestId: body.consentRequest?.id,
        txStatus: 'answered'
      });
      return { status: 'answered', requestId, consentRequestId: body.consentRequest?.id };
    },

    async handleConsentNotify(body, inboundRequestId) {
      const notification = body?.notification || {};
      const { consentRequestId, status, consentArtefacts = [] } = notification;
      if (!consentRequestId || !status) {
        const err = new Error('notification.consentRequestId and notification.status are required.');
        err.status = 400;
        throw err;
      }

      const consentReq = await hiuRepository.getConsentRequestByAbdmId(consentRequestId);
      await hiuRepository.updateConsentRequestStatus({ consentRequestId, consentStatus: status });

      const ackList = [];
      if (status === 'GRANTED' && Array.isArray(consentArtefacts)) {
        for (const item of consentArtefacts) {
          if (!item?.id) continue;
          await hiuRepository.upsertConsentArtefact({
            artefactId: item.id,
            consentRequestId,
            childId: consentReq?.child_id || null,
            patientAbhaAddress: consentReq?.patient_abha_address || null,
            hipId: consentReq?.hip_id || null,
            hiuId: config.abdm.hiuId || null,
            purposeCode: consentReq?.purpose_code || null,
            status: 'GRANTED'
          });
          ackList.push({ status: 'OK', consentId: item.id });
        }
      } else if (status === 'REVOKED' || status === 'EXPIRED') {
        await hiuRepository.updateArtefactsStatusByConsentRequest({ consentRequestId, status });
        ackList.push({ status: 'OK', consentId: consentRequestId });
      } else {
        ackList.push({ status: 'OK', consentId: consentRequestId });
      }

      if (config.abdm.hiuConfigured && config.abdm.credentialsConfigured) {
        await sendGatewayPost({
          path: '/api/hiecm/consent/v3/request/hiu/on-notify',
          body: {
            acknowledgement: ackList,
            response: { requestId: inboundRequestId || crypto.randomUUID() }
          },
          operationType: 'm3_consent_hiu_on_notify',
          requestId: crypto.randomUUID()
        }).catch(() => null);
      }

      return { consentRequestId, status, artefactsStored: consentArtefacts.length };
    },

    async handleConsentOnFetch(body) {
      const requestId = body?.response?.requestId;
      const detail = body?.consent?.consentDetail;
      const status = body?.consent?.status || 'GRANTED';
      if (!detail?.consentId) {
        const err = new Error('consent.consentDetail.consentId is required.');
        err.status = 400;
        throw err;
      }

      const existing = await hiuRepository.getArtefactById(detail.consentId);
      const saved = await hiuRepository.upsertConsentArtefact({
        artefactId: detail.consentId,
        consentRequestId: existing?.consent_request_id || null,
        childId: existing?.child_id || null,
        patientAbhaAddress: detail.patient?.id || existing?.patient_abha_address || null,
        hipId: detail.hip?.id || existing?.hip_id || null,
        hiuId: detail.hiu?.id || config.abdm.hiuId || null,
        purposeCode: detail.purpose?.code || existing?.purpose_code || null,
        status,
        hiTypes: detail.hiTypes || [],
        careContexts: detail.careContexts || [],
        dateFrom: detail.permission?.dateRange?.from || null,
        dateTo: detail.permission?.dateRange?.to || null,
        dataEraseAt: detail.dataEraseAt || detail.permission?.dataEraseAt || null,
        rawArtefact: body.consent,
        fetchRequestId: requestId || null,
        fetchedAt: new Date().toISOString()
      });

      return { status: 'fetched', artefact: saved };
    },

    async handleHealthInfoOnRequest(body) {
      const requestId = body?.response?.requestId;
      const transactionId = body?.hiRequest?.transactionId;
      if (!requestId) {
        const err = new Error('response.requestId is required.');
        err.status = 400;
        throw err;
      }
      if (body.error) {
        await hiuRepository.updateDataRequestByRequestId({
          requestId,
          transactionId,
          txStatus: 'failed',
          errorCode: body.error.code,
          errorMessage: body.error.message
        });
        return { status: 'failed', requestId };
      }
      await hiuRepository.updateDataRequestByRequestId({
        requestId,
        transactionId,
        txStatus: 'acknowledged'
      });
      return { status: 'acknowledged', requestId, transactionId };
    },

    // --- Separate HIU Data Push Receiver ---

    async handleDataPush(body) {
      const { transactionId, entries = [], keyMaterial = {} } = body || {};
      if (
        !transactionId ||
        !Array.isArray(entries) ||
        entries.length === 0 ||
        !keyMaterial.dhPublicKey?.keyValue ||
        !keyMaterial.nonce
      ) {
        const err = new Error(
          'transactionId, entries, keyMaterial.dhPublicKey.keyValue, and keyMaterial.nonce are required.'
        );
        err.status = 400;
        throw err;
      }

      const dataReq = await hiuRepository.getDataRequestByTxnId(transactionId);
      if (!dataReq) {
        const err = new Error(`Unknown health information transactionId "${transactionId}".`);
        err.status = 404;
        throw err;
      }

      const artefact = await hiuRepository.getArtefactById(dataReq.artefact_id);
      if (!artefact || artefact.status !== 'GRANTED') {
        await hiuRepository.updateDataRequestByTxnId({
          transactionId,
          txStatus: 'failed',
          errorCode: 'CONSENT_REVOKED_OR_INVALID',
          errorMessage: `Consent artefact is ${artefact?.status || 'missing'}.`
        });
        const err = new Error(`Cannot accept data push: consent artefact is ${artefact?.status || 'missing'}.`);
        err.status = 403;
        throw err;
      }

      await hiuRepository.updateDataRequestByTxnId({ transactionId, txStatus: 'data_received' });

      const decryptedPem = decryptAtRest(dataReq.ephemeral_private_key_pem, config.keyEncryptionKey);
      const privateKey = crypto.createPrivateKey({
        key: decryptedPem,
        format: 'pem',
        type: 'pkcs8'
      });

      const statusResponses = [];
      const storedRecords = [];
      let allSucceeded = true;

      for (const entry of entries) {
        try {
          const plaintext = decryptHealthInformation({
            encryptedContentBase64: entry.content,
            hiuPrivateKey: privateKey,
            hipPublicKeyBase64: keyMaterial.dhPublicKey.keyValue,
            hiuNonceBase64: dataReq.hiu_nonce,
            hipNonceBase64: keyMaterial.nonce
          });

          const md5 = crypto.createHash('md5').update(Buffer.from(plaintext, 'utf8')).digest('hex');
          const checksumVerified = entry.checksum ? entry.checksum.toLowerCase() === md5.toLowerCase() : true;
          if (!checksumVerified) {
            throw new Error(`Checksum mismatch for careContext ${entry.careContextReference}`);
          }

          const fhirBundle = JSON.parse(plaintext);
          const hiType = detectHiTypeFromBundle(fhirBundle);
          const supportedHiType = SUPPORTED_M2_HI_TYPES.includes(hiType);
          const validation = supportedHiType
            ? validateFhirDocumentBundle(fhirBundle, hiType)
            : {
                valid: false,
                errors: [`Unsupported hiType "${hiType}" outside M3 Core scope.`],
                warnings: [],
                summary: { hiType }
              };

          const bundleSha256 = crypto.createHash('sha256').update(plaintext).digest('hex');
          const saved = await hiuRepository.insertReceivedRecord({
            hiuDataRequestId: dataReq.id,
            transactionId,
            artefactId: dataReq.artefact_id,
            childId: dataReq.child_id,
            careContextReference: entry.careContextReference,
            hiType,
            supportedHiType,
            fhirBundle,
            fhirValid: validation.valid,
            validationSummary: validation,
            bundleSha256,
            checksumVerified
          });

          if (saved) storedRecords.push(saved);

          if (!supportedHiType || !validation.valid) {
            allSucceeded = false;
            statusResponses.push({
              careContextReference: entry.careContextReference,
              hiStatus: 'ERRORED',
              description: !supportedHiType
                ? `Unsupported hiType: ${hiType}`
                : `FHIR validation failed: ${(validation.errors || []).join('; ').slice(0, 180)}`
            });
          } else {
            statusResponses.push({
              careContextReference: entry.careContextReference,
              hiStatus: 'OK',
              description: 'Data received and FHIR validated'
            });
          }
        } catch (entryErr) {
          allSucceeded = false;
          statusResponses.push({
            careContextReference: entry.careContextReference || 'unknown',
            hiStatus: 'ERRORED',
            description: entryErr.message
          });
        }
      }

      // Record validation outcome before attempting ABDM receipt notify
      await hiuRepository.updateDataRequestByTxnId({
        transactionId,
        txStatus: allSucceeded ? 'validated' : 'failed',
        ...(allSucceeded ? {} : { errorCode: 'DECRYPT_OR_VALIDATE_ERROR', errorMessage: 'One or more entries failed' })
      });

      if (allSucceeded && hiuRepository.eraseEphemeralPrivateKey) {
        await hiuRepository.eraseEphemeralPrivateKey(transactionId).catch(() => null);
      }

      let notifyStatus = 'skipped';
      let notifyError = null;
      if (config.abdm.hiuConfigured && config.abdm.credentialsConfigured) {
        if (dataReq.notify_status === 'sent') {
          notifyStatus = 'sent';
        } else {
          try {
            await sendGatewayPost({
              path: '/api/hiecm/data-flow/v3/health-information/notify',
              body: {
                notification: {
                  consentId: dataReq.artefact_id,
                  transactionId,
                  doneAt: new Date().toISOString(),
                  notifier: { type: 'HIU', id: config.abdm.hiuId },
                  statusNotification: {
                    sessionStatus: allSucceeded ? 'RECEIVED' : 'FAILED',
                    hipId: artefact.hip_id || 'UNKNOWN',
                    statusResponses
                  }
                }
              },
              operationType: 'm3_hi_receipt_notify',
              requestId: crypto.randomUUID()
            });
            notifyStatus = 'sent';
          } catch (notifyErr) {
            notifyStatus = 'failed';
            notifyError = notifyErr?.message || 'ABDM receipt notify failed';
          }

          if (hiuRepository.updateDataRequestNotifyOutcome) {
            await hiuRepository.updateDataRequestNotifyOutcome({
              transactionId,
              notifyStatus,
              notifyLastError: notifyError,
              txStatus: notifyStatus === 'sent' && allSucceeded ? 'notified' : null,
              receiptNotifiedAt: notifyStatus === 'sent' ? new Date().toISOString() : null
            }).catch(() => null);
          }
        }
      }

      return {
        transactionId,
        sessionStatus: allSucceeded ? 'RECEIVED' : 'FAILED',
        notifyStatus,
        storedCount: storedRecords.length,
        statusResponses
      };
    },

    async cleanupExpiredHealthInformation() {
      return hiuRepository.cleanupExpiredData();
    },

    async retryReceiptNotification(transactionId) {
      assertHiuConfigured();
      const dataReq = await hiuRepository.getDataRequestByTxnId(transactionId);
      if (!dataReq) {
        const err = new Error(`Unknown health information transactionId "${transactionId}".`);
        err.status = 404;
        throw err;
      }
      if (dataReq.notify_status === 'sent') {
        return { transactionId, notifyStatus: 'sent', alreadyNotified: true };
      }
      const artefact = await hiuRepository.getArtefactById(dataReq.artefact_id);
      const recs = await hiuRepository.listReceivedRecords({ transactionId });
      const allValid = recs.length > 0 && recs.every((r) => r.fhir_valid && r.supported_hi_type && r.checksum_verified);
      const statusResponses = recs.map((r) => ({
        careContextReference: r.care_context_reference,
        hiStatus: r.fhir_valid && r.supported_hi_type && r.checksum_verified ? 'OK' : 'ERRORED',
        description: r.fhir_valid ? 'Data received and FHIR validated' : 'FHIR validation failed'
      }));

      try {
        await sendGatewayPost({
          path: '/api/hiecm/data-flow/v3/health-information/notify',
          body: {
            notification: {
              consentId: dataReq.artefact_id,
              transactionId,
              doneAt: new Date().toISOString(),
              notifier: { type: 'HIU', id: config.abdm.hiuId },
              statusNotification: {
                sessionStatus: allValid ? 'RECEIVED' : 'FAILED',
                hipId: artefact?.hip_id || 'UNKNOWN',
                statusResponses
              }
            }
          },
          operationType: 'm3_hi_receipt_notify_retry',
          requestId: crypto.randomUUID()
        });
        await hiuRepository.updateDataRequestNotifyOutcome({
          transactionId,
          notifyStatus: 'sent',
          notifyLastError: null,
          txStatus: allValid ? 'notified' : null,
          receiptNotifiedAt: new Date().toISOString()
        });
        return { transactionId, notifyStatus: 'sent', alreadyNotified: false };
      } catch (err) {
        await hiuRepository.updateDataRequestNotifyOutcome({
          transactionId,
          notifyStatus: 'failed',
          notifyLastError: err?.message || 'ABDM receipt notify retry failed'
        });
        throw err;
      }
    }
  };
}
