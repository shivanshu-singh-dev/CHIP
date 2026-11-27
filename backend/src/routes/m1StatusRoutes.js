import { Router } from 'express';

export function createM1StatusRouter({ config }) {
  const router = Router();

  router.get('/m1/capabilities', (_req, res) => {
    const childAbhaAllowed =
      config.abdm.childAbhaEnabled &&
      config.abdm.integratorType === 'government' &&
      Boolean(config.abdm.benefitName);

    res.status(200).json({
      milestone: 'M1',
      prototypeMode: config.abdm.env,
      identityStrategy: 'guardian_fallback',
      integratorClassification: config.abdm.integratorType,
      consentWordingsFinalized: config.abdm.integratorType !== 'unconfirmed',
      childAbhaEnabled: childAbhaAllowed,
      sandboxCredentialsConfigured: config.abdm.credentialsConfigured,
      databaseConfigured: config.databaseConfigured,
      operations: {
        gatewaySession: 'not_implemented',
        aadhaarOtpEnrolment: 'not_implemented',
        aadhaarOtpLogin: 'not_implemented',
        mobileOtpLogin: 'not_implemented',
        profileRetrieval: 'not_implemented',
        guardianChildAssociation: 'schema_ready_pending_api',
        childAbhaCreation: childAbhaAllowed
          ? 'not_implemented'
          : 'disabled_pending_nha_approval'
      }
    });
  });

  return router;
}
