import express from 'express';
import { createCallbackAuthMiddleware, recordCallbackResult } from '../services/abdm/callbackAuth.js';

export function createM3CallbackRoutes({ config, hipRepository, hiuService, fetchImpl = globalThis.fetch }) {
  const router = express.Router();

  const verifyCallback = createCallbackAuthMiddleware({
    config,
    hipRepository,
    facilityHeaderName: 'x-hiu-id',
    facilityConfigured: Boolean(config.abdm.hiuConfigured),
    expectedFacilityId: config.abdm.hiuId,
    answerPathSuffixes: [
      '/consent/request/on-init',
      '/consent/on-fetch',
      '/consent/request/on-status',
      '/health-information/on-request'
    ],
    fetchImpl
  });

  router.use('/v3/hiu', verifyCallback);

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

  router.post('/v3/hiu/consent/request/on-init', async (req, res, next) => {
    try {
      const result = await hiuService.handleConsentOnInit(req.body);
      return await finalizeCallback(req, res, result);
    } catch (err) {
      return next(err);
    }
  });

  router.post('/v3/hiu/consent/request/notify', async (req, res, next) => {
    try {
      const result = await hiuService.handleConsentNotify(req.body, req.abdmCallbackMeta.requestId);
      return await finalizeCallback(req, res, result);
    } catch (err) {
      return next(err);
    }
  });

  router.post('/v3/hiu/consent/on-fetch', async (req, res, next) => {
    try {
      const result = await hiuService.handleConsentOnFetch(req.body);
      return await finalizeCallback(req, res, result);
    } catch (err) {
      return next(err);
    }
  });

  router.post('/v3/hiu/health-information/on-request', async (req, res, next) => {
    try {
      const result = await hiuService.handleHealthInfoOnRequest(req.body);
      return await finalizeCallback(req, res, result);
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
