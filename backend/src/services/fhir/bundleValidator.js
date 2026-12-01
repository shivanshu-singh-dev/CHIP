import { COMPOSITION_TYPES, FHIR_PROFILES, OP_CONSULT_SECTION_CODES, SUPPORTED_M2_HI_TYPES } from './profiles.js';

function collectReferences(node, pathPrefix = '$', out = []) {
  if (!node || typeof node !== 'object') {
    return out;
  }
  if (Array.isArray(node)) {
    node.forEach((item, idx) => collectReferences(item, `${pathPrefix}[${idx}]`, out));
    return out;
  }
  if (typeof node.reference === 'string') {
    out.push({ path: `${pathPrefix}.reference`, reference: node.reference });
  }
  for (const [key, val] of Object.entries(node)) {
    if (key !== 'reference' && val && typeof val === 'object') {
      collectReferences(val, `${pathPrefix}.${key}`, out);
    }
  }
  return out;
}

function validateExtensions(node, pathPrefix = '$', errors = []) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    node.forEach((item, idx) => validateExtensions(item, `${pathPrefix}[${idx}]`, errors));
    return;
  }
  if (Array.isArray(node.extension)) {
    node.extension.forEach((ext, idx) => {
      const extPath = `${pathPrefix}.extension[${idx}]`;
      if (!ext || typeof ext !== 'object') {
        errors.push(`${extPath} must be an object.`);
        return;
      }
      if (typeof ext.url !== 'string' || !ext.url.trim()) {
        errors.push(`${extPath}.url is required by FHIR Extension data type.`);
      }
      const hasValue = Object.keys(ext).some((k) => k.startsWith('value') && ext[k] !== undefined && ext[k] !== null);
      const hasNested = Array.isArray(ext.extension) && ext.extension.length > 0;
      if (!hasValue && !hasNested) {
        errors.push(`${extPath} must contain either a value[x] element or nested extensions.`);
      }
    });
  }
  for (const [key, val] of Object.entries(node)) {
    if (val && typeof val === 'object') {
      validateExtensions(val, `${pathPrefix}.${key}`, errors);
    }
  }
}

const VALID_COMPOSITION_STATUSES = new Set(['preliminary', 'final', 'amended', 'entered-in-error']);
const VALID_COMPOSITION_ATTESTER_MODES = new Set(['personal', 'professional', 'legal', 'official']);
const VALID_COMPOSITION_RELATES_TO_CODES = new Set(['replaces', 'transforms', 'signs', 'appends']);
const VALID_PATIENT_GENDERS = new Set(['male', 'female', 'other', 'unknown']);
const VALID_IMMUNIZATION_STATUSES = new Set(['completed', 'entered-in-error', 'not-done']);
const VALID_OBSERVATION_STATUSES = new Set([
  'registered',
  'preliminary',
  'final',
  'amended',
  'corrected',
  'cancelled',
  'entered-in-error',
  'unknown'
]);
const VALID_MED_REQUEST_STATUSES = new Set([
  'active',
  'on-hold',
  'cancelled',
  'completed',
  'entered-in-error',
  'stopped',
  'draft',
  'unknown'
]);
const VALID_OBSERVATION_PROFILES = new Set([
  FHIR_PROFILES.Observation,
  FHIR_PROFILES.ObservationVitalSigns,
  FHIR_PROFILES.ObservationBodyMeasurement,
  FHIR_PROFILES.ObservationGeneralAssessment,
  FHIR_PROFILES.ObservationLifestyle,
  FHIR_PROFILES.ObservationPhysicalActivity
]);
const OP_CONSULT_SECTION_CODE_SET = new Set(
  Object.values(OP_CONSULT_SECTION_CODES).map((s) => s.coding[0].code)
);
const FHIR_ID_RE = /^[A-Za-z0-9\-.]{1,64}$/;
const FHIR_DATE_RE = /^\d{4}(-\d{2}(-\d{2})?)?$/;

function isIsoDateTime(val) {
  return typeof val === 'string' && !Number.isNaN(new Date(val).getTime()) && val.includes('T');
}

function isFhirDateOrDateTime(val) {
  return typeof val === 'string' && (FHIR_DATE_RE.test(val) || isIsoDateTime(val));
}

function isValidUri(val) {
  if (typeof val !== 'string' || !val.trim()) return false;
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(val.trim()) || val.startsWith('urn:');
}

/**
 * Validates an ABDM NRCeS R4 (v6.5.0) DocumentBundle across five explicit levels:
 * 1. JSON structure parseability
 * 2. Generic HL7 FHIR R4 structure, data types, cardinalities, and reference resolution
 * 3. ABDM / NRCeS v6.5.0 profile canonical URLs, Composition constraints, and extensions
 * 4. Core terminology bindings & coding systems (SNOMED CT, LOINC, CVX, UCUM, HL7 v2-0203)
 * 5. Full external IG Java validator / terminology server conformance (always false locally)
 */
export function validateFhirDocumentBundle(bundle, expectedHiType) {
  const genericErrors = [];
  const profileErrorsList = [];
  const terminologyErrorsList = [];
  const warnings = [];

  if (!bundle || typeof bundle !== 'object') {
    return {
      valid: false,
      errors: ['Bundle must be a JSON object.'],
      warnings: [],
      validationLevels: {
        jsonParsed: false,
        genericFhirValid: false,
        abdmProfileValid: false,
        terminologyValid: false,
        structuralValid: false,
        profileUrlsValid: false,
        coreTerminologyValid: false,
        fullIgConformance: false
      },
      summary: { resourceCount: 0, unresolvedReferences: [] }
    };
  }

  if (expectedHiType && !SUPPORTED_M2_HI_TYPES.includes(expectedHiType)) {
    genericErrors.push(`Unsupported hiType "${expectedHiType}".`);
  }

  if (bundle.resourceType !== 'Bundle') {
    genericErrors.push('Bundle.resourceType must be "Bundle".');
  }
  if (bundle.id !== undefined && !FHIR_ID_RE.test(String(bundle.id))) {
    genericErrors.push('Bundle.id must conform to HL7 FHIR id syntax ([A-Za-z0-9-.]{1,64}).');
  }
  if (bundle.type !== 'document') {
    genericErrors.push('Bundle.type must be "document".');
  }
  if (!bundle.meta?.versionId || !FHIR_ID_RE.test(String(bundle.meta.versionId))) {
    profileErrorsList.push('Bundle.meta.versionId is required by NRCeS DocumentBundle profile.');
  }
  if (bundle.meta?.lastUpdated !== undefined && !isIsoDateTime(bundle.meta.lastUpdated)) {
    genericErrors.push('Bundle.meta.lastUpdated must be a valid FHIR instant.');
  }
  if (!Array.isArray(bundle.meta?.profile) || !bundle.meta.profile.includes(FHIR_PROFILES.DocumentBundle)) {
    profileErrorsList.push(`Bundle.meta.profile must include ${FHIR_PROFILES.DocumentBundle}.`);
  }
  if (!bundle.identifier?.system || !isValidUri(bundle.identifier.system) || !bundle.identifier?.value) {
    profileErrorsList.push('Bundle.identifier.system (URI) and Bundle.identifier.value are required.');
  }
  if (!isIsoDateTime(bundle.timestamp)) {
    genericErrors.push('Bundle.timestamp must be a valid ISO-8601 dateTime instant.');
  }

  validateExtensions(bundle, '$', profileErrorsList);

  const entries = Array.isArray(bundle.entry) ? bundle.entry : [];
  if (entries.length < 2) {
    genericErrors.push('Bundle.entry must contain at least Composition and Patient entries.');
  }

  const entryMap = new Map();
  for (let idx = 0; idx < entries.length; idx += 1) {
    const e = entries[idx];
    if (!e?.fullUrl || typeof e.fullUrl !== 'string') {
      genericErrors.push(`Bundle.entry[${idx}].fullUrl is required.`);
    } else if (entryMap.has(e.fullUrl)) {
      genericErrors.push(`Duplicate Bundle.entry.fullUrl "${e.fullUrl}".`);
    } else {
      entryMap.set(e.fullUrl, e.resource || null);
    }
    if (!e?.resource || typeof e.resource !== 'object' || !e.resource.resourceType) {
      genericErrors.push(`Bundle.entry[${idx}].resource.resourceType is required.`);
    } else if (e.resource.id !== undefined && !FHIR_ID_RE.test(String(e.resource.id))) {
      genericErrors.push(`Bundle.entry[${idx}].resource.id violates FHIR id data type.`);
    }
  }

  const firstResource = entries[0]?.resource;
  if (!firstResource || firstResource.resourceType !== 'Composition') {
    genericErrors.push('Bundle.entry[0].resource must be a Composition resource.');
  } else {
    const hiType = expectedHiType;
    if (hiType && (!Array.isArray(firstResource.meta?.profile) || !firstResource.meta.profile.includes(FHIR_PROFILES[hiType]))) {
      profileErrorsList.push(`Composition.meta.profile must include ${FHIR_PROFILES[hiType]}.`);
    }
    if (!firstResource.status || !VALID_COMPOSITION_STATUSES.has(firstResource.status)) {
      genericErrors.push('Composition.status must be one of: preliminary, final, amended, entered-in-error.');
    }
    if (!firstResource.subject?.reference) {
      genericErrors.push('Composition.subject.reference is required.');
    } else if (entryMap.get(firstResource.subject.reference)?.resourceType !== 'Patient') {
      profileErrorsList.push('Composition.subject.reference must resolve to a Patient entry.');
    }
    if (!isIsoDateTime(firstResource.date)) {
      genericErrors.push('Composition.date must be a valid ISO-8601 dateTime.');
    }
    if (!Array.isArray(firstResource.author) || firstResource.author.length === 0) {
      genericErrors.push('Composition.author is required.');
    } else {
      for (const [aIdx, auth] of firstResource.author.entries()) {
        if (!auth?.reference) {
          profileErrorsList.push(`Composition.author[${aIdx}].reference is required.`);
        } else {
          const authType = entryMap.get(auth.reference)?.resourceType;
          if (authType && !['Practitioner', 'PractitionerRole', 'Organization', 'Patient', 'Device', 'RelatedPerson'].includes(authType)) {
            profileErrorsList.push(`Composition.author[${aIdx}] cannot reference ${authType}.`);
          }
        }
      }
    }
    if (firstResource.custodian?.reference) {
      const custType = entryMap.get(firstResource.custodian.reference)?.resourceType;
      if (custType && custType !== 'Organization') {
        profileErrorsList.push('Composition.custodian.reference must resolve to an Organization.');
      }
    }
    if (!firstResource.title || typeof firstResource.title !== 'string') {
      genericErrors.push('Composition.title is required.');
    }

    if (Array.isArray(firstResource.attester)) {
      for (const [idx, att] of firstResource.attester.entries()) {
        if (!VALID_COMPOSITION_ATTESTER_MODES.has(att?.mode)) {
          genericErrors.push(`Composition.attester[${idx}].mode must be personal, professional, legal, or official.`);
        }
      }
    }
    if (Array.isArray(firstResource.relatesTo)) {
      for (const [idx, rel] of firstResource.relatesTo.entries()) {
        if (!VALID_COMPOSITION_RELATES_TO_CODES.has(rel?.code)) {
          genericErrors.push(`Composition.relatesTo[${idx}].code is required and must be valid.`);
        }
        if (!rel?.targetReference?.reference && !rel?.targetIdentifier?.value) {
          genericErrors.push(`Composition.relatesTo[${idx}] requires targetReference or targetIdentifier.`);
        }
      }
    }

    if (hiType && COMPOSITION_TYPES[hiType]?.coding) {
      const expectedCode = COMPOSITION_TYPES[hiType].coding[0].code;
      const typeCodings = firstResource.type?.coding || [];
      if (typeCodings.length !== 1) {
        profileErrorsList.push(`Composition.type.coding cardinality must be 1..1 for ${hiType}.`);
      }
      const hasFixedCode = typeCodings.some(
        (c) => c.system === 'http://snomed.info/sct' && c.code === expectedCode
      );
      if (!hasFixedCode) {
        terminologyErrorsList.push(`Composition.type.coding must carry SNOMED CT code ${expectedCode} for ${hiType}.`);
      }
    } else if (hiType === 'WellnessRecord') {
      const hasType = Boolean(firstResource.type?.text || (Array.isArray(firstResource.type?.coding) && firstResource.type.coding.length > 0));
      if (!hasType) {
        terminologyErrorsList.push('Composition.type (text or coding) is required for WellnessRecord.');
      }
    }

    const sections = Array.isArray(firstResource.section) ? firstResource.section : [];
    if (sections.length === 0) {
      profileErrorsList.push('Composition.section must contain at least one section.');
    } else {
      if (hiType === 'ImmunizationRecord' && sections.length !== 1) {
        profileErrorsList.push('ImmunizationRecord Composition.section cardinality is 1..1.');
      }
      for (const [sIdx, sec] of sections.entries()) {
        if (!Array.isArray(sec.entry) || sec.entry.length === 0) {
          profileErrorsList.push(`Composition.section[${sIdx}] "${sec.title || 'unnamed'}" must have at least one entry reference.`);
        }
        if (hiType === 'ImmunizationRecord') {
          const hasImmSecCode = (sec.code?.coding || []).some(
            (c) => c.system === 'http://snomed.info/sct' && c.code === '41000179103'
          );
          if (!hasImmSecCode) {
            terminologyErrorsList.push('ImmunizationRecord Composition.section.code must bind SNOMED CT code 41000179103.');
          }
        } else if (hiType === 'OPConsultRecord' && sec.code?.coding?.length) {
          const hasKnownSectionCode = sec.code.coding.some(
            (c) => c.system === 'http://snomed.info/sct' && OP_CONSULT_SECTION_CODE_SET.has(c.code)
          );
          if (!hasKnownSectionCode && sec.code.coding.some((c) => c.system !== 'http://snomed.info/sct')) {
            terminologyErrorsList.push(`OPConsultRecord Composition.section[${sIdx}].code must use SNOMED CT system.`);
          }
        }
      }
    }

    if (hiType === 'OPConsultRecord') {
      if (!firstResource.encounter?.reference) {
        profileErrorsList.push('OPConsultRecord Composition.encounter.reference is required (min 1..1).');
      } else if (entryMap.get(firstResource.encounter.reference)?.resourceType !== 'Encounter') {
        profileErrorsList.push('OPConsultRecord Composition.encounter.reference must resolve to an Encounter resource.');
      }
    }
  }

  const patientEntries = entries.filter((e) => e?.resource?.resourceType === 'Patient');
  if (patientEntries.length === 0) {
    genericErrors.push('Bundle must include a Patient resource.');
  } else {
    const patient = patientEntries[0].resource;
    if (!Array.isArray(patient.identifier) || patient.identifier.length === 0) {
      profileErrorsList.push('Patient.identifier is required (min 1..*).');
    } else {
      for (const [iIdx, ident] of patient.identifier.entries()) {
        if (!ident?.value) {
          genericErrors.push(`Patient.identifier[${iIdx}].value is required.`);
        }
        if (ident?.type?.coding) {
          for (const c of ident.type.coding) {
            if (c.system && !isValidUri(c.system)) {
              terminologyErrorsList.push(`Patient.identifier[${iIdx}].type.coding.system must be a valid URI.`);
            }
          }
        }
      }
    }
    if (!Array.isArray(patient.name) || patient.name.length === 0) {
      profileErrorsList.push('Patient.name is required.');
    }
    if (!patient.gender || !VALID_PATIENT_GENDERS.has(patient.gender)) {
      terminologyErrorsList.push('Patient.gender must be one of: male, female, other, unknown.');
    }
    if (patient.birthDate !== undefined && !FHIR_DATE_RE.test(String(patient.birthDate))) {
      genericErrors.push('Patient.birthDate must conform to FHIR date syntax (YYYY, YYYY-MM, or YYYY-MM-DD).');
    }
    if (!Array.isArray(patient.meta?.profile) || !patient.meta.profile.includes(FHIR_PROFILES.Patient)) {
      profileErrorsList.push(`Patient.meta.profile must include ${FHIR_PROFILES.Patient}.`);
    }
  }

  const resourceTypes = new Set(entries.map((e) => e?.resource?.resourceType).filter(Boolean));

  for (const e of entries) {
    const res = e?.resource;
    if (!res) continue;
    if (res.resourceType === 'Practitioner') {
      if (!Array.isArray(res.meta?.profile) || !res.meta.profile.includes(FHIR_PROFILES.Practitioner)) {
        profileErrorsList.push(`Practitioner.meta.profile must include ${FHIR_PROFILES.Practitioner}.`);
      }
      if (!Array.isArray(res.identifier) || res.identifier.length === 0) {
        profileErrorsList.push('Practitioner.identifier is required.');
      }
      if (!Array.isArray(res.name) || res.name.length === 0) {
        profileErrorsList.push('Practitioner.name is required.');
      }
    }
    if (res.resourceType === 'Organization') {
      if (!Array.isArray(res.meta?.profile) || !res.meta.profile.includes(FHIR_PROFILES.Organization)) {
        profileErrorsList.push(`Organization.meta.profile must include ${FHIR_PROFILES.Organization}.`);
      }
      if (!res.name && (!Array.isArray(res.identifier) || res.identifier.length === 0)) {
        profileErrorsList.push('Organization must specify name or identifier.');
      }
    }
    if (res.resourceType === 'Encounter') {
      if (!res.status) genericErrors.push('Encounter.status is required.');
      if (!res.class?.code || !res.class?.system) {
        terminologyErrorsList.push('Encounter.class must include coding system and code.');
      }
      if (!res.subject?.reference) genericErrors.push('Encounter.subject.reference is required.');
    }
    if (res.resourceType === 'Condition') {
      if (!res.code || (!res.code.text && (!Array.isArray(res.code.coding) || res.code.coding.length === 0))) {
        terminologyErrorsList.push('Condition.code must specify coding or text.');
      }
      if (!res.subject?.reference) genericErrors.push('Condition.subject.reference is required.');
    }
    if (res.resourceType === 'MedicationRequest') {
      if (!VALID_MED_REQUEST_STATUSES.has(res.status)) genericErrors.push('MedicationRequest.status must be a valid HL7 status.');
      if (!res.intent) genericErrors.push('MedicationRequest.intent is required.');
      if (!res.subject?.reference) genericErrors.push('MedicationRequest.subject.reference is required.');
    }
  }

  if (expectedHiType === 'ImmunizationRecord') {
    const immEntries = entries.filter((e) => e?.resource?.resourceType === 'Immunization');
    if (immEntries.length === 0) {
      profileErrorsList.push('ImmunizationRecord bundle must contain at least one Immunization resource.');
    }
    for (const e of immEntries) {
      const imm = e.resource;
      if (!Array.isArray(imm.meta?.profile) || !imm.meta.profile.includes(FHIR_PROFILES.Immunization)) {
        profileErrorsList.push(`Immunization.meta.profile must include ${FHIR_PROFILES.Immunization}.`);
      }
      if (!VALID_IMMUNIZATION_STATUSES.has(imm.status)) {
        terminologyErrorsList.push('Immunization.status must be completed, entered-in-error, or not-done.');
      }
      if (!imm.vaccineCode || (!imm.vaccineCode.text && (!Array.isArray(imm.vaccineCode.coding) || imm.vaccineCode.coding.length === 0))) {
        terminologyErrorsList.push('Immunization.vaccineCode must carry coding or text.');
      }
      if (!imm.patient?.reference || entryMap.get(imm.patient.reference)?.resourceType !== 'Patient') {
        genericErrors.push('Immunization.patient.reference must resolve to Patient.');
      }
      if (!isFhirDateOrDateTime(imm.occurrenceDateTime) && typeof imm.occurrenceString !== 'string') {
        genericErrors.push('Immunization.occurrence[x] (occurrenceDateTime or occurrenceString) is required.');
      }
    }
  }

  if (expectedHiType === 'WellnessRecord') {
    const obsEntries = entries.filter((e) => e?.resource?.resourceType === 'Observation');
    if (obsEntries.length === 0) {
      profileErrorsList.push('WellnessRecord bundle must contain at least one Observation resource.');
    }
    for (const e of obsEntries) {
      const obs = e.resource;
      const obsProfiles = Array.isArray(obs.meta?.profile) ? obs.meta.profile : [];
      if (!obsProfiles.some((p) => VALID_OBSERVATION_PROFILES.has(p))) {
        profileErrorsList.push('Observation.meta.profile must reference a valid NRCeS Observation profile.');
      }
      if (!VALID_OBSERVATION_STATUSES.has(obs.status)) {
        terminologyErrorsList.push('Observation.status must be a valid HL7 Observation status.');
      }
      if (!obs.code || (!obs.code.text && (!Array.isArray(obs.code.coding) || obs.code.coding.length === 0))) {
        terminologyErrorsList.push('Observation.code must contain coding or text.');
      } else if (Array.isArray(obs.code.coding)) {
        for (const c of obs.code.coding) {
          if (!c.system || !isValidUri(c.system) || !c.code) {
            terminologyErrorsList.push('Observation.code.coding items must include valid system URI and code.');
          }
        }
      }
      if (!obs.subject?.reference || entryMap.get(obs.subject.reference)?.resourceType !== 'Patient') {
        genericErrors.push('Observation.subject.reference must resolve to Patient.');
      }
      if (obs.effectiveDateTime !== undefined && !isFhirDateOrDateTime(obs.effectiveDateTime)) {
        genericErrors.push('Observation.effectiveDateTime must be a valid FHIR date or dateTime.');
      }
      if (obs.valueQuantity) {
        if (typeof obs.valueQuantity.value !== 'number' || Number.isNaN(obs.valueQuantity.value)) {
          genericErrors.push('Observation.valueQuantity.value must be a valid number.');
        }
        if (obs.valueQuantity.system && obs.valueQuantity.system !== 'http://unitsofmeasure.org') {
          terminologyErrorsList.push('Observation.valueQuantity.system should bind http://unitsofmeasure.org.');
        }
      }
    }
  }

  if (expectedHiType === 'OPConsultRecord' && !resourceTypes.has('Encounter')) {
    profileErrorsList.push('OPConsultRecord bundle must contain an Encounter resource.');
  }

  // Verify RelatedPerson entries reference the child Patient resource
  for (const e of entries) {
    if (e?.resource?.resourceType === 'RelatedPerson') {
      const rp = e.resource;
      if (!rp.patient?.reference || entryMap.get(rp.patient.reference)?.resourceType !== 'Patient') {
        genericErrors.push('RelatedPerson.patient.reference must resolve to the child Patient entry.');
      }
    }
  }

  // Verify every internal reference resolves within the Bundle
  const refs = collectReferences(bundle);
  const unresolvedReferences = [];
  for (const r of refs) {
    if (!entryMap.has(r.reference)) {
      unresolvedReferences.push(r);
      genericErrors.push(`Unresolved reference at ${r.path}: "${r.reference}" does not match any Bundle.entry.fullUrl.`);
    }
  }

  if (entries.some((e) => e?.resource?.resourceType === 'Patient' && !e.resource.birthDate)) {
    warnings.push('Patient.birthDate is omitted.');
  }

  const allErrors = [...genericErrors, ...profileErrorsList, ...terminologyErrorsList];
  const genericFhirValid = genericErrors.length === 0;
  const abdmProfileValid = profileErrorsList.length === 0;
  const terminologyValid = terminologyErrorsList.length === 0;

  return {
    valid: allErrors.length === 0,
    errors: allErrors,
    warnings,
    validationLevels: {
      jsonParsed: true,
      genericFhirValid,
      abdmProfileValid,
      terminologyValid,
      structuralValid: allErrors.length === 0,
      profileUrlsValid: abdmProfileValid,
      coreTerminologyValid: terminologyValid,
      fullIgConformance: false
    },
    summary: {
      hiType: expectedHiType || null,
      profile: expectedHiType ? FHIR_PROFILES[expectedHiType] : null,
      resourceCount: entries.length,
      resourceTypes: [...resourceTypes],
      sectionCount: Array.isArray(firstResource?.section) ? firstResource.section.length : 0,
      unresolvedReferences
    }
  };
}
