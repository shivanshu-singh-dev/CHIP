import crypto from 'node:crypto';
import {
  COMPOSITION_TYPES,
  FHIR_PROFILES,
  OP_CONSULT_SECTION_CODES,
  SUPPORTED_M2_HI_TYPES
} from './profiles.js';

function newUrn() {
  return `urn:uuid:${crypto.randomUUID()}`;
}

function formatFhirDate(value) {
  if (!value) return undefined;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  const str = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    return str.slice(0, 10);
  }
  const parsed = new Date(str);
  return Number.isNaN(parsed.getTime()) ? str.slice(0, 10) : parsed.toISOString().slice(0, 10);
}

function mapFhirGender(gender) {
  const g = String(gender || '').trim().toUpperCase();
  if (g === 'M' || g === 'MALE') return 'male';
  if (g === 'F' || g === 'FEMALE') return 'female';
  if (g === 'O' || g === 'OTHER') return 'other';
  return 'unknown';
}

function buildPatientEntry({ child, facility }) {
  const fullUrl = newUrn();
  const id = fullUrl.replace('urn:uuid:', '');
  const identifiers = [
    {
      type: {
        coding: [
          {
            system: 'http://terminology.hl7.org/CodeSystem/v2-0203',
            code: 'MR',
            display: 'Medical record number'
          }
        ]
      },
      system: `https://chip.wombto18.local/facilities/${encodeURIComponent(facility.hipId || 'sandbox')}/mrn`,
      value: child.id
    }
  ];

  // Only include ABHA identifiers if the child explicitly has their own ABHA identity.
  // Never copy a guardian's ABHA Address onto the child Patient resource.
  const childAbhaNumber = child.child_abha_number || child.abha_number;
  if (childAbhaNumber) {
    identifiers.push({
      type: {
        coding: [
          {
            system: 'http://terminology.hl7.org/CodeSystem/v2-0203',
            code: 'MR',
            display: 'Medical record number'
          },
          {
            system: 'https://nrces.in/ndhm/fhir/r4/CodeSystem/ndhm-identifier-type-code',
            code: 'HIN',
            display: 'Health ID Number'
          }
        ]
      },
      system: 'https://healthid.ndhm.gov.in',
      value: childAbhaNumber
    });
  }

  const childAbhaAddress = child.child_abha_address || child.abha_address;
  if (childAbhaAddress) {
    identifiers.push({
      type: {
        coding: [
          {
            system: 'https://nrces.in/ndhm/fhir/r4/CodeSystem/ndhm-identifier-type-code',
            code: 'ABHA',
            display: 'ABHA Address'
          }
        ]
      },
      system: 'https://healthid.ndhm.gov.in',
      value: childAbhaAddress
    });
  }

  const resource = {
    resourceType: 'Patient',
    id,
    meta: {
      profile: [FHIR_PROFILES.Patient]
    },
    identifier: identifiers,
    name: [
      {
        text: child.full_name
      }
    ],
    gender: mapFhirGender(child.gender),
    ...(child.date_of_birth ? { birthDate: formatFhirDate(child.date_of_birth) } : {})
  };

  return { fullUrl, resource };
}

function buildPractitionerEntry({ practitionerName, practitionerId }) {
  const fullUrl = newUrn();
  const id = fullUrl.replace('urn:uuid:', '');
  const resource = {
    resourceType: 'Practitioner',
    id,
    meta: {
      profile: [FHIR_PROFILES.Practitioner]
    },
    identifier: [
      {
        type: {
          coding: [
            {
              system: 'http://terminology.hl7.org/CodeSystem/v2-0203',
              code: 'MD',
              display: 'Medical License number'
            }
          ]
        },
        system: 'https://doctor.ndhm.gov.in',
        value: practitionerId || `CHIP-DOC-${id.slice(0, 8)}`
      }
    ],
    name: [{ text: practitionerName || 'Dr. CHIP Pediatrician' }]
  };
  return { fullUrl, resource };
}

function buildOrganizationEntry({ organizationName, facility }) {
  const fullUrl = newUrn();
  const id = fullUrl.replace('urn:uuid:', '');
  const resource = {
    resourceType: 'Organization',
    id,
    meta: {
      profile: [FHIR_PROFILES.Organization]
    },
    identifier: [
      {
        type: {
          coding: [
            {
              system: 'http://terminology.hl7.org/CodeSystem/v2-0203',
              code: 'PRN',
              display: 'Provider number'
            }
          ]
        },
        system: 'https://facility.ndhm.gov.in',
        value: facility.hfrId || facility.hipId || 'CHIP-SANDBOX-HIP'
      }
    ],
    name: organizationName || facility.hipName || 'CHIP Child Health Sandbox Clinic'
  };
  return { fullUrl, resource };
}

function wrapDocumentBundle({
  bundleId = crypto.randomUUID(),
  timestamp = new Date().toISOString(),
  compositionEntry,
  otherEntries
}) {
  return {
    resourceType: 'Bundle',
    id: bundleId,
    meta: {
      versionId: '1',
      lastUpdated: timestamp,
      profile: [FHIR_PROFILES.DocumentBundle],
      security: [
        {
          system: 'http://terminology.hl7.org/CodeSystem/v3-Confidentiality',
          code: 'V',
          display: 'very restricted'
        }
      ]
    },
    identifier: {
      system: 'https://chip.wombto18.local/bundles',
      value: bundleId
    },
    type: 'document',
    timestamp,
    entry: [compositionEntry, ...otherEntries]
  };
}

export function buildImmunizationRecordBundle({ child, record, facility = {} }) {
  const timestamp = record.recordedAt || new Date().toISOString();
  const clinical = record.clinicalData || {};
  const patientEntry = buildPatientEntry({ child, facility });
  const practitionerEntry = buildPractitionerEntry({
    practitionerName: record.practitionerName,
    practitionerId: clinical.practitionerId
  });
  const orgEntry = buildOrganizationEntry({
    organizationName: record.organizationName,
    facility
  });

  const vaccines = Array.isArray(clinical.vaccines) && clinical.vaccines.length > 0
    ? clinical.vaccines
    : [
        {
          vaccineName: clinical.vaccineName || 'BCG Vaccine',
          vaccineCode: clinical.vaccineCode || '19',
          vaccineSystem: clinical.vaccineSystem || 'http://hl7.org/fhir/sid/cvx',
          occurrenceDateTime: clinical.occurrenceDateTime || timestamp,
          lotNumber: clinical.lotNumber || 'LOT-CHIP-001',
          doseNumber: clinical.doseNumber || 1,
          route: clinical.route || 'Intradermal',
          site: clinical.site || 'Left upper arm',
          nextDueDate: clinical.nextDueDate || null
        }
      ];

  const sectionEntries = [];
  const otherEntries = [practitionerEntry, orgEntry, patientEntry];

  for (const v of vaccines) {
    const immUrl = newUrn();
    const immId = immUrl.replace('urn:uuid:', '');
    const immResource = {
      resourceType: 'Immunization',
      id: immId,
      meta: { profile: [FHIR_PROFILES.Immunization] },
      status: 'completed',
      vaccineCode: {
        coding: [
          {
            system: v.vaccineSystem || 'http://hl7.org/fhir/sid/cvx',
            code: String(v.vaccineCode || '19'),
            display: v.vaccineName || 'Childhood Vaccine'
          }
        ],
        text: v.vaccineName || 'Childhood Vaccine'
      },
      patient: { reference: patientEntry.fullUrl, display: child.full_name },
      occurrenceDateTime: v.occurrenceDateTime || timestamp,
      lotNumber: v.lotNumber || 'LOT-CHIP-001',
      performer: [
        {
          actor: { reference: practitionerEntry.fullUrl, display: practitionerEntry.resource.name[0].text }
        }
      ],
      protocolApplied: [
        {
          doseNumberPositiveInt: Number(v.doseNumber || 1)
        }
      ]
    };
    otherEntries.push({ fullUrl: immUrl, resource: immResource });
    sectionEntries.push({ reference: immUrl, type: 'Immunization' });

    if (v.nextDueDate) {
      const recUrl = newUrn();
      const recId = recUrl.replace('urn:uuid:', '');
      const recResource = {
        resourceType: 'ImmunizationRecommendation',
        id: recId,
        meta: { profile: [FHIR_PROFILES.ImmunizationRecommendation] },
        patient: { reference: patientEntry.fullUrl, display: child.full_name },
        date: timestamp,
        recommendation: [
          {
            vaccineCode: [
              {
                coding: [
                  {
                    system: v.vaccineSystem || 'http://hl7.org/fhir/sid/cvx',
                    code: String(v.vaccineCode || '19'),
                    display: v.vaccineName || 'Childhood Vaccine'
                  }
                ]
              }
            ],
            forecastStatus: {
              coding: [
                {
                  system: 'http://terminology.hl7.org/CodeSystem/immunization-recommendation-status',
                  code: 'due',
                  display: 'Due'
                }
              ]
            },
            dateCriterion: [
              {
                code: {
                  coding: [
                    {
                      system: 'http://loinc.org',
                      code: '30980-7',
                      display: 'Date vaccine due'
                    }
                  ]
                },
                value: formatFhirDate(v.nextDueDate)
              }
            ]
          }
        ]
      };
      otherEntries.push({ fullUrl: recUrl, resource: recResource });
      sectionEntries.push({ reference: recUrl, type: 'ImmunizationRecommendation' });
    }
  }

  const compUrl = newUrn();
  const compId = compUrl.replace('urn:uuid:', '');
  const compositionEntry = {
    fullUrl: compUrl,
    resource: {
      resourceType: 'Composition',
      id: compId,
      meta: {
        versionId: '1',
        lastUpdated: timestamp,
        profile: [FHIR_PROFILES.ImmunizationRecord]
      },
      status: 'final',
      type: structuredClone(COMPOSITION_TYPES.ImmunizationRecord),
      subject: { reference: patientEntry.fullUrl, display: child.full_name },
      date: timestamp,
      author: [{ reference: practitionerEntry.fullUrl, display: practitionerEntry.resource.name[0].text }],
      title: record.title || 'Immunization Record',
      custodian: { reference: orgEntry.fullUrl, display: orgEntry.resource.name },
      section: [
        {
          title: 'Immunization record',
          code: {
            coding: [
              {
                system: 'http://snomed.info/sct',
                code: '41000179103',
                display: 'Immunization record'
              }
            ]
          },
          entry: sectionEntries
        }
      ]
    }
  };

  return wrapDocumentBundle({ timestamp, compositionEntry, otherEntries });
}

function buildObservationEntry({
  profile,
  code,
  display,
  system = 'http://loinc.org',
  value,
  unit,
  unitCode,
  patientUrl,
  patientName,
  practitionerUrl,
  effectiveDateTime
}) {
  const fullUrl = newUrn();
  const id = fullUrl.replace('urn:uuid:', '');
  const resource = {
    resourceType: 'Observation',
    id,
    meta: { profile: [profile] },
    status: 'final',
    code: {
      coding: [{ system, code, display }],
      text: display
    },
    subject: { reference: patientUrl, display: patientName },
    effectiveDateTime,
    performer: [{ reference: practitionerUrl }],
    ...(typeof value === 'number'
      ? {
          valueQuantity: {
            value,
            unit: unit || '',
            system: 'http://unitsofmeasure.org',
            code: unitCode || unit || ''
          }
        }
      : { valueString: String(value) })
  };
  return { fullUrl, resource };
}

export function buildWellnessRecordBundle({ child, record, facility = {} }) {
  const timestamp = record.recordedAt || new Date().toISOString();
  const clinical = record.clinicalData || {};
  const patientEntry = buildPatientEntry({ child, facility });
  const practitionerEntry = buildPractitionerEntry({
    practitionerName: record.practitionerName,
    practitionerId: clinical.practitionerId
  });
  const orgEntry = buildOrganizationEntry({
    organizationName: record.organizationName,
    facility
  });

  const otherEntries = [practitionerEntry, patientEntry, orgEntry];
  const sections = [];

  const vitalEntries = [];
  if (clinical.temperatureC !== undefined && clinical.temperatureC !== null) {
    const obs = buildObservationEntry({
      profile: FHIR_PROFILES.ObservationVitalSigns,
      code: '8310-5',
      display: 'Body temperature',
      value: Number(clinical.temperatureC),
      unit: 'Cel',
      unitCode: 'Cel',
      patientUrl: patientEntry.fullUrl,
      patientName: child.full_name,
      practitionerUrl: practitionerEntry.fullUrl,
      effectiveDateTime: timestamp
    });
    otherEntries.push(obs);
    vitalEntries.push({ reference: obs.fullUrl, type: 'Observation' });
  }
  if (clinical.heartRateBpm !== undefined && clinical.heartRateBpm !== null) {
    const obs = buildObservationEntry({
      profile: FHIR_PROFILES.ObservationVitalSigns,
      code: '8867-4',
      display: 'Heart rate',
      value: Number(clinical.heartRateBpm),
      unit: '/min',
      unitCode: '/min',
      patientUrl: patientEntry.fullUrl,
      patientName: child.full_name,
      practitionerUrl: practitionerEntry.fullUrl,
      effectiveDateTime: timestamp
    });
    otherEntries.push(obs);
    vitalEntries.push({ reference: obs.fullUrl, type: 'Observation' });
  }
  if (vitalEntries.length > 0) {
    sections.push({ title: 'Vital Signs', entry: vitalEntries });
  }

  const bodyEntries = [];
  if (clinical.heightCm !== undefined && clinical.heightCm !== null) {
    const obs = buildObservationEntry({
      profile: FHIR_PROFILES.ObservationBodyMeasurement,
      code: '8302-2',
      display: 'Body height',
      value: Number(clinical.heightCm),
      unit: 'cm',
      unitCode: 'cm',
      patientUrl: patientEntry.fullUrl,
      patientName: child.full_name,
      practitionerUrl: practitionerEntry.fullUrl,
      effectiveDateTime: timestamp
    });
    otherEntries.push(obs);
    bodyEntries.push({ reference: obs.fullUrl, type: 'Observation' });
  }
  if (clinical.weightKg !== undefined && clinical.weightKg !== null) {
    const obs = buildObservationEntry({
      profile: FHIR_PROFILES.ObservationBodyMeasurement,
      code: '29463-7',
      display: 'Body weight',
      value: Number(clinical.weightKg),
      unit: 'kg',
      unitCode: 'kg',
      patientUrl: patientEntry.fullUrl,
      patientName: child.full_name,
      practitionerUrl: practitionerEntry.fullUrl,
      effectiveDateTime: timestamp
    });
    otherEntries.push(obs);
    bodyEntries.push({ reference: obs.fullUrl, type: 'Observation' });
  }
  if (bodyEntries.length > 0) {
    sections.push({ title: 'Body Measurement', entry: bodyEntries });
  }

  // Ensure at least one Observation exists if caller omitted numeric vitals/body fields
  if (sections.length === 0) {
    const obs = buildObservationEntry({
      profile: FHIR_PROFILES.ObservationGeneralAssessment,
      code: '364662003',
      display: 'General well-being finding',
      system: 'http://snomed.info/sct',
      value: clinical.assessmentNotes || 'Routine pediatric wellness check completed',
      patientUrl: patientEntry.fullUrl,
      patientName: child.full_name,
      practitionerUrl: practitionerEntry.fullUrl,
      effectiveDateTime: timestamp
    });
    otherEntries.push(obs);
    sections.push({
      title: 'General Assessment',
      entry: [{ reference: obs.fullUrl, type: 'Observation' }]
    });
  } else if (clinical.assessmentNotes) {
    const obs = buildObservationEntry({
      profile: FHIR_PROFILES.ObservationGeneralAssessment,
      code: '364662003',
      display: 'General well-being finding',
      system: 'http://snomed.info/sct',
      value: clinical.assessmentNotes,
      patientUrl: patientEntry.fullUrl,
      patientName: child.full_name,
      practitionerUrl: practitionerEntry.fullUrl,
      effectiveDateTime: timestamp
    });
    otherEntries.push(obs);
    sections.push({
      title: 'General Assessment',
      entry: [{ reference: obs.fullUrl, type: 'Observation' }]
    });
  }

  const compUrl = newUrn();
  const compId = compUrl.replace('urn:uuid:', '');
  const compositionEntry = {
    fullUrl: compUrl,
    resource: {
      resourceType: 'Composition',
      id: compId,
      meta: {
        versionId: '1',
        lastUpdated: timestamp,
        profile: [FHIR_PROFILES.WellnessRecord]
      },
      status: 'final',
      type: structuredClone(COMPOSITION_TYPES.WellnessRecord),
      subject: { reference: patientEntry.fullUrl, display: child.full_name },
      date: timestamp,
      author: [{ reference: practitionerEntry.fullUrl, display: practitionerEntry.resource.name[0].text }],
      title: record.title || 'Wellness Record',
      custodian: { reference: orgEntry.fullUrl, display: orgEntry.resource.name },
      section: sections
    }
  };

  return wrapDocumentBundle({ timestamp, compositionEntry, otherEntries });
}

export function buildOPConsultRecordBundle({ child, record, facility = {} }) {
  const timestamp = record.recordedAt || new Date().toISOString();
  const clinical = record.clinicalData || {};
  const patientEntry = buildPatientEntry({ child, facility });
  const practitionerEntry = buildPractitionerEntry({
    practitionerName: record.practitionerName,
    practitionerId: clinical.practitionerId
  });
  const orgEntry = buildOrganizationEntry({
    organizationName: record.organizationName,
    facility
  });

  const encounterUrl = newUrn();
  const encounterEntry = {
    fullUrl: encounterUrl,
    resource: {
      resourceType: 'Encounter',
      id: encounterUrl.replace('urn:uuid:', ''),
      meta: { profile: [FHIR_PROFILES.Encounter] },
      status: 'finished',
      class: {
        system: 'http://terminology.hl7.org/CodeSystem/v3-ActCode',
        code: 'AMB',
        display: 'ambulatory'
      },
      subject: { reference: patientEntry.fullUrl, display: child.full_name },
      period: { start: timestamp, end: timestamp }
    }
  };

  const otherEntries = [practitionerEntry, orgEntry, patientEntry, encounterEntry];
  const sections = [];

  const chiefComplaintText = clinical.chiefComplaint || 'Routine pediatric outpatient consultation';
  const ccUrl = newUrn();
  otherEntries.push({
    fullUrl: ccUrl,
    resource: {
      resourceType: 'Condition',
      id: ccUrl.replace('urn:uuid:', ''),
      meta: { profile: [FHIR_PROFILES.Condition] },
      clinicalStatus: {
        coding: [{ system: 'http://terminology.hl7.org/CodeSystem/condition-clinical', code: 'active' }]
      },
      code: {
        coding: [
          {
            system: 'http://snomed.info/sct',
            code: clinical.snomedCode || '404684003',
            display: chiefComplaintText
          }
        ],
        text: chiefComplaintText
      },
      subject: { reference: patientEntry.fullUrl, display: child.full_name },
      encounter: { reference: encounterUrl }
    }
  });
  sections.push({
    title: OP_CONSULT_SECTION_CODES.chiefComplaints.title,
    code: { coding: OP_CONSULT_SECTION_CODES.chiefComplaints.coding },
    entry: [{ reference: ccUrl, type: 'Condition' }]
  });

  if (Array.isArray(clinical.allergies) && clinical.allergies.length > 0) {
    const allergyRefs = [];
    for (const allergy of clinical.allergies) {
      const aUrl = newUrn();
      otherEntries.push({
        fullUrl: aUrl,
        resource: {
          resourceType: 'AllergyIntolerance',
          id: aUrl.replace('urn:uuid:', ''),
          meta: { profile: [FHIR_PROFILES.AllergyIntolerance] },
          clinicalStatus: {
            coding: [
              { system: 'http://terminology.hl7.org/CodeSystem/allergyintolerance-clinical', code: 'active' }
            ]
          },
          code: { text: String(allergy) },
          patient: { reference: patientEntry.fullUrl, display: child.full_name }
        }
      });
      allergyRefs.push({ reference: aUrl, type: 'AllergyIntolerance' });
    }
    sections.push({
      title: OP_CONSULT_SECTION_CODES.allergies.title,
      code: { coding: OP_CONSULT_SECTION_CODES.allergies.coding },
      entry: allergyRefs
    });
  }

  if (Array.isArray(clinical.medications) && clinical.medications.length > 0) {
    const medRefs = [];
    for (const med of clinical.medications) {
      const mUrl = newUrn();
      otherEntries.push({
        fullUrl: mUrl,
        resource: {
          resourceType: 'MedicationRequest',
          id: mUrl.replace('urn:uuid:', ''),
          meta: { profile: [FHIR_PROFILES.MedicationRequest] },
          status: 'active',
          intent: 'order',
          medicationCodeableConcept: { text: typeof med === 'string' ? med : med.name || 'Prescribed medication' },
          subject: { reference: patientEntry.fullUrl, display: child.full_name },
          authoredOn: timestamp,
          requester: { reference: practitionerEntry.fullUrl }
        }
      });
      medRefs.push({ reference: mUrl, type: 'MedicationRequest' });
    }
    sections.push({
      title: OP_CONSULT_SECTION_CODES.medications.title,
      code: { coding: OP_CONSULT_SECTION_CODES.medications.coding },
      entry: medRefs
    });
  }

  if (clinical.followUpDate) {
    const apptUrl = newUrn();
    otherEntries.push({
      fullUrl: apptUrl,
      resource: {
        resourceType: 'Appointment',
        id: apptUrl.replace('urn:uuid:', ''),
        meta: { profile: [FHIR_PROFILES.Appointment] },
        status: 'booked',
        start: new Date(clinical.followUpDate).toISOString(),
        end: new Date(new Date(clinical.followUpDate).getTime() + 30 * 60 * 1000).toISOString(),
        participant: [
          {
            actor: { reference: patientEntry.fullUrl, display: child.full_name },
            status: 'accepted'
          }
        ]
      }
    });
    sections.push({
      title: OP_CONSULT_SECTION_CODES.followUp.title,
      code: { coding: OP_CONSULT_SECTION_CODES.followUp.coding },
      entry: [{ reference: apptUrl, type: 'Appointment' }]
    });
  }

  const compUrl = newUrn();
  const compId = compUrl.replace('urn:uuid:', '');
  const compositionEntry = {
    fullUrl: compUrl,
    resource: {
      resourceType: 'Composition',
      id: compId,
      meta: {
        versionId: '1',
        lastUpdated: timestamp,
        profile: [FHIR_PROFILES.OPConsultRecord]
      },
      status: 'final',
      type: structuredClone(COMPOSITION_TYPES.OPConsultRecord),
      subject: { reference: patientEntry.fullUrl, display: child.full_name },
      encounter: { reference: encounterUrl },
      date: timestamp,
      author: [{ reference: practitionerEntry.fullUrl, display: practitionerEntry.resource.name[0].text }],
      title: record.title || 'OP Consultation Record',
      custodian: { reference: orgEntry.fullUrl, display: orgEntry.resource.name },
      section: sections
    }
  };

  return wrapDocumentBundle({ timestamp, compositionEntry, otherEntries });
}

function mapGuardianRoleCode(relationship) {
  const rel = String(relationship || '').trim().toLowerCase();
  if (rel === 'mother') return { code: 'MTH', display: 'mother' };
  if (rel === 'father') return { code: 'FTH', display: 'father' };
  if (rel === 'grandparent') return { code: 'GRPRN', display: 'grandparent' };
  return { code: 'GUARD', display: 'guardian' };
}

export function buildRelatedPersonEntry({ guardian, patientFullUrl, relationship = null }) {
  const fullUrl = newUrn();
  const id = fullUrl.replace('urn:uuid:', '');
  const role = mapGuardianRoleCode(relationship || guardian?.relationship);
  const nameText = guardian?.full_name || guardian?.fullName || guardian?.guardian_name || 'Parent / Guardian';

  return {
    fullUrl,
    resource: {
      resourceType: 'RelatedPerson',
      id,
      active: true,
      patient: {
        reference: patientFullUrl
      },
      relationship: [
        {
          coding: [
            {
              system: 'http://terminology.hl7.org/CodeSystem/v3-RoleCode',
              code: role.code,
              display: role.display
            }
          ]
        }
      ],
      name: [
        {
          text: nameText
        }
      ]
    }
  };
}

export function buildFhirDocumentBundle({ hiType, child, record, facility, guardian = null }) {
  if (!SUPPORTED_M2_HI_TYPES.includes(hiType)) {
    throw new Error(`Unsupported M2 HI type "${hiType}". Allowed: ${SUPPORTED_M2_HI_TYPES.join(', ')}`);
  }
  let bundle;
  if (hiType === 'ImmunizationRecord') {
    bundle = buildImmunizationRecordBundle({ child, record, facility });
  } else if (hiType === 'WellnessRecord') {
    bundle = buildWellnessRecordBundle({ child, record, facility });
  } else {
    bundle = buildOPConsultRecordBundle({ child, record, facility });
  }

  const effectiveGuardian =
    guardian ||
    (child?.guardian_name
      ? { full_name: child.guardian_name, relationship: child.relationship || 'parent_guardian' }
      : null);

  if (effectiveGuardian) {
    const patientEntry = bundle.entry?.find((e) => e?.resource?.resourceType === 'Patient');
    if (patientEntry?.fullUrl) {
      bundle.entry.push(
        buildRelatedPersonEntry({
          guardian: effectiveGuardian,
          patientFullUrl: patientEntry.fullUrl,
          relationship: effectiveGuardian.relationship || child?.relationship
        })
      );
    }
  }

  return bundle;
}
