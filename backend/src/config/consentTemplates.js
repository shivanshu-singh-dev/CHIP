export const ABHA_ENROLMENT_CONSENT_CODE = 'abha-enrollment';
export const ABHA_ENROLMENT_CONSENT_VERSION = '1.4';

/**
 * Verbatim Terms and Conditions published in ABDM M1 documentation for `abha-enrollment` v1.4.
 */
export const ABHA_TERMS_AND_CONDITIONS_V1_4 =
  'I, hereby declare that I am voluntarily sharing my Aadhaar number and demographic information issued by UIDAI, with National Health Authority (NHA) for the sole purpose of creation of ABHA number. I understand that my ABHA number can be used and shared for purposes as may be notified by ABDM from time to time including provision of healthcare services. Further, I am aware that my personal identifiable information (Name, Address, Age, Date of Birth, Gender and Photograph) may be made available to the entities working in the National Digital Health Ecosystem (NDHE) which inter alia includes stakeholders and entities such as healthcare professionals (e.g. doctors), facilities (e.g. hospitals, laboratories) and data fiduciaries (e.g. health programmes), which are registered with or linked to the Ayushman Bharat Digital Mission (ABDM), and various processes there under. I authorize NHA to use my Aadhaar number for performing Aadhaar based authentication with UIDAI as per the provisions of the Aadhaar (Targeted Delivery of Financial and other Subsidies, Benefits and Services) Act, 2016 for the aforesaid purpose. I understand that UIDAI will share my e-KYC details, or response of “Yes” with NHA upon successful authentication. I have been duly informed about the option of using other IDs apart from Aadhaar; however, I consciously choose to use Aadhaar number for the purpose of availing benefits across the NDHE. I am aware that my personal identifiable information excluding Aadhaar number / VID number can be used and shared for purposes as mentioned above. I reserve the right to revoke the given consent at any point of time as per provisions of Aadhaar Act and Regulations.';

function buildFacilityDeclarations(isGovernment) {
  const recordAdjective = isGovernment ? 'government ' : '';
  return [
    {
      id: 'aadhaar_voluntary_share',
      required: true,
      defaultChecked: true,
      text:
        'I am voluntarily sharing my Aadhaar Number / Virtual ID issued by the Unique Identification Authority of India (“UIDAI”), and my demographic information for the purpose of creating an Ayushman Bharat Health Account number (“ABHA number”) and Ayushman Bharat Health Account address (“ABHA Address”). I authorize NHA to use my Aadhaar number / Virtual ID for performing Aadhaar based authentication with UIDAI as per the provisions of the Aadhaar (Targeted Delivery of Financial and other Subsidies, Benefits and Services) Act, 2016 for the aforesaid purpose. I understand that UIDAI will share my e-KYC details, or response of “Yes” with NHA upon successful authentication.'
    },
    {
      id: 'non_aadhaar_document_route',
      required: false,
      defaultChecked: false,
      text:
        'I intend to create Ayushman Bharat Health Account Number (“ABHA number”) and Ayushman Bharat Health Account address (“ABHA Address”) using document other than Aadhaar.'
    },
    {
      id: 'legacy_record_linking',
      required: true,
      defaultChecked: true,
      text: `I consent to usage of my ABHA address and ABHA number for linking of my legacy (past) ${recordAdjective}health records and those which will be generated during this encounter.`
    },
    {
      id: 'provider_sharing',
      required: true,
      defaultChecked: true,
      text:
        'I authorize the sharing of all my health records with healthcare provider(s) for the purpose of providing healthcare services to me during this encounter.'
    },
    {
      id: 'anonymized_public_health',
      required: true,
      defaultChecked: true,
      text: `I consent to the anonymization and subsequent use of my ${recordAdjective}health records for public health purposes.`
    }
  ];
}

/**
 * Builds the consent payload for M1 Aadhaar OTP enrolment.
 * Keeps classification-dependent facility wording explicitly unfinalised when integratorType === 'unconfirmed'.
 */
export function getEnrolmentConsentConfig(integratorType = 'unconfirmed') {
  const normalized = String(integratorType || 'unconfirmed').trim().toLowerCase();
  const classificationConfirmed = normalized === 'private' || normalized === 'government';

  return {
    consentCode: ABHA_ENROLMENT_CONSENT_CODE,
    consentVersion: ABHA_ENROLMENT_CONSENT_VERSION,
    integratorClassification: classificationConfirmed ? normalized : 'unconfirmed',
    facilityConsentFinalized: classificationConfirmed,
    pendingNotice: classificationConfirmed
      ? null
      : 'WombTo18 private vs. government integrator classification is unconfirmed. Facility declaration wording cannot be finalised until confirmed.',
    termsAndConditions: ABHA_TERMS_AND_CONDITIONS_V1_4,
    facilityDeclarations: classificationConfirmed
      ? buildFacilityDeclarations(normalized === 'government')
      : []
  };
}
