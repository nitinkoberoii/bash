/**
 * @bash/server entry point
 */
import { APP_METADATA, PROJECT_NAME } from '@bash/shared';
import { createBashServer } from './app.js';
import { env } from './config/env.js';
import { createLogger } from './config/logger.js';

const logger = createLogger({ level: env.LOG_LEVEL, nodeEnv: env.NODE_ENV });

async function bootstrap(): Promise<void> {
  const server = createBashServer({
    logger,
    deepgramApiKey: env.DEEPGRAM_API_KEY,
  });
  const boundPort = await server.listen(env.PORT);

  logger.info(
    {
      project: PROJECT_NAME,
      version: APP_METADATA.version,
      port: boundPort,
      nodeEnv: env.NODE_ENV,
      wsPath: '/ws/session',
    },
    'Bash HTTP + WebSocket gateway listening'
  );

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Graceful shutdown initiated');

    try {
      await server.close();
      logger.info('Server closed cleanly');
      process.exit(0);
    } catch (err) {
      logger.error({ err }, 'Error during server shutdown');
      process.exit(1);
    }
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
}

void bootstrap().catch((err) => {
  logger.fatal({ err }, 'Failed to start Bash server');
  process.exit(1);
});
