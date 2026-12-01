import express from 'express';

const passThrough = (_req, _res, next) => next();

export function createM4Routes({ hprService, hfrService, requireAdmin = passThrough }) {
  const router = express.Router();

  router.get('/readiness', (req, res) => {
    res.json(hfrService.getReadiness());
  });

  router.get('/dashboard', async (req, res, next) => {
    try {
      const state = await hfrService.getDashboardState();
      res.json(state);
    } catch (err) {
      next(err);
    }
  });

  // --- HPR Auth & HP-ID ---
  router.post('/hpr/aadhaar/link', async (req, res, next) => {
    try {
      const result = await hprService.generateAadhaarLink();
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/hpr/aadhaar/status', async (req, res, next) => {
    try {
      const result = await hprService.pollAadhaarAuth(req.body || {});
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/hpr/aadhaar/verify', async (req, res, next) => {
    try {
      const result = await hprService.verifyAadhaarAndCheckAccount(req.body || {});
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/hpr/hpid/create', async (req, res, next) => {
    try {
      const result = await hprService.createHpid(req.body || {});
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/hpr/auth/password', async (req, res, next) => {
    try {
      const result = await hprService.loginWithPassword(req.body || {});
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  // --- HPR Registration & Lookup ---
  router.post('/hpr/professionals', async (req, res, next) => {
    try {
      const result = await hprService.registerProfessional(req.body || {});
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/hpr/lookup', async (req, res, next) => {
    try {
      const result = await hprService.lookupProfessional({
        hprId: req.query.hprId,
        mobile: req.query.mobile
      });
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/hpr/masters/:type', async (req, res, next) => {
    try {
      const data = await hprService.fetchMasterData(req.params.type);
      res.status(200).json({ type: req.params.type, data });
    } catch (err) {
      next(err);
    }
  });

  // --- HFR Search, Onboarding & Bridge Linkage ---
  router.post('/hfr/search', async (req, res, next) => {
    try {
      const result = await hfrService.searchFacilities(req.body || {});
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/hfr/deduplicate', async (req, res, next) => {
    try {
      const result = await hfrService.deduplicateFacility(req.body || {});
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/hfr/facilities/basic', async (req, res, next) => {
    try {
      const result = await hfrService.onboardFacilityBasic(req.body || {});
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/hfr/facilities/additional', async (req, res, next) => {
    try {
      const result = await hfrService.updateFacilityAdditional(req.body || {});
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/hfr/facilities/detailed', async (req, res, next) => {
    try {
      const result = await hfrService.updateFacilityDetailed(req.body || {});
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/hfr/facilities/submit', async (req, res, next) => {
    try {
      const result = await hfrService.submitFacility(req.body || {});
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/hfr/professional-links', async (req, res, next) => {
    try {
      const result = await hfrService.linkProfessionalToFacility(req.body || {});
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/hfr/bridge-links', requireAdmin, async (req, res, next) => {
    try {
      const result = await hfrService.linkFacilityToBridges(req.body || {});
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
