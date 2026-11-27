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
import { createAbdmFoundation } from './services/abdm/index.js';
import { createM1EnrolmentService } from './services/m1/enrolmentService.js';
import { createM1AuthService } from './services/m1/authService.js';
import { createM1ProfileService } from './services/m1/profileService.js';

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

  app.use(helmet());
  app.use(
    cors({
      origin: config.frontendOrigin,
      methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS']
    })
  );
  app.use(express.json({ limit: '1mb' }));

  app.get('/api-docs.json', (_req, res) => {
    res.status(200).json(openApiSpec);
  });
  app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(openApiSpec));

  app.use('/api', createHealthRouter({ config, dbPool }));
  app.use('/api', createM1StatusRouter({ config, abdmFoundation: foundation }));
  app.use('/api', createM1EnrolRouter({ enrolmentService: m1Enrol }));
  app.use('/api', createM1AuthRouter({ authService: m1Auth }));
  app.use('/api', createM1ProfileRouter({ profileService: m1Profile }));

  app.use((_req, res) => {
    res.status(404).json({ error: 'Not Found' });
  });

  app.use((err, _req, res, _next) => {
    logger.error('Unhandled Express error', { message: err?.message, code: err?.code });
    res.status(err?.statusCode || 500).json({
      error: 'Internal Server Error'
    });
  });

  return app;
}
