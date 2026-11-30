import { COMPOSITION_TYPES, FHIR_PROFILES, SUPPORTED_M2_HI_TYPES } from './profiles.js';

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

/**
 * Validates an ABDM NRCeS R4 (v6.5.0) DocumentBundle structurally and checks internal reference integrity.
 */
export function validateFhirDocumentBundle(bundle, expectedHiType) {
  const errors = [];
  const warnings = [];

  if (!bundle || typeof bundle !== 'object') {
    return {
      valid: false,
      errors: ['Bundle must be a JSON object.'],
      warnings: [],
      summary: { resourceCount: 0, unresolvedReferences: [] }
    };
  }

  if (expectedHiType && !SUPPORTED_M2_HI_TYPES.includes(expectedHiType)) {
    errors.push(`Unsupported hiType "${expectedHiType}".`);
  }

  if (bundle.resourceType !== 'Bundle') {
    errors.push('Bundle.resourceType must be "Bundle".');
  }
  if (bundle.type !== 'document') {
    errors.push('Bundle.type must be "document".');
  }
  if (!bundle.meta?.versionId) {
    errors.push('Bundle.meta.versionId is required by DocumentBundle profile.');
  }
  if (!Array.isArray(bundle.meta?.profile) || !bundle.meta.profile.includes(FHIR_PROFILES.DocumentBundle)) {
    errors.push(`Bundle.meta.profile must include ${FHIR_PROFILES.DocumentBundle}.`);
  }
  if (!bundle.identifier?.system || !bundle.identifier?.value) {
    errors.push('Bundle.identifier.system and Bundle.identifier.value are required.');
  }
  if (!bundle.timestamp) {
    errors.push('Bundle.timestamp is required.');
  }

  const entries = Array.isArray(bundle.entry) ? bundle.entry : [];
  if (entries.length < 2) {
    errors.push('Bundle.entry must contain at least Composition and Patient entries.');
  }

  const fullUrls = new Set(entries.map((e) => e?.fullUrl).filter(Boolean));
  const firstResource = entries[0]?.resource;
  if (!firstResource || firstResource.resourceType !== 'Composition') {
    errors.push('Bundle.entry[0].resource must be a Composition resource.');
  } else {
    const hiType = expectedHiType;
    if (hiType && (!Array.isArray(firstResource.meta?.profile) || !firstResource.meta.profile.includes(FHIR_PROFILES[hiType]))) {
      errors.push(`Composition.meta.profile must include ${FHIR_PROFILES[hiType]}.`);
    }
    if (!firstResource.status) {
      errors.push('Composition.status is required.');
    }
    if (!firstResource.subject?.reference) {
      errors.push('Composition.subject.reference is required.');
    }
    if (!firstResource.date) {
      errors.push('Composition.date is required.');
    }
    if (!Array.isArray(firstResource.author) || firstResource.author.length === 0) {
      errors.push('Composition.author is required.');
    }
    if (!firstResource.title) {
      errors.push('Composition.title is required.');
    }

    if (hiType && COMPOSITION_TYPES[hiType]?.coding) {
      const expectedCode = COMPOSITION_TYPES[hiType].coding[0].code;
      const hasFixedCode = (firstResource.type?.coding || []).some(
        (c) => c.system === 'http://snomed.info/sct' && c.code === expectedCode
      );
      if (!hasFixedCode) {
        errors.push(`Composition.type.coding must carry SNOMED CT code ${expectedCode} for ${hiType}.`);
      }
    } else if (hiType === 'WellnessRecord' && !firstResource.type?.text) {
      errors.push('Composition.type.text is required for WellnessRecord.');
    }

    const sections = Array.isArray(firstResource.section) ? firstResource.section : [];
    if (sections.length === 0) {
      errors.push('Composition.section must contain at least one section.');
    } else {
      for (const sec of sections) {
        if (!Array.isArray(sec.entry) || sec.entry.length === 0) {
          errors.push(`Composition.section "${sec.title || 'unnamed'}" must have at least one entry reference.`);
        }
      }
    }
  }

  const patientEntries = entries.filter((e) => e?.resource?.resourceType === 'Patient');
  if (patientEntries.length === 0) {
    errors.push('Bundle must include a Patient resource.');
  } else {
    const patient = patientEntries[0].resource;
    if (!Array.isArray(patient.identifier) || patient.identifier.length === 0) {
      errors.push('Patient.identifier is required.');
    }
    if (!Array.isArray(patient.name) || patient.name.length === 0) {
      errors.push('Patient.name is required.');
    }
    if (!patient.gender) {
      errors.push('Patient.gender is required.');
    }
  }

  const resourceTypes = new Set(entries.map((e) => e?.resource?.resourceType).filter(Boolean));
  if (expectedHiType === 'ImmunizationRecord' && !resourceTypes.has('Immunization')) {
    errors.push('ImmunizationRecord bundle must contain at least one Immunization resource.');
  }
  if (expectedHiType === 'WellnessRecord' && !resourceTypes.has('Observation')) {
    errors.push('WellnessRecord bundle must contain at least one Observation resource.');
  }
  if (expectedHiType === 'OPConsultRecord' && !resourceTypes.has('Encounter')) {
    errors.push('OPConsultRecord bundle must contain an Encounter resource.');
  }

  // Verify every internal reference resolves within the Bundle
  const refs = collectReferences(bundle);
  const unresolvedReferences = [];
  for (const r of refs) {
    if (!fullUrls.has(r.reference)) {
      unresolvedReferences.push(r);
      errors.push(`Unresolved reference at ${r.path}: "${r.reference}" does not match any Bundle.entry.fullUrl.`);
    }
  }

  if (entries.some((e) => e?.resource?.resourceType === 'Patient' && !e.resource.birthDate)) {
    warnings.push('Patient.birthDate is omitted.');
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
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
