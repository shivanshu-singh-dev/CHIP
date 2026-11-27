import { Router } from 'express';
import { AbdmApiError } from '../services/abdm/errorNormalizer.js';

function handleRouteError(res, err, next) {
  if (err instanceof AbdmApiError) {
    return res.status(err.httpStatus || 500).json(err.toSafeJson());
  }
  return next(err);
}

/**
 * Express router exposing Phase 3 Parent/Guardian Aadhaar OTP ABHA enrolment endpoints.
 */
export function createM1EnrolRouter({ enrolmentService }) {
  const router = Router();

  router.get('/m1/enrol/consent', (_req, res) => {
    res.status(200).json(enrolmentService.getConsentConfig());
  });

  router.post('/m1/enrol/aadhaar/otp', async (req, res, next) => {
    try {
      const result = await enrolmentService.requestAadhaarOtp(req.body || {});
      return res.status(200).json(result);
    } catch (err) {
      return handleRouteError(res, err, next);
    }
  });

  router.post('/m1/enrol/aadhaar/resend-otp', async (req, res, next) => {
    try {
      const result = await enrolmentService.resendAadhaarOtp(req.body || {});
      return res.status(200).json(result);
    } catch (err) {
      return handleRouteError(res, err, next);
    }
  });

  router.post('/m1/enrol/aadhaar/verify', async (req, res, next) => {
    try {
      const result = await enrolmentService.verifyAadhaarOtpAndEnrol(req.body || {});
      return res.status(200).json(result);
    } catch (err) {
      return handleRouteError(res, err, next);
    }
  });

  router.post('/m1/enrol/mobile/request-otp', async (req, res, next) => {
    try {
      const result = await enrolmentService.requestCommunicationMobileOtp(req.body || {});
      return res.status(200).json(result);
    } catch (err) {
      return handleRouteError(res, err, next);
    }
  });

  router.post('/m1/enrol/mobile/verify', async (req, res, next) => {
    try {
      const result = await enrolmentService.verifyCommunicationMobileOtp(req.body || {});
      return res.status(200).json(result);
    } catch (err) {
      return handleRouteError(res, err, next);
    }
  });

  router.get('/m1/enrol/abha-address/suggestions', async (req, res, next) => {
    try {
      const result = await enrolmentService.getAbhaAddressSuggestions({
        enrolmentId: req.query.enrolmentId
      });
      return res.status(200).json(result);
    } catch (err) {
      return handleRouteError(res, err, next);
    }
  });

  router.post('/m1/enrol/abha-address', async (req, res, next) => {
    try {
      const result = await enrolmentService.assignPreferredAbhaAddress(req.body || {});
      return res.status(200).json(result);
    } catch (err) {
      return handleRouteError(res, err, next);
    }
  });

  router.post('/m1/enrol/child', (_req, res, next) => {
    try {
      enrolmentService.assertChildAbhaDisabled();
    } catch (err) {
      return handleRouteError(res, err, next);
    }
  });

  return router;
}
