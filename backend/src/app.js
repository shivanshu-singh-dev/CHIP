import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import { buildConfig } from './config/env.js';
import { createLogger } from './utils/logger.js';
import { buildOpenApiSpec } from './docs/openapi.js';
import { createHealthRouter } from './routes/healthRoutes.js';
import { createM1StatusRouter } from './routes/m1StatusRoutes.js';
import { createM1EnrolRouter } from './routes/m1EnrolRoutes.js';
import { createM1AuthRouter } from './routes/m1AuthRoutes.js';
import { createM1ProfileRouter } from './routes/m1ProfileRoutes.js';
import { createM1AccountRouter } from './routes/m1AccountRoutes.js';
import { createAbdmFoundation } from './services/abdm/index.js';
import { createM1EnrolmentService } from './services/m1/enrolmentService.js';
import { createM1AuthService } from './services/m1/authService.js';
import { createM1ProfileService } from './services/m1/profileService.js';
import { createParentAccountService } from './services/m1/parentAccountService.js';
import { createM2RecordRepository } from './services/m2/recordRepository.js';
import { createM2RecordService } from './services/m2/recordService.js';
import { createHipRepository } from './services/m2/hipRepository.js';
import { createHipService } from './services/m2/hipService.js';
import { createM2Routes } from './routes/m2Routes.js';
import { createM2CallbackRoutes } from './routes/m2CallbackRoutes.js';
import { createHiuRepository } from './services/m3/hiuRepository.js';
import { createHiuService } from './services/m3/hiuService.js';
import { createM3Routes } from './routes/m3Routes.js';
import { createM3CallbackRoutes } from './routes/m3CallbackRoutes.js';
import { createRegistryRepository } from './services/m4/registryRepository.js';
import { createHprService } from './services/m4/hprService.js';
import { createHfrService } from './services/m4/hfrService.js';
import { createM4Routes } from './routes/m4Routes.js';
import { createOperatorAuthService, createRateLimiter } from './services/auth/operatorAuth.js';
import { createOperatorAuthRoutes } from './routes/operatorAuthRoutes.js';

/**
 * Constructs the CHIP Express application with injectable config, DB pool, logger, and M1 services.
 */
export function createApp({
  config = buildConfig(),
  dbPool = null,
  logger = createLogger(),
  abdmFoundation = null,
  enrolmentService = null,
  authService = null,
  profileService = null,
  parentAccountService = null,
  m2RecordService = null,
  m2HipService = null,
  m3HiuService = null,
  m4HprService = null,
  m4HfrService = null,
  fetchImpl = globalThis.fetch
} = {}) {
  const app = express();
  const openApiSpec = buildOpenApiSpec();
  const foundation =
    abdmFoundation || createAbdmFoundation({ config, dbPool, logger, fetchImpl });
  const m1Enrol =
    enrolmentService ||
    createM1EnrolmentService({
      config,
      abdmFoundation: foundation,
      dbPool,
      logger
    });
  const m1Auth =
    authService ||
    createM1AuthService({
      config,
      abdmFoundation: foundation,
      dbPool,
      logger
    });
  const m1Profile =
    profileService ||
    createM1ProfileService({
      config,
      abdmFoundation: foundation,
      authService: m1Auth,
      enrolmentService: m1Enrol,
      dbPool,
      logger
    });
  const m1Account =
    parentAccountService ||
    createParentAccountService({
      dbPool,
      logger,
      profileService: m1Profile
    });
  const m2RecordRepo = createM2RecordRepository(dbPool);
  const m2HipRepo = createHipRepository(dbPool);
  const m2Records =
    m2RecordService ||
    createM2RecordService({
      recordRepository: m2RecordRepo,
      config
    });
  const m2Hip =
    m2HipService ||
    createHipService({
      config,
      abdmFoundation: foundation,
      hipRepository: m2HipRepo,
      recordRepository: m2RecordRepo,
      dbPool,
      fetchImpl
    });
  const m3HiuRepo = createHiuRepository(dbPool);
  const m3Hiu =
    m3HiuService ||
    createHiuService({
      config,
      abdmFoundation: foundation,
      hiuRepository: m3HiuRepo,
      recordRepository: m2RecordRepo,
      dbPool
    });
  const m4Repo = createRegistryRepository(dbPool);
  const m4Hpr =
    m4HprService ||
    createHprService({
      config,
      abdmFoundation: foundation,
      registryRepository: m4Repo
    });
  const m4Hfr =
    m4HfrService ||
    createHfrService({
      config,
      abdmFoundation: foundation,
      registryRepository: m4Repo
    });
  const operatorAuth = createOperatorAuthService({ config, dbPool });
  const requireOperator = operatorAuth.requireOperatorAuth(['admin', 'clinician', 'operator', 'staff']);
  const requireAdmin = operatorAuth.requireOperatorAuth(['admin']);
  const apiRateLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 300 });
  const authRateLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 30 });

  app.use(helmet());
  app.use(
    cors({
      origin: config.frontendOrigin,
      credentials: true,
      methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS']
    })
  );
  app.use(express.json({ limit: '1mb' }));

  app.get('/api-docs.json', (_req, res) => {
    res.status(200).json(openApiSpec);
  });
  app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(openApiSpec));

  app.use('/api', apiRateLimiter);
  app.use('/api/operator', authRateLimiter, createOperatorAuthRoutes({ operatorAuthService: operatorAuth, config }));
  app.use('/api', createHealthRouter({ config, dbPool }));
  app.use('/api', createM1StatusRouter({ config, abdmFoundation: foundation }));
  app.use(
    ['/api/m1/enrol', '/api/m1/auth', '/api/m1/profile', '/api/m1/guardians', '/api/m1/account', '/api/m1/children'],
    requireOperator
  );
  app.use('/api', createM1EnrolRouter({ enrolmentService: m1Enrol }));
  app.use('/api', createM1AuthRouter({ authService: m1Auth }));
  app.use('/api', createM1ProfileRouter({ profileService: m1Profile }));
  app.use('/api', createM1AccountRouter({ parentAccountService: m1Account }));
  app.use('/api/m2', requireOperator, createM2Routes({ recordService: m2Records, hipService: m2Hip }));
  app.use('/api', createM2CallbackRoutes({ config, hipRepository: m2HipRepo, hipService: m2Hip, fetchImpl }));
  // Separate M3 HIU Data Push Receiver (external HIPs push here without operator cookie)
  app.post('/api/m3/data-push', async (req, res, next) => {
    try {
      const result = await m3Hiu.handleDataPush(req.body || {});
      res.status(202).json(result);
    } catch (err) {
      next(err);
    }
  });
  app.use('/api/m3', requireOperator, createM3Routes({ hiuService: m3Hiu, requireAdmin }));
  app.use('/api', createM3CallbackRoutes({ config, hipRepository: m2HipRepo, hiuService: m3Hiu, fetchImpl }));
  app.use('/api/m4', requireOperator, createM4Routes({ hprService: m4Hpr, hfrService: m4Hfr, requireAdmin }));

  app.use((_req, res) => {
    res.status(404).json({ error: 'Not Found' });
  });

  app.use((err, _req, res, _next) => {
    const status = err?.statusCode || err?.status || err?.httpStatus || 500;
    logger.error('Unhandled Express error', { message: err?.message, code: err?.code, status });
    res.status(status).json({
      error: status >= 500 && status !== 503 ? 'Internal Server Error' : err?.message || 'Request failed',
      ...(err?.code ? { code: err.code } : {}),
      ...(err?.abdmCode ? { abdmCode: err.abdmCode } : {})
    });
  });

  return app;
}
