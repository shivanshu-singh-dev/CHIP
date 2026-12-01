import express from 'express';
import { createCallbackAuthMiddleware, recordCallbackResult } from '../services/abdm/callbackAuth.js';

export function createM2CallbackRoutes({ config, hipRepository, hipService, fetchImpl = globalThis.fetch }) {
  const router = express.Router();

  const verifyCallback = createCallbackAuthMiddleware({
    config,
    hipRepository,
    facilityHeaderName: 'x-hip-id',
    facilityConfigured: Boolean(config.abdm.hipConfigured),
    expectedFacilityId: config.abdm.hipId,
    answerPathSuffixes: ['/on-generate-token', '/on_carecontext'],
    fetchImpl
  });

  router.use(['/v3/hip', '/v3/link', '/v3/consent/request/hip'], verifyCallback);

  async function finalizeCallback(req, res, result) {
    const outcome = await recordCallbackResult({ hipRepository, req, result });
    if (outcome.duplicate) {
      return res.status(200).json({ status: 'duplicate_ignored', requestId: req.abdmCallbackMeta.requestId });
    }
    if (outcome.ackFailed) {
      return res.status(502).json({
        ...result,
        callbackStatus: 'ack_failed',
        error: result.ackError || 'Mandatory outbound ABDM acknowledgement failed.'
      });
    }
    return res.status(202).json(result);
  }

  router.post('/v3/hip/token/on-generate-token', async (req, res, next) => {
    try {
      const result = await hipService.handleOnGenerateToken(req.body);
      return await finalizeCallback(req, res, result);
    } catch (err) {
      return next(err);
    }
  });

  router.post('/v3/link/on_carecontext', async (req, res, next) => {
    try {
      const result = await hipService.handleOnCareContext(req.body);
      return await finalizeCallback(req, res, result);
    } catch (err) {
      return next(err);
    }
  });

  router.post('/v3/hip/patient/care-context/discover', async (req, res, next) => {
    try {
      const result = await hipService.handleUserDiscover(
        req.body,
        req.abdmCallbackMeta.requestId,
        req.get('x-hiu-id') || null
      );
      return await finalizeCallback(req, res, result);
    } catch (err) {
      return next(err);
    }
  });

  router.post('/v3/hip/link/care-context/init', async (req, res, next) => {
    try {
      const result = await hipService.handleUserLinkInit(req.body, req.abdmCallbackMeta.requestId);
      return await finalizeCallback(req, res, result);
    } catch (err) {
      return next(err);
    }
  });

  router.post('/v3/hip/link/care-context/confirm', async (req, res, next) => {
    try {
      const result = await hipService.handleUserLinkConfirm(req.body, req.abdmCallbackMeta.requestId);
      return await finalizeCallback(req, res, result);
    } catch (err) {
      return next(err);
    }
  });

  router.post('/v3/consent/request/hip/notify', async (req, res, next) => {
    try {
      const result = await hipService.handleConsentNotify(req.body, req.abdmCallbackMeta.requestId);
      return await finalizeCallback(req, res, result);
    } catch (err) {
      return next(err);
    }
  });

  router.post('/v3/hip/health-information/request', async (req, res, next) => {
    try {
      const result = await hipService.handleHealthInfoRequest(req.body, req.abdmCallbackMeta.requestId);
      return await finalizeCallback(req, res, result);
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
