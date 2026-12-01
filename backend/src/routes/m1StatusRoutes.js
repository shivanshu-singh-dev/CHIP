import { Router } from 'express';

export function createM1StatusRouter({ config, abdmFoundation }) {
  const router = Router();

  router.get('/m1/capabilities', (_req, res) => {
    const childAbhaAllowed =
      config.abdm.childAbhaEnabled &&
      config.abdm.integratorType === 'government' &&
      Boolean(config.abdm.benefitName);

    res.status(200).json({
      milestone: 'M1',
      prototypeMode: config.abdm.env,
      identityStrategy: 'parent_managed_child_primary',
      integratorClassification: config.abdm.integratorType,
      consentWordingsFinalized: config.abdm.integratorType !== 'unconfirmed',
      childAbhaEnabled: childAbhaAllowed,
      sandboxCredentialsConfigured: config.abdm.credentialsConfigured,
      databaseConfigured: config.databaseConfigured,
      operations: {
        gatewaySession: 'implemented_pending_sandbox_test',
        publicCertificateAndEncryption: 'implemented_pending_sandbox_test',
        parentChipAccount: 'implemented_requires_sms_provider',
        aadhaarOtpEnrolment: 'implemented_pending_sandbox_test',
        aadhaarOtpLogin: 'implemented_pending_sandbox_test',
        mobileOtpLogin: 'implemented_pending_sandbox_test',
        profileRetrieval: 'implemented_pending_sandbox_test',
        guardianChildAssociation: 'implemented',
        childAbhaCreation: childAbhaAllowed
          ? 'implemented_pending_sandbox_test'
          : 'disabled_pending_nha_approval'
      }
    });
  });

  router.get('/abdm/foundation/status', (_req, res) => {
    res.status(200).json(abdmFoundation.getFoundationStatus());
  });

  return router;
}
