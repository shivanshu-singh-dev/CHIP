import { Router } from 'express';
import { AbdmApiError } from '../services/abdm/errorNormalizer.js';
import { requireUuidParam } from '../utils/validation.js';

function handleRouteError(res, err, next) {
  if (err instanceof AbdmApiError) {
    return res.status(err.httpStatus || 500).json(err.toSafeJson());
  }
  return next(err);
}

/**
 * Express router exposing Phase 5 ABHA profile sync and Guardian-Child association endpoints.
 */
export function createM1ProfileRouter({ profileService }) {
  const router = Router();

  router.get('/m1/profile/abha', async (req, res, next) => {
    try {
      const result = await profileService.fetchAndSyncAbhaProfile(
        {
          authSessionId: req.query.authSessionId || null,
          enrolmentId: req.query.enrolmentId || null,
          guardianId: req.query.guardianId || null
        },
        req.operatorSession || null
      );
      return res.status(200).json(result);
    } catch (err) {
      return handleRouteError(res, err, next);
    }
  });

  router.get('/m1/guardians', async (req, res, next) => {
    try {
      const result = await profileService.listGuardians(req.operatorSession || null);
      return res.status(200).json(result);
    } catch (err) {
      return handleRouteError(res, err, next);
    }
  });

  router.get('/m1/guardians/:guardianId', requireUuidParam('guardianId'), async (req, res, next) => {
    try {
      const result = await profileService.getGuardianSummary(
        { guardianId: req.params.guardianId },
        req.operatorSession || null
      );
      return res.status(200).json(result);
    } catch (err) {
      return handleRouteError(res, err, next);
    }
  });

  router.post('/m1/guardians/:guardianId/children', requireUuidParam('guardianId'), async (req, res, next) => {
    try {
      const result = await profileService.registerChildForGuardian(
        {
          guardianId: req.params.guardianId,
          ...(req.body || {})
        },
        req.operatorSession || null
      );
      return res.status(result.created ? 201 : 200).json(result);
    } catch (err) {
      return handleRouteError(res, err, next);
    }
  });

  router.post('/m1/children', async (req, res, next) => {
    try {
      const result = await profileService.registerChild(
        req.body || {},
        req.operatorSession || null
      );
      return res.status(201).json(result);
    } catch (err) {
      return handleRouteError(res, err, next);
    }
  });

  router.get('/m1/children/:childId', requireUuidParam('childId'), async (req, res, next) => {
    try {
      const result = await profileService.getChildProfile(
        { childId: req.params.childId },
        req.operatorSession || null
      );
      return res.status(200).json(result);
    } catch (err) {
      return handleRouteError(res, err, next);
    }
  });

  router.post('/m1/children/:childId/guardians', requireUuidParam('childId'), async (req, res, next) => {
    try {
      const result = await profileService.associateGuardianToChild(
        {
          childId: req.params.childId,
          ...(req.body || {})
        },
        req.operatorSession || null
      );
      return res.status(200).json(result);
    } catch (err) {
      return handleRouteError(res, err, next);
    }
  });

  router.post('/m1/children/:childId/abha/enrol', requireUuidParam('childId'), async (req, res, next) => {
    try {
      const result = await profileService.enrolChildAbha(
        {
          childId: req.params.childId,
          ...(req.body || {})
        },
        req.operatorSession || null
      );
      return res.status(201).json(result);
    } catch (err) {
      return handleRouteError(res, err, next);
    }
  });

  router.post('/m1/children/:childId/abha/link-verified', requireUuidParam('childId'), async (req, res, next) => {
    try {
      const result = await profileService.linkVerifiedChildAbha(
        {
          childId: req.params.childId,
          ...(req.body || {})
        },
        req.operatorSession || null
      );
      return res.status(200).json(result);
    } catch (err) {
      return handleRouteError(res, err, next);
    }
  });

  router.post('/m1/guardians/:guardianId/children/sync-abha', requireUuidParam('guardianId'), async (req, res, next) => {
    try {
      const result = await profileService.syncChildrenFromParentAbha(
        {
          guardianId: req.params.guardianId,
          ...(req.body || {})
        },
        req.operatorSession || null
      );
      return res.status(200).json(result);
    } catch (err) {
      return handleRouteError(res, err, next);
    }
  });

  return router;
}
