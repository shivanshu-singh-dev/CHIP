import express from 'express';
import { isValidUuid, requireUuidParam } from '../utils/validation.js';

const passThrough = (_req, _res, next) => next();

export function createM3Routes({ hiuService, requireAdmin = passThrough }) {
  const router = express.Router();

  router.get('/readiness', (req, res) => {
    res.json(hiuService.getReadiness());
  });

  router.get('/dashboard', async (req, res, next) => {
    try {
      const state = await hiuService.getDashboardState(req.operatorSession || null);
      res.json(state);
    } catch (err) {
      next(err);
    }
  });

  router.post('/consent-requests', async (req, res, next) => {
    try {
      const result = await hiuService.initiateConsentRequest(req.body || {}, req.operatorSession || null);
      res.status(202).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/consent-artefacts/:artefactId/fetch', async (req, res, next) => {
    try {
      const artefactId = String(req.params.artefactId || '').trim();
      if (!artefactId || artefactId.length > 128) {
        return res.status(400).json({ error: 'Invalid artefactId parameter.' });
      }
      const result = await hiuService.fetchConsentArtefact({ artefactId });
      res.status(202).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/health-information/request', async (req, res, next) => {
    try {
      const result = await hiuService.initiateHealthInfoRequest(req.body || {});
      res.status(202).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/received-records', async (req, res, next) => {
    try {
      if (req.query.childId && !isValidUuid(req.query.childId)) {
        return res.status(400).json({ error: 'Invalid childId query parameter: must be a valid UUID.' });
      }
      const records = await hiuService.listReceivedRecords(
        {
          childId: req.query.childId,
          transactionId: req.query.transactionId
        },
        req.operatorSession || null
      );
      res.json({ records });
    } catch (err) {
      next(err);
    }
  });

  router.get('/received-records/:id', requireUuidParam('id'), async (req, res, next) => {
    try {
      if (req.query.childId && !isValidUuid(req.query.childId)) {
        return res.status(400).json({ error: 'Invalid childId query parameter: must be a valid UUID.' });
      }
      const record = await hiuService.getReceivedRecord(
        req.params.id,
        req.operatorSession || null,
        req.query.childId || null
      );
      res.json({ record });
    } catch (err) {
      next(err);
    }
  });

  // Separate HIU Data Push Receiver (distinct from ABDM Bridge /api/v3/* callbacks)
  router.post('/data-push', async (req, res, next) => {
    try {
      const result = await hiuService.handleDataPush(req.body || {});
      res.status(202).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/notifications/:transactionId/retry', async (req, res, next) => {
    try {
      const result = await hiuService.retryReceiptNotification(req.params.transactionId);
      res.status(202).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/retention/cleanup', requireAdmin, async (req, res, next) => {
    try {
      const result = await hiuService.cleanupExpiredHealthInformation();
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
