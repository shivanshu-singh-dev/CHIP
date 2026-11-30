export const NRCES_BASE_URL = 'https://nrces.in/ndhm/fhir/r4/StructureDefinition';

export const FHIR_PROFILES = {
  DocumentBundle: `${NRCES_BASE_URL}/DocumentBundle`,
  ImmunizationRecord: `${NRCES_BASE_URL}/ImmunizationRecord`,
  WellnessRecord: `${NRCES_BASE_URL}/WellnessRecord`,
  OPConsultRecord: `${NRCES_BASE_URL}/OPConsultRecord`,
  Patient: `${NRCES_BASE_URL}/Patient`,
  Practitioner: `${NRCES_BASE_URL}/Practitioner`,
  Organization: `${NRCES_BASE_URL}/Organization`,
  Encounter: `${NRCES_BASE_URL}/Encounter`,
  Immunization: `${NRCES_BASE_URL}/Immunization`,
  ImmunizationRecommendation: `${NRCES_BASE_URL}/ImmunizationRecommendation`,
  Observation: `${NRCES_BASE_URL}/Observation`,
  ObservationVitalSigns: `${NRCES_BASE_URL}/ObservationVitalSigns`,
  ObservationBodyMeasurement: `${NRCES_BASE_URL}/ObservationBodyMeasurement`,
  ObservationGeneralAssessment: `${NRCES_BASE_URL}/ObservationGeneralAssessment`,
  ObservationLifestyle: `${NRCES_BASE_URL}/ObservationLifestyle`,
  ObservationPhysicalActivity: `${NRCES_BASE_URL}/ObservationPhysicalActivity`,
  Condition: `${NRCES_BASE_URL}/Condition`,
  AllergyIntolerance: `${NRCES_BASE_URL}/AllergyIntolerance`,
  MedicationRequest: `${NRCES_BASE_URL}/MedicationRequest`,
  Appointment: `${NRCES_BASE_URL}/Appointment`,
  DocumentReference: `${NRCES_BASE_URL}/DocumentReference`
};

export const SUPPORTED_M2_HI_TYPES = [
  'ImmunizationRecord',
  'WellnessRecord',
  'OPConsultRecord'
];

export const COMPOSITION_TYPES = {
  ImmunizationRecord: {
    coding: [
      {
        system: 'http://snomed.info/sct',
        code: '41000179103',
        display: 'Immunization record'
      }
    ],
    text: 'Immunization record'
  },
  OPConsultRecord: {
    coding: [
      {
        system: 'http://snomed.info/sct',
        code: '371530004',
        display: 'Clinical consultation report'
      }
    ],
    text: 'Clinical Consultation report'
  },
  WellnessRecord: {
    text: 'Wellness Record'
  }
};

export const OP_CONSULT_SECTION_CODES = {
  chiefComplaints: {
    title: 'Chief complaints',
    coding: [{ system: 'http://snomed.info/sct', code: '422843007', display: 'Chief complaint section' }]
  },
  allergies: {
    title: 'Allergies',
    coding: [{ system: 'http://snomed.info/sct', code: '722446000', display: 'Allergy record' }]
  },
  medicalHistory: {
    title: 'Medical History',
    coding: [{ system: 'http://snomed.info/sct', code: '371529009', display: 'History and physical report' }]
  },
  medications: {
    title: 'Medications',
    coding: [{ system: 'http://snomed.info/sct', code: '721912009', display: 'Medication summary document' }]
  },
  followUp: {
    title: 'Follow Up',
    coding: [{ system: 'http://snomed.info/sct', code: '736271009', display: 'Outpatient care plan' }]
  }
};
