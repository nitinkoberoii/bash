import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import net from 'node:net';
import { WebSocket } from 'ws';
import { isServerWSMessage, type ServerWSMessage } from '@bash/shared';
import type { DeepgramListenMessage, DeepgramLiveSocket } from '../src/ai/deepgram.js';
import { createBashServer } from '../src/app.js';
import { createLogger } from '../src/config/logger.js';

const silentLogger = createLogger({ level: 'silent', nodeEnv: 'test' });

function waitForOpen(ws: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', (err) => reject(err));
  });
}

function waitForJsonMessage(ws: WebSocket): Promise<ServerWSMessage> {
  return new Promise((resolve, reject) => {
    ws.once('message', (data, isBinary) => {
      assert.equal(isBinary, false, 'Expected text JSON message from server');
      const parsed: unknown = JSON.parse(data.toString('utf8'));
      assert.equal(isServerWSMessage(parsed), true, 'Expected valid ServerWSMessage');
      resolve(parsed as ServerWSMessage);
    });
    ws.once('error', (err) => reject(err));
  });
}

function waitForClose(ws: WebSocket): Promise<{ code: number; reason: string }> {
  return new Promise((resolve) => {
    ws.once('close', (code, reason) => {
      resolve({ code, reason: reason.toString('utf8') });
    });
  });
}

test('GET /health returns ok status and 404 fallback handles unknown routes', async () => {
  const server = createBashServer({ logger: silentLogger });
  const port = await server.listen(0);

  try {
    const healthRes = await fetch(`http://127.0.0.1:${port}/health`);
    assert.equal(healthRes.status, 200);
    const body = (await healthRes.json()) as {
      status: string;
      activeSessions: number;
    };
    assert.equal(body.status, 'ok');
    assert.equal(body.activeSessions, 0);

    const notFoundRes = await fetch(`http://127.0.0.1:${port}/unknown-route`);
    assert.equal(notFoundRes.status, 404);
  } finally {
    await server.close();
  }
});

test('WS gateway demultiplexes JSON control and binary PCM16 frames with PAUSE_AUDIO gating', async () => {
  const server = createBashServer({ logger: silentLogger });
  const port = await server.listen(0);

  try {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/session`);
    await waitForOpen(ws);

    assert.equal(server.gateway.getActiveSessionCount(), 1);

    const readyPromise = waitForJsonMessage(ws);
    ws.send(
      JSON.stringify({
        type: 'SESSION_START',
        payload: { profileId: 'prof_backend', autoTrigger: true },
      })
    );
    const readyMsg = await readyPromise;
    assert.equal(readyMsg.type, 'SESSION_READY');
    const sessionId = readyMsg.payload.sessionId;
    assert.ok(sessionId.startsWith('sess_'));

    const controller = server.gateway.sessions.get(sessionId);
    assert.ok(controller, 'SessionController must exist in registry');

    // Send 2 valid 100 ms stereo PCM16 frames (6400 bytes each)
    const pcmFrame = Buffer.alloc(6400, 1);
    ws.send(pcmFrame, { binary: true });
    ws.send(pcmFrame, { binary: true });

    // Pause audio and send a frame that should be dropped
    ws.send(JSON.stringify({ type: 'PAUSE_AUDIO', payload: { paused: true } }));
    ws.send(pcmFrame, { binary: true });

    // Resume audio and send 1 more frame
    ws.send(JSON.stringify({ type: 'PAUSE_AUDIO', payload: { paused: false } }));
    ws.send(pcmFrame, { binary: true });

    // Trigger invalid JSON error to ensure all prior frames finished processing in order
    const errPromise = waitForJsonMessage(ws);
    ws.send('{not-valid-json');
    const errMsg = await errPromise;
    assert.equal(errMsg.type, 'ERROR');
    assert.equal(errMsg.payload.code, 'INVALID_MESSAGE');

    const stats = controller.getStats();
    assert.equal(stats.started, true);
    assert.equal(stats.paused, false);
    assert.equal(stats.profileId, 'prof_backend');
    assert.equal(stats.audioFramesReceived, 3);
    assert.equal(stats.audioBytesReceived, 6400 * 3);

    // Schema-invalid control frame returns INVALID_MESSAGE error
    const schemaErrPromise = waitForJsonMessage(ws);
    ws.send(JSON.stringify({ type: 'SESSION_START', payload: { profileId: '' } }));
    const schemaErrMsg = await schemaErrPromise;
    assert.equal(schemaErrMsg.type, 'ERROR');
    assert.equal(schemaErrMsg.payload.code, 'INVALID_MESSAGE');

    // Clean disconnect removes session from registry
    const closedPromise = waitForClose(ws);
    ws.close(1000, 'Client done');
    await closedPromise;

    // Allow server close event microtask to complete
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(server.gateway.getActiveSessionCount(), 0);
  } finally {
    await server.close();
  }
});

test('WS gateway rejects upgrade requests on unknown paths', async () => {
  const server = createBashServer({ logger: silentLogger });
  const port = await server.listen(0);

  try {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/wrong-path`);
    await assert.rejects(waitForOpen(ws), (err: Error) =>
      /404|Unexpected server response/i.test(err.message)
    );
  } finally {
    await server.close();
  }
});

test('WS gateway terminates connections that fail ping/pong heartbeat', async () => {
  const server = createBashServer({
    logger: silentLogger,
    heartbeatIntervalMs: 35,
  });
  const port = await server.listen(0);

  // Connect via raw TCP socket and complete WS handshake without replying to Ping frames
  const socket = net.createConnection({ host: '127.0.0.1', port });
  try {
    const key = randomBytes(16).toString('base64');
    const expectedAccept = createHash('sha1')
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');

    await new Promise<void>((resolve, reject) => {
      const onError = (err: Error) => {
        socket.off('close', onPrematureClose);
        reject(err);
      };
      const onPrematureClose = () => {
        socket.off('error', onError);
        reject(new Error('Raw socket closed before WebSocket handshake completed'));
      };
      const onData = (chunk: Buffer) => {
        const text = chunk.toString('utf8');
        if (text.includes(expectedAccept)) {
          socket.off('data', onData);
          socket.off('error', onError);
          socket.off('close', onPrematureClose);
          resolve();
        }
      };

      socket.once('error', onError);
      socket.once('close', onPrematureClose);
      socket.on('data', onData);
      socket.once('connect', () => {
        socket.write(
          [
            'GET /ws/session HTTP/1.1',
            `Host: 127.0.0.1:${port}`,
            'Upgrade: websocket',
            'Connection: Upgrade',
            `Sec-WebSocket-Key: ${key}`,
            'Sec-WebSocket-Version: 13',
            '',
            '',
          ].join('\r\n')
        );
      });
    });

    // Ignore ECONNRESET emitted when server terminates the raw socket
    socket.on('error', () => {});

    assert.equal(server.gateway.getActiveSessionCount(), 1);

    // Wait for 2 heartbeat ticks (~70ms+) for server to detect missed pong and reap socket
    await new Promise<void>((resolve) => {
      if (socket.closed) {
        resolve();
        return;
      }
      socket.once('close', () => resolve());
    });

    await new Promise((r) => setTimeout(r, 20));
    assert.equal(server.gateway.getActiveSessionCount(), 0);
  } finally {
    socket.destroy();
    await server.close();
  }
});

test('WS gateway forwards binary PCM16 to DeepgramBridge and emits labeled TRANSCRIPT_DELTA', async () => {
  const mediaReceived: Array<ArrayBuffer | ArrayBufferView> = [];
  let onOpenHandler: (() => void) | undefined;
  let onMessageHandler: ((msg: DeepgramListenMessage) => void) | undefined;
  let closeStreamCount = 0;

  const fakeDeepgramSocket: DeepgramLiveSocket = {
    readyState: 1,
    on(event: string, cb: unknown) {
      if (event === 'open') onOpenHandler = cb as () => void;
      if (event === 'message') onMessageHandler = cb as (msg: DeepgramListenMessage) => void;
    },
    connect() {
      queueMicrotask(() => onOpenHandler?.());
      return this;
    },
    close() {},
    sendMedia(chunk) {
      mediaReceived.push(chunk);
    },
    sendKeepAlive() {},
    sendCloseStream() {
      closeStreamCount += 1;
    },
  };

  const server = createBashServer({
    logger: silentLogger,
    deepgramSocketFactory: async () => fakeDeepgramSocket,
  });
  const port = await server.listen(0);

  try {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/session`);
    await waitForOpen(ws);

    const readyPromise = waitForJsonMessage(ws);
    ws.send(
      JSON.stringify({
        type: 'SESSION_START',
        payload: { profileId: 'prof_stt', autoTrigger: true },
      })
    );
    const ready = await readyPromise;
    assert.equal(ready.type, 'SESSION_READY');

    // Allow microtask open() on fake Deepgram socket
    await new Promise((r) => setTimeout(r, 15));

    // Send 1 active PCM frame, then pause, then send another
    ws.send(Buffer.alloc(6400, 3), { binary: true });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(mediaReceived.length, 1);

    ws.send(JSON.stringify({ type: 'PAUSE_AUDIO', payload: { paused: true } }));
    ws.send(Buffer.alloc(6400, 4), { binary: true });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(mediaReceived.length, 1);

    // Emit interviewer + candidate transcripts from Deepgram
    const t1Promise = waitForJsonMessage(ws);
    onMessageHandler?.({
      type: 'Results',
      channel_index: [0, 2],
      duration: 0.5,
      start: 0,
      is_final: false,
      speech_final: false,
      channel: {
        alternatives: [{ transcript: 'Design a rate limiter', confidence: 0.98, words: [] }],
      },
      metadata: {
        request_id: 'r1',
        model_uuid: 'm1',
        model_info: { name: 'nova-2', version: '1', arch: 'base' },
      },
    });
    const t1 = await t1Promise;
    assert.equal(t1.type, 'TRANSCRIPT_DELTA');
    assert.equal(t1.payload.speaker, 'interviewer');
    assert.equal(t1.payload.text, 'Design a rate limiter');
    assert.equal(t1.payload.isFinal, false);

    const t2Promise = waitForJsonMessage(ws);
    onMessageHandler?.({
      type: 'Results',
      channel_index: [1, 2],
      duration: 0.5,
      start: 0.6,
      is_final: true,
      speech_final: true,
      channel: {
        alternatives: [{ transcript: 'I would use atomic CAS.', confidence: 0.99, words: [] }],
      },
      metadata: {
        request_id: 'r2',
        model_uuid: 'm1',
        model_info: { name: 'nova-2', version: '1', arch: 'base' },
      },
    });
    const t2 = await t2Promise;
    assert.equal(t2.type, 'TRANSCRIPT_DELTA');
    assert.equal(t2.payload.speaker, 'candidate');
    assert.equal(t2.payload.isFinal, true);

    ws.send(JSON.stringify({ type: 'SESSION_END', payload: {} }));
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(closeStreamCount, 1);

    const closed = waitForClose(ws);
    ws.close(1000, 'Done');
    await closed;
  } finally {
    await server.close();
  }
});
