import express from 'express';

export function createM3Routes({ hiuService }) {
  const router = express.Router();

  router.get('/readiness', (req, res) => {
    res.json(hiuService.getReadiness());
  });

  router.get('/dashboard', async (req, res, next) => {
    try {
      const state = await hiuService.getDashboardState();
      res.json(state);
    } catch (err) {
      next(err);
    }
  });

  router.post('/consent-requests', async (req, res, next) => {
    try {
      const result = await hiuService.initiateConsentRequest(req.body || {});
      res.status(202).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/consent-artefacts/:artefactId/fetch', async (req, res, next) => {
    try {
      const result = await hiuService.fetchConsentArtefact({ artefactId: req.params.artefactId });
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
      const records = await hiuService.listReceivedRecords({
        childId: req.query.childId,
        transactionId: req.query.transactionId
      });
      res.json({ records });
    } catch (err) {
      next(err);
    }
  });

  router.get('/received-records/:id', async (req, res, next) => {
    try {
      const record = await hiuService.getReceivedRecord(req.params.id);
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

  return router;
}
