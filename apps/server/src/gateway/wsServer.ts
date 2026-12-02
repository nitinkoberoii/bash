import { randomUUID } from 'node:crypto';
import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import type { DeepgramSocketFactory } from '../ai/deepgram.js';
import type { Logger } from '../config/logger.js';
import { SessionController } from './sessionCtrl.js';

export const DEFAULT_WS_PATH = '/ws/session';
export const DEFAULT_HEARTBEAT_INTERVAL_MS = 30_000;
export const MAX_WS_PAYLOAD_BYTES = 1024 * 1024; // 1 MiB safety cap

export interface WsGatewayOptions {
  server: HttpServer;
  logger: Logger;
  path?: string;
  heartbeatIntervalMs?: number;
  deepgramApiKey?: string;
  deepgramSocketFactory?: DeepgramSocketFactory;
}

export interface WsGateway {
  wss: WebSocketServer;
  sessions: Map<string, SessionController>;
  getActiveSessionCount: () => number;
  close: () => Promise<void>;
}

/**
 * Normalize ws RawData union (Buffer | ArrayBuffer | Buffer[]) into a single Node Buffer.
 */
function rawDataToBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) {
    return data;
  }
  if (Array.isArray(data)) {
    return Buffer.concat(data);
  }
  return Buffer.from(data);
}

/**
 * Attach a full-duplex WebSocket gateway to an existing Node HTTP server.
 * Handles RFC 6455 upgrades, binary vs. JSON frame demultiplexing,
 * session tracking, and ping/pong heartbeat reaping.
 */
export function createWsGateway(options: WsGatewayOptions): WsGateway {
  const wsPath = options.path ?? DEFAULT_WS_PATH;
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;
  const log = options.logger.child({ component: 'ws-gateway' });

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_WS_PAYLOAD_BYTES,
  });

  const sessions = new Map<string, SessionController>();
  const aliveMap = new WeakMap<WebSocket, boolean>();

  wss.on('error', (err) => {
    log.error({ err }, 'WebSocketServer error');
  });

  wss.on('connection', (socket: WebSocket, req: IncomingMessage) => {
    const sessionId = `sess_${randomUUID()}`;
    const controller = new SessionController(sessionId, socket, log, {
      deepgramApiKey: options.deepgramApiKey,
      deepgramSocketFactory: options.deepgramSocketFactory,
    });

    sessions.set(sessionId, controller);
    aliveMap.set(socket, true);

    log.info(
      {
        sessionId,
        remoteAddress: req.socket.remoteAddress,
        activeSessions: sessions.size,
      },
      'WebSocket client connected'
    );

    socket.on('pong', () => {
      aliveMap.set(socket, true);
    });

    socket.on('message', (data: RawData, isBinary: boolean) => {
      const payloadBuffer = rawDataToBuffer(data);

      if (isBinary) {
        controller.handleBinaryAudio(payloadBuffer);
        return;
      }

      controller.handleTextMessage(payloadBuffer.toString('utf8'));
    });

    socket.on('error', (err) => {
      log.error({ err, sessionId }, 'WebSocket connection error');
    });

    socket.on('close', (code: number, reason: Buffer) => {
      controller.dispose();
      sessions.delete(sessionId);
      log.info(
        {
          sessionId,
          code,
          reason: reason.toString('utf8'),
          activeSessions: sessions.size,
        },
        'WebSocket client disconnected'
      );
    });
  });

  const heartbeatTimer = setInterval(() => {
    for (const client of wss.clients) {
      if (aliveMap.get(client) === false) {
        log.warn('Terminating unresponsive WebSocket connection (missed pong)');
        client.terminate();
        continue;
      }

      aliveMap.set(client, false);
      if (client.readyState === WebSocket.OPEN) {
        client.ping();
      }
    }
  }, heartbeatIntervalMs);

  // Do not prevent process exit solely due to the heartbeat timer
  heartbeatTimer.unref();

  const onUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer): void => {
    socket.on('error', (err) => {
      log.warn({ err }, 'Upgrade socket error');
    });

    let pathname: string;
    try {
      const parsedUrl = new URL(request.url ?? '/', 'http://localhost');
      pathname = parsedUrl.pathname;
    } catch {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    if (pathname !== wsPath) {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  };

  options.server.on('upgrade', onUpgrade);

  const close = async (): Promise<void> => {
    clearInterval(heartbeatTimer);
    options.server.off('upgrade', onUpgrade);

    for (const controller of sessions.values()) {
      controller.dispose();
    }
    sessions.clear();

    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN || client.readyState === WebSocket.CONNECTING) {
        client.close(1001, 'Server shutting down');
      }
    }

    await new Promise<void>((resolve, reject) => {
      wss.close((err) => {
        if (err) {
          reject(err);
          return;
        }
        resolve();
      });
    });
  };

  return {
    wss,
    sessions,
    getActiveSessionCount: () => sessions.size,
    close,
  };
}
