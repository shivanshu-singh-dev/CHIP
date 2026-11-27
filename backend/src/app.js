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
import { createAbdmFoundation } from './services/abdm/index.js';
import { createM1EnrolmentService } from './services/m1/enrolmentService.js';

/**
 * Constructs the CHIP Express application with injectable config, DB pool, logger, and M1 services.
 */
export function createApp({
  config = buildConfig(),
  dbPool = null,
  logger = createLogger(),
  abdmFoundation = null,
  enrolmentService = null,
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
