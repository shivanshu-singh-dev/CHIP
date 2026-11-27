import { Router } from 'express';
import { AbdmApiError } from '../services/abdm/errorNormalizer.js';

function handleRouteError(res, err, next) {
  if (err instanceof AbdmApiError) {
    return res.status(err.httpStatus || 500).json(err.toSafeJson());
  }
  return next(err);
}

/**
 * Express router exposing Phase 4 M1 Aadhaar OTP and Mobile OTP authentication endpoints.
 */
export function createM1AuthRouter({ authService }) {
  const router = Router();

  router.post('/m1/auth/aadhaar/otp', async (req, res, next) => {
    try {
      const result = await authService.requestAadhaarLoginOtp(req.body || {});
      return res.status(200).json(result);
    } catch (err) {
      return handleRouteError(res, err, next);
    }
  });

  router.post('/m1/auth/aadhaar/verify', async (req, res, next) => {
    try {
      const result = await authService.verifyAadhaarLoginOtp(req.body || {});
      return res.status(200).json(result);
    } catch (err) {
      return handleRouteError(res, err, next);
    }
  });

  router.post('/m1/auth/mobile/otp', async (req, res, next) => {
    try {
      const result = await authService.requestMobileLoginOtp(req.body || {});
      return res.status(200).json(result);
    } catch (err) {
      return handleRouteError(res, err, next);
    }
  });

  router.post('/m1/auth/mobile/verify', async (req, res, next) => {
    try {
      const result = await authService.verifyMobileLoginOtp(req.body || {});
      return res.status(200).json(result);
    } catch (err) {
      return handleRouteError(res, err, next);
    }
  });

  router.post('/m1/auth/mobile/select-user', async (req, res, next) => {
    try {
      const result = await authService.selectMobileLoginUser(req.body || {});
      return res.status(200).json(result);
    } catch (err) {
      return handleRouteError(res, err, next);
    }
  });

  router.post('/m1/auth/resend-otp', async (req, res, next) => {
    try {
      const result = await authService.resendLoginOtp(req.body || {});
      return res.status(200).json(result);
    } catch (err) {
      return handleRouteError(res, err, next);
    }
  });

  router.post('/m1/auth/refresh', async (req, res, next) => {
    try {
      const result = await authService.refreshUserToken(req.body || {});
      return res.status(200).json(result);
    } catch (err) {
      return handleRouteError(res, err, next);
    }
  });

  return router;
}
