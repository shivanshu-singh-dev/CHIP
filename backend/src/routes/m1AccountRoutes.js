import { Router } from 'express';
import { AbdmApiError } from '../services/abdm/errorNormalizer.js';

function handleRouteError(res, err, next) {
  if (err instanceof AbdmApiError) {
    return res.status(err.httpStatus || 500).json(err.toSafeJson());
  }
  return next(err);
}

/**
 * Express router for Parent/Guardian CHIP Account registration (mobile + OTP),
 * mobile OTP login, account recovery, and linking the parent's own ABHA.
 */
export function createM1AccountRouter({ parentAccountService }) {
  const router = Router();

  router.post('/m1/account/register/request-otp', async (req, res, next) => {
    try {
      const result = await parentAccountService.requestRegistrationOtp(req.body || {});
      return res.status(200).json(result);
    } catch (err) {
      return handleRouteError(res, err, next);
    }
  });

  router.post('/m1/account/register/verify', async (req, res, next) => {
    try {
      const result = await parentAccountService.verifyRegistrationOtp(
        req.body || {},
        req.operatorSession || null
      );
      return res.status(201).json(result);
    } catch (err) {
      return handleRouteError(res, err, next);
    }
  });

  router.post('/m1/account/login/request-otp', async (req, res, next) => {
    try {
      const result = await parentAccountService.requestLoginOtp(req.body || {});
      return res.status(200).json(result);
    } catch (err) {
      return handleRouteError(res, err, next);
    }
  });

  router.post('/m1/account/login/verify', async (req, res, next) => {
    try {
      const result = await parentAccountService.verifyLoginOtp(req.body || {});
      return res.status(200).json(result);
    } catch (err) {
      return handleRouteError(res, err, next);
    }
  });

  router.post('/m1/account/recover/request-otp', async (req, res, next) => {
    try {
      const result = await parentAccountService.requestRecoveryOtp(req.body || {});
      return res.status(200).json(result);
    } catch (err) {
      return handleRouteError(res, err, next);
    }
  });

  router.post('/m1/account/recover/verify', async (req, res, next) => {
    try {
      const result = await parentAccountService.verifyRecoveryOtp(req.body || {});
      return res.status(200).json(result);
    } catch (err) {
      return handleRouteError(res, err, next);
    }
  });

  router.post('/m1/account/link-abha', async (req, res, next) => {
    try {
      const result = await parentAccountService.linkParentAbha(
        req.body || {},
        req.operatorSession || null
      );
      return res.status(200).json(result);
    } catch (err) {
      return handleRouteError(res, err, next);
    }
  });

  return router;
}
