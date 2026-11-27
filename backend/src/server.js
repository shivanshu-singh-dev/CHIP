import { buildConfig, loadRootEnv } from './config/env.js';
import { createDbPool } from './db/pool.js';
import { createLogger } from './utils/logger.js';
import { createApp } from './app.js';

loadRootEnv();
const config = buildConfig();
const logger = createLogger();
const dbPool = createDbPool(config);
const app = createApp({ config, dbPool, logger });

const server = app.listen(config.port, () => {
  logger.info('CHIP backend started', {
    port: config.port,
    nodeEnv: config.nodeEnv,
    databaseConfigured: config.databaseConfigured,
    abdmEnv: config.abdm.env
  });
});

async function shutdown(signal) {
  logger.info('Shutdown signal received', { signal });
  server.close(async () => {
    if (dbPool) {
      await dbPool.end();
    }
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
