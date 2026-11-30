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
  return {
    async listChildren() {
      return recordRepository.listChildrenForM2();
    },

    async listCareContexts(filters) {
      return recordRepository.listCareContexts(filters);
    },

    async listHealthRecords(filters) {
      return recordRepository.listHealthRecords(filters);
    },

    async getHealthRecord(recordId) {
      const record = await recordRepository.getHealthRecordById(recordId);
      if (!record) {
        const err = new Error('Health record not found.');
        err.status = 404;
        throw err;
      }
      return record;
    },

    async createHealthRecord(input) {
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
        bundleSha256
      });
    },

    validateBundle(bundle, hiType) {
      return validateFhirDocumentBundle(bundle, hiType);
    }
  };
}
