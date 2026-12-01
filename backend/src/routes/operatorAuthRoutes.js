import express from 'express';

export function createOperatorAuthRoutes({ operatorAuthService, config }) {
  const router = express.Router();

  router.get('/me', async (req, res, next) => {
    try {
      const session = operatorAuthService.getSessionFromRequest(req);
      const operatorCount = config.databaseConfigured ? await operatorAuthService.countOperators() : 0;
      res.status(200).json({
        authEnabled: Boolean(config.operatorAuthEnabled),
        authenticated: Boolean(session),
        needsBootstrap: operatorCount === 0,
        operator: session
          ? { id: session.operatorId, username: session.username, role: session.role }
          : null
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/register', async (req, res, next) => {
    try {
      const count = await operatorAuthService.countOperators();
      if (count > 0) {
        const session = operatorAuthService.getSessionFromRequest(req);
        if (!session || session.role !== 'admin') {
          return res.status(403).json({
            error: 'Admin session required to register additional operators.',
            code: 'ADMIN_REQUIRED'
          });
        }
      }
      const requestedRole = count === 0 ? 'admin' : req.body?.role || 'operator';
      const created = await operatorAuthService.registerOperator({
        username: req.body?.username,
        password: req.body?.password,
        role: requestedRole
      });
      res.status(201).json({ operator: created });
    } catch (err) {
      next(err);
    }
  });

  router.post('/login', async (req, res, next) => {
    try {
      const result = await operatorAuthService.authenticateOperator({
        username: req.body?.username,
        password: req.body?.password
      });
      res.cookie(result.cookieName, result.cookieValue, {
        httpOnly: true,
        sameSite: 'lax',
        secure: config.nodeEnv === 'production',
        maxAge: 8 * 60 * 60 * 1000,
        path: '/'
      });
      res.status(200).json({
        authenticated: true,
        operator: result.operator,
        expiresAt: result.expiresAt
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/logout', (req, res) => {
    operatorAuthService.revokeSessionFromRequest(req);
    res.clearCookie(operatorAuthService.COOKIE_NAME, { path: '/' });
    res.status(200).json({ authenticated: false });
  });

  return router;
}
