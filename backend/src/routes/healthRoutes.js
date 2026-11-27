import { Router } from 'express';
import { checkDatabaseHealth } from '../db/pool.js';

export function createHealthRouter({ config, dbPool }) {
  const router = Router();

  router.get('/health', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      service: 'chip-backend',
      environment: config.nodeEnv,
      timestamp: new Date().toISOString()
    });
  });

  router.get('/health/db', async (_req, res) => {
    const dbStatus = await checkDatabaseHealth(dbPool);
    if (!dbStatus.connected) {
      return res.status(503).json({
        status: 'unavailable',
        configured: dbStatus.configured,
        reason: dbStatus.reason
      });
    }

    return res.status(200).json({
      status: 'connected',
      configured: true,
      database: dbStatus.database,
      user: dbStatus.user
    });
  });

  return router;
}
