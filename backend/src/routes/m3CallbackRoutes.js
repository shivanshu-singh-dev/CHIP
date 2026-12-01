import express from 'express';

function summarizeHeaders(headers) {
  const summary = {};
  for (const [key, val] of Object.entries(headers || {})) {
    summary[key.toLowerCase()] = typeof val === 'string' ? val.length : Array.isArray(val) ? val.join(',').length : 0;
  }
  return summary;
}

export function createM3CallbackRoutes({ config, hipRepository, hiuService }) {
  const router = express.Router();

  async function verifyAndCheckIdempotency(req, res, next) {
    const path = req.originalUrl || req.path;
    const authHeader = req.get('authorization') || '';
    const hasBearer = authHeader.toLowerCase().startsWith('bearer ') && authHeader.length > 7;
    const hiuIdHeader = req.get('x-hiu-id') || '';
    const requestId = req.body?.response?.requestId || req.get('request-id') || null;
    const headerSummary = summarizeHeaders(req.headers);

    if (!hasBearer) {
      await hipRepository.recordCallbackDelivery({
        path,
        requestId,
        hipId: hiuIdHeader || null,
        authPresent: false,
        headerSummary,
        processedStatus: 'rejected',
        rejectionReason: 'Missing Bearer Authorization header'
      });
      return res.status(401).json({ error: 'Unauthorized: Bearer token required.' });
    }

    if (config.abdm.hiuConfigured && hiuIdHeader !== config.abdm.hiuId) {
      await hipRepository.recordCallbackDelivery({
        path,
        requestId,
        hipId: hiuIdHeader || null,
        authPresent: true,
        headerSummary,
        processedStatus: 'rejected',
        rejectionReason: 'X-HIU-ID does not match configured HIU'
      });
      return res.status(403).json({ error: 'Forbidden: X-HIU-ID does not match configured HIU.' });
    }

    if (requestId && (await hipRepository.hasProcessedCallback({ path, requestId }))) {
      await hipRepository.recordCallbackDelivery({
        path,
        requestId,
        hipId: hiuIdHeader || null,
        authPresent: true,
        headerSummary,
        processedStatus: 'duplicate',
        rejectionReason: 'Duplicate requestId callback delivery'
      });
      return res.status(200).json({ status: 'duplicate_ignored', requestId });
    }

    const isAnswerCallback =
      path.endsWith('/consent/request/on-init') ||
      path.endsWith('/consent/on-fetch') ||
      path.endsWith('/health-information/on-request');
    if (isAnswerCallback) {
      const corrId = req.body?.response?.requestId;
      const known = corrId && hipRepository.hasKnownOutboundRequestId
        ? await hipRepository.hasKnownOutboundRequestId(corrId)
        : false;
      if (!corrId || !known) {
        await hipRepository.recordCallbackDelivery({
          path,
          requestId: corrId || requestId,
          hipId: hiuIdHeader || null,
          authPresent: true,
          headerSummary,
          processedStatus: 'rejected',
          rejectionReason: 'Unknown response.requestId: callback does not match an outbound request'
        });
        return res.status(403).json({ error: 'Forbidden: response.requestId does not match an outbound request.' });
      }
    }

    req.abdmCallbackMeta = { path, requestId, hiuIdHeader, headerSummary };
    return next();
  }

  router.use('/v3/hiu', verifyAndCheckIdempotency);

  async function recordProcessed(req) {
    await hipRepository.recordCallbackDelivery({
      path: req.abdmCallbackMeta.path,
      requestId: req.abdmCallbackMeta.requestId,
      hipId: req.abdmCallbackMeta.hiuIdHeader || null,
      authPresent: true,
      headerSummary: req.abdmCallbackMeta.headerSummary,
      processedStatus: 'processed'
    });
  }

  router.post('/v3/hiu/consent/request/on-init', async (req, res, next) => {
    try {
      const result = await hiuService.handleConsentOnInit(req.body);
      await recordProcessed(req);
      res.status(202).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/v3/hiu/consent/request/notify', async (req, res, next) => {
    try {
      const result = await hiuService.handleConsentNotify(req.body, req.abdmCallbackMeta.requestId);
      await recordProcessed(req);
      res.status(202).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/v3/hiu/consent/on-fetch', async (req, res, next) => {
    try {
      const result = await hiuService.handleConsentOnFetch(req.body);
      await recordProcessed(req);
      res.status(202).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/v3/hiu/health-information/on-request', async (req, res, next) => {
    try {
      const result = await hiuService.handleHealthInfoOnRequest(req.body);
      await recordProcessed(req);
      res.status(202).json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
