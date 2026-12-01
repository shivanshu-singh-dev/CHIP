import express from 'express';
import { isValidUuid, requireUuidParam } from '../utils/validation.js';

export function createM2Routes({ recordService, hipService }) {
  const router = express.Router();

  // Readiness & Dashboard State
  router.get('/readiness', (req, res) => {
    res.json(hipService.getReadiness());
  });

  router.get('/dashboard', async (req, res, next) => {
    try {
      const state = await hipService.getDashboardState();
      res.json(state);
    } catch (err) {
      next(err);
    }
  });

  // Children & Care Contexts & Health Records
  router.get('/children', async (req, res, next) => {
    try {
      const children = await recordService.listChildren(req.operatorSession || null);
      res.json({ children });
    } catch (err) {
      next(err);
    }
  });

  router.get('/care-contexts', async (req, res, next) => {
    try {
      if (req.query.childId && !isValidUuid(req.query.childId)) {
        return res.status(400).json({ error: 'Invalid childId query parameter: must be a valid UUID.' });
      }
      const careContexts = await recordService.listCareContexts(
        {
          childId: req.query.childId,
          linkStatus: req.query.linkStatus
        },
        req.operatorSession || null
      );
      res.json({ careContexts });
    } catch (err) {
      next(err);
    }
  });

  router.get('/records', async (req, res, next) => {
    try {
      if (req.query.childId && !isValidUuid(req.query.childId)) {
        return res.status(400).json({ error: 'Invalid childId query parameter: must be a valid UUID.' });
      }
      if (req.query.careContextId && !isValidUuid(req.query.careContextId)) {
        return res.status(400).json({ error: 'Invalid careContextId query parameter: must be a valid UUID.' });
      }
      const records = await recordService.listHealthRecords(
        {
          childId: req.query.childId,
          careContextId: req.query.careContextId
        },
        req.operatorSession || null
      );
      res.json({ records });
    } catch (err) {
      next(err);
    }
  });

  router.get('/records/:id', requireUuidParam('id'), async (req, res, next) => {
    try {
      if (req.query.childId && !isValidUuid(req.query.childId)) {
        return res.status(400).json({ error: 'Invalid childId query parameter: must be a valid UUID.' });
      }
      const record = await recordService.getHealthRecord(
        req.params.id,
        req.operatorSession || null,
        req.query.childId || null
      );
      res.json({ record });
    } catch (err) {
      next(err);
    }
  });

  router.post('/records', async (req, res, next) => {
    try {
      const created = await recordService.createHealthRecord(req.body || {}, req.operatorSession || null);
      res.status(201).json(created);
    } catch (err) {
      next(err);
    }
  });

  router.post('/fhir/validate', (req, res) => {
    const { bundle, hiType } = req.body || {};
    const result = recordService.validateBundle(bundle, hiType);
    res.status(result.valid ? 200 : 400).json(result);
  });

  // HIP Linking Operations
  router.post('/link-token/generate', async (req, res, next) => {
    try {
      const result = await hipService.generateLinkToken(req.body || {}, req.operatorSession || null);
      res.status(result.reused ? 200 : 202).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/link/carecontext', async (req, res, next) => {
    try {
      const result = await hipService.linkCareContexts(req.body || {}, req.operatorSession || null);
      res.status(202).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/notifications/:transactionId/retry', async (req, res, next) => {
    try {
      const result = await hipService.retryHealthInfoNotification(req.params.transactionId);
      res.status(202).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/link/context/notify', async (req, res, next) => {
    try {
      const result = await hipService.notifyContextChange(req.body || {});
      res.status(202).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/link/sms/notify', async (req, res, next) => {
    try {
      const result = await hipService.sendSmsNotification(req.body || {});
      res.status(202).json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
