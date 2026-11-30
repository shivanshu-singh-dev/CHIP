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

// Guard against slow-loris / hung keep-alive sockets
server.requestTimeout = 30_000;
server.headersTimeout = 15_000;
server.keepAliveTimeout = 5_000;

let isShuttingDown = false;
async function shutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  logger.info('Shutdown signal received', { signal });

  const forceTimer = setTimeout(() => {
    logger.warn('Forced shutdown after timeout');
    process.exit(1);
  }, 10_000);
  forceTimer.unref();

  server.close(async () => {
    clearTimeout(forceTimer);
    if (dbPool) {
      await dbPool.end().catch(() => null);
    }
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
