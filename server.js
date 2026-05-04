'use strict';

const app    = require('./src/app');
const config = require('./src/config/env');
const logger = require('./src/utils/logger');
const { MetricsService } = require('./src/services/cloudwatch.service');

async function start() {
  logger.info('Starting server…', { env: config.app.env, region: config.aws.region });

  // In production, optionally bootstrap secrets before starting
  if (config.app.isProd) {
    try {
      const SecretsService = require('./src/services/secrets.service');
      await SecretsService.loadIntoEnv(config.secrets.jwt);
      logger.info('Secrets loaded from Secrets Manager');
    } catch (err) {
      logger.warn('Could not load secrets from Secrets Manager — using env vars', { error: err.message });
    }
  }

  const server = app.listen(config.app.port, () =>
    logger.info('🚀  Server ready', { port: config.app.port, api: `/api/${config.app.version}` }),
  );

  const shutdown = async (signal) => {
    logger.info(`${signal} — shutting down`);
    await MetricsService.flush(); // flush any buffered CloudWatch metrics
    server.close(() => { logger.info('Server closed.'); process.exit(0); });
    setTimeout(() => process.exit(1), 9_000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT',  () => shutdown('SIGINT'));
  process.on('unhandledRejection', (r) => logger.error('UnhandledRejection', { reason: String(r) }));
  process.on('uncaughtException',  (e) => { logger.error('UncaughtException', { message: e.message }); shutdown('uncaughtException'); });

  return server;
}

start().catch((err) => { logger.error('Startup error', { message: err.message }); process.exit(1); });
