import http, { type Server as HttpServer } from 'node:http';
import cors from 'cors';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { APP_METADATA, PROJECT_NAME } from '@bash/shared';
import type { DeepgramSocketFactory } from './ai/deepgram.js';
import type { Logger } from './config/logger.js';
import { createWsGateway, type WsGateway } from './gateway/wsServer.js';

export interface BashServerOptions {
  logger: Logger;
  heartbeatIntervalMs?: number;
  deepgramApiKey?: string;
  deepgramSocketFactory?: DeepgramSocketFactory;
}

export interface BashServerInstance {
  app: Express;
  httpServer: HttpServer;
  gateway: WsGateway;
  listen: (port: number) => Promise<number>;
  close: () => Promise<void>;
}

/**
 * Assemble the Express HTTP application, Node HTTP server, and WebSocket gateway
 * without binding a TCP port until `listen()` is called.
 */
export function createBashServer(options: BashServerOptions): BashServerInstance {
  const { logger, heartbeatIntervalMs, deepgramApiKey, deepgramSocketFactory } = options;
  const app = express();

  app.disable('x-powered-by');
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));

  const httpServer = http.createServer(app);
  const gateway = createWsGateway({
    server: httpServer,
    logger,
    heartbeatIntervalMs,
    deepgramApiKey,
    deepgramSocketFactory,
  });

  app.get('/health', (_req: Request, res: Response) => {
    res.status(200).json({
      status: 'ok',
      service: PROJECT_NAME,
      version: APP_METADATA.version,
      activeSessions: gateway.getActiveSessionCount(),
      uptimeSec: Math.floor(process.uptime()),
    });
  });

  app.use((_req: Request, res: Response) => {
    res.status(404).json({
      error: 'NOT_FOUND',
      message: 'Requested endpoint does not exist',
    });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    logger.error({ err }, 'Unhandled Express error');
    if (res.headersSent) {
      return;
    }
    res.status(500).json({
      error: 'INTERNAL_ERROR',
      message: 'Unexpected server error',
    });
  });

  const listen = (port: number): Promise<number> =>
    new Promise((resolve, reject) => {
      const onError = (err: Error) => {
        httpServer.off('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        httpServer.off('error', onError);
        const addr = httpServer.address();
        if (addr && typeof addr === 'object') {
          resolve(addr.port);
          return;
        }
        resolve(port);
      };

      httpServer.once('error', onError);
      httpServer.once('listening', onListening);
      httpServer.listen(port);
    });

  const close = async (): Promise<void> => {
    await gateway.close();
    if (!httpServer.listening) {
      return;
    }
    await new Promise<void>((resolve, reject) => {
      httpServer.close((err) => {
        if (err) {
          reject(err);
          return;
        }
        resolve();
      });
    });
  };

  return {
    app,
    httpServer,
    gateway,
    listen,
    close,
  };
}
