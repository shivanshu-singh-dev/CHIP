import crypto from 'node:crypto';
import { buildFhirDocumentBundle } from '../fhir/bundleBuilders.js';
import { FHIR_PROFILES, SUPPORTED_M2_HI_TYPES } from '../fhir/profiles.js';
import { validateFhirDocumentBundle } from '../fhir/bundleValidator.js';

function defaultCareContextDisplay(hiType, visitDate) {
  const dateLabel = new Date(visitDate || Date.now()).toISOString().slice(0, 10);
  if (hiType === 'ImmunizationRecord') return `Child Immunization Visit - ${dateLabel}`;
  if (hiType === 'WellnessRecord') return `Child Wellness Check - ${dateLabel}`;
  return `Pediatric OPD Visit - ${dateLabel}`;
}

export function createM2RecordService({ recordRepository, config }) {
  function assertChildAccess(child, actor) {
    if (
      actor &&
      actor.role !== 'admin' &&
      child?.created_by_operator_id &&
      child.created_by_operator_id !== actor.operatorId
    ) {
      const err = new Error('Forbidden: you do not have access to this child record.');
      err.status = 403;
      err.code = 'RECORD_ACCESS_DENIED';
      throw err;
    }
  }

  return {
    async listChildren(actor = null) {
      return recordRepository.listChildrenForM2(actor);
    },

    async listCareContexts(filters = {}, actor = null) {
      if (filters.childId && actor && actor.role !== 'admin') {
        const child = await recordRepository.getChildById(filters.childId);
        if (child) assertChildAccess(child, actor);
      }
      return recordRepository.listCareContexts(filters, actor);
    },

    async listHealthRecords(filters = {}, actor = null) {
      if (filters.childId && actor && actor.role !== 'admin') {
        const child = await recordRepository.getChildById(filters.childId);
        if (child) assertChildAccess(child, actor);
      }
      return recordRepository.listHealthRecords(filters, actor);
    },

    async getHealthRecord(recordId, actor = null, expectedChildId = null) {
      const record = await recordRepository.getHealthRecordById(recordId);
      if (!record) {
        const err = new Error('Health record not found.');
        err.status = 404;
        throw err;
      }
      if (expectedChildId && record.child_id && record.child_id !== expectedChildId) {
        const err = new Error('Forbidden: health record does not belong to specified child.');
        err.status = 403;
        err.code = 'RECORD_ACCESS_DENIED';
        throw err;
      }
      if (
        actor &&
        actor.role !== 'admin' &&
        record.owner_operator_id &&
        record.owner_operator_id !== actor.operatorId
      ) {
        const err = new Error('Forbidden: you do not have access to this health record.');
        err.status = 403;
        err.code = 'RECORD_ACCESS_DENIED';
        throw err;
      }
      return record;
    },

    async createHealthRecord(input, actor = null) {
      const {
        childId,
        careContextId,
        careContextReference,
        careContextDisplay,
        hiType,
        title,
        recordedAt,
        practitionerName,
        organizationName,
        clinicalData
      } = input;

      if (!childId) {
        const err = new Error('childId is required.');
        err.status = 400;
        throw err;
      }
      if (!SUPPORTED_M2_HI_TYPES.includes(hiType)) {
        const err = new Error(
          `Unsupported hiType "${hiType}". M2 core scope supports: ${SUPPORTED_M2_HI_TYPES.join(', ')}.`
        );
        err.status = 400;
        throw err;
      }

      const child = await recordRepository.getChildById(childId);
      if (!child) {
        const err = new Error('Child not found.');
        err.status = 404;
        throw err;
      }
      assertChildAccess(child, actor);

      if (recordedAt !== undefined && recordedAt !== null && Number.isNaN(new Date(recordedAt).getTime())) {
        const err = new Error('Invalid recordedAt timestamp.');
        err.status = 400;
        throw err;
      }

      const effectiveDate = recordedAt ? new Date(recordedAt).toISOString() : new Date().toISOString();
      const facility = {
        hipId: config.abdm.hipId || 'CHIP-SANDBOX-HIP',
        hfrId: config.abdm.hfrId || config.abdm.hipId || 'CHIP-SANDBOX-HFR',
        hipName: organizationName || config.abdm.hipName
      };

      const fhirBundle = buildFhirDocumentBundle({
        hiType,
        child,
        record: {
          title: title || `${hiType} - ${child.full_name}`,
          recordedAt: effectiveDate,
          practitionerName: practitionerName || 'Dr. CHIP Pediatrician',
          organizationName: facility.hipName,
          clinicalData: clinicalData || {}
        },
        facility
      });

      // Validate before storing (never store an invalid FHIR bundle)
      const validation = validateFhirDocumentBundle(fhirBundle, hiType);
      if (!validation.valid) {
        const err = new Error(`Generated FHIR bundle failed validation: ${validation.errors.join(' ')}`);
        err.status = 400;
        err.details = validation;
        throw err;
      }

      const bundleSha256 = crypto
        .createHash('sha256')
        .update(JSON.stringify(fhirBundle))
        .digest('hex');

      // Patient reference uses child's own CHIP patient code / UUID (never guardian ABHA)
      const patientReference = child.chip_patient_code || `CHIP-CHILD-${child.id}`;

      return recordRepository.createCareContextAndRecord({
        childId,
        careContextId,
        careContextReference,
        careContextDisplay: careContextDisplay || defaultCareContextDisplay(hiType, effectiveDate),
        patientReference,
        hiType,
        visitDate: effectiveDate,
        facilityId: facility.hipId,
        title: title || `${hiType} - ${child.full_name}`,
        recordedAt: effectiveDate,
        practitionerName: practitionerName || 'Dr. CHIP Pediatrician',
        organizationName: facility.hipName,
        clinicalData: clinicalData || {},
        fhirBundle,
        fhirProfile: FHIR_PROFILES[hiType],
        validationSummary: validation,
        bundleSha256,
        createdByOperatorId: actor?.operatorId || null
      });
    },

    validateBundle(bundle, hiType) {
      return validateFhirDocumentBundle(bundle, hiType);
    }
  };
}
