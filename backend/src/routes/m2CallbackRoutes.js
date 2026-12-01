import express from 'express';

function summarizeHeaders(headers) {
  const summary = {};
  for (const [key, val] of Object.entries(headers || {})) {
    // Record header names and lengths only, never header values (credential safety)
    summary[key.toLowerCase()] = typeof val === 'string' ? val.length : Array.isArray(val) ? val.join(',').length : 0;
  }
  return summary;
}

export function createM2CallbackRoutes({ config, hipRepository, hipService }) {
  const router = express.Router();

  async function verifyAndCheckIdempotency(req, res, next) {
    const path = req.originalUrl || req.path;
    const authHeader = req.get('authorization') || '';
    const hasBearer = authHeader.toLowerCase().startsWith('bearer ') && authHeader.length > 7;
    const hipIdHeader = req.get('x-hip-id') || '';
    const headerSummary = summarizeHeaders(req.headers);
    const bodyReqId = req.body?.response?.requestId;
    const headerReqId = req.get('request-id');
    const rawRequestId = bodyReqId !== undefined ? bodyReqId : headerReqId !== undefined ? headerReqId : null;
    if (
      rawRequestId !== null &&
      (typeof rawRequestId !== 'string' || rawRequestId.trim().length === 0 || rawRequestId.length > 128)
    ) {
      await hipRepository.recordCallbackDelivery({
        path,
        requestId: null,
        hipId: hipIdHeader || null,
        authPresent: hasBearer,
        headerSummary,
        processedStatus: 'rejected',
        rejectionReason: 'Malformed requestId identifier'
      });
      return res.status(400).json({ error: 'Invalid requestId identifier.' });
    }
    const requestId = rawRequestId ? rawRequestId.trim() : null;

    if (!hasBearer) {
      await hipRepository.recordCallbackDelivery({
        path,
        requestId,
        hipId: hipIdHeader || null,
        authPresent: false,
        headerSummary,
        processedStatus: 'rejected',
        rejectionReason: 'Missing Bearer Authorization header'
      });
      return res.status(401).json({ error: 'Unauthorized: Bearer token required.' });
    }

    if (config.abdm.hipConfigured && hipIdHeader !== config.abdm.hipId) {
      await hipRepository.recordCallbackDelivery({
        path,
        requestId,
        hipId: hipIdHeader || null,
        authPresent: true,
        headerSummary,
        processedStatus: 'rejected',
        rejectionReason: `X-HIP-ID mismatch (expected configured facility)`
      });
      return res.status(403).json({ error: 'Forbidden: X-HIP-ID does not match configured facility.' });
    }

    if (requestId && (await hipRepository.hasProcessedCallback({ path, requestId }))) {
      await hipRepository.recordCallbackDelivery({
        path,
        requestId,
        hipId: hipIdHeader || null,
        authPresent: true,
        headerSummary,
        processedStatus: 'duplicate',
        rejectionReason: 'Duplicate requestId callback delivery'
      });
      return res.status(200).json({ status: 'duplicate_ignored', requestId });
    }

    // Answer callbacks must correlate response.requestId to an outbound request CHIP actually sent
    const isAnswerCallback = path.endsWith('/on-generate-token') || path.endsWith('/on_carecontext');
    if (isAnswerCallback) {
      const corrId = req.body?.response?.requestId;
      const known = corrId && hipRepository.hasKnownOutboundRequestId
        ? await hipRepository.hasKnownOutboundRequestId(corrId)
        : false;
      if (!corrId || !known) {
        await hipRepository.recordCallbackDelivery({
          path,
          requestId: corrId || requestId,
          hipId: hipIdHeader || null,
          authPresent: true,
          headerSummary,
          processedStatus: 'rejected',
          rejectionReason: 'Unknown response.requestId: callback does not match an outbound request'
        });
        return res.status(403).json({ error: 'Forbidden: response.requestId does not match an outbound request.' });
      }
    }

    req.abdmCallbackMeta = { path, requestId, hipIdHeader, headerSummary };
    return next();
  }

  router.use('/v3', verifyAndCheckIdempotency);

  async function recordProcessed(req) {
    await hipRepository.recordCallbackDelivery({
      path: req.abdmCallbackMeta.path,
      requestId: req.abdmCallbackMeta.requestId,
      hipId: req.abdmCallbackMeta.hipIdHeader || null,
      authPresent: true,
      headerSummary: req.abdmCallbackMeta.headerSummary,
      processedStatus: 'processed'
    });
  }

  router.post('/v3/hip/token/on-generate-token', async (req, res, next) => {
    try {
      const result = await hipService.handleOnGenerateToken(req.body);
      await recordProcessed(req);
      res.status(202).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/v3/link/on_carecontext', async (req, res, next) => {
    try {
      const result = await hipService.handleOnCareContext(req.body);
      await recordProcessed(req);
      res.status(202).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/v3/hip/patient/care-context/discover', async (req, res, next) => {
    try {
      const result = await hipService.handleUserDiscover(
        req.body,
        req.abdmCallbackMeta.requestId,
        req.get('x-hiu-id') || null
      );
      await recordProcessed(req);
      res.status(202).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/v3/hip/link/care-context/init', async (req, res, next) => {
    try {
      const result = await hipService.handleUserLinkInit(req.body, req.abdmCallbackMeta.requestId);
      await recordProcessed(req);
      res.status(202).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/v3/hip/link/care-context/confirm', async (req, res, next) => {
    try {
      const result = await hipService.handleUserLinkConfirm(req.body, req.abdmCallbackMeta.requestId);
      await recordProcessed(req);
      res.status(202).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/v3/consent/request/hip/notify', async (req, res, next) => {
    try {
      const result = await hipService.handleConsentNotify(req.body, req.abdmCallbackMeta.requestId);
      await recordProcessed(req);
      res.status(202).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/v3/hip/health-information/request', async (req, res, next) => {
    try {
      const result = await hipService.handleHealthInfoRequest(req.body, req.abdmCallbackMeta.requestId);
      await recordProcessed(req);
      res.status(202).json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
