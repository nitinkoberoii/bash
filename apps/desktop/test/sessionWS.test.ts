import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKOFF_BASE_MS,
  BACKOFF_MAX_MS,
  MAX_WS_BUFFERED_BYTES,
  SessionWSClient,
  calculateBackoffDelay,
  type WebSocketLike,
} from '../src/ws/sessionClient';

class MockWebSocket implements WebSocketLike {
  readyState = 0; // CONNECTING
  bufferedAmount = 0;
  binaryType: BinaryType = 'blob';
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;

  public sentText: string[] = [];
  public sentBinary: ArrayBuffer[] = [];
  public closeCalls: Array<{ code?: number; reason?: string }> = [];

  send(data: string | ArrayBuffer | ArrayBufferView): void {
    if (typeof data === 'string') {
      this.sentText.push(data);
    } else if (data instanceof ArrayBuffer) {
      this.sentBinary.push(data);
    } else {
      this.sentBinary.push(
        data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer
      );
    }
  }

  close(code?: number, reason?: string): void {
    this.closeCalls.push({ code, reason });
    this.readyState = 3; // CLOSED
  }

  simulateOpen(): void {
    this.readyState = 1; // OPEN
    this.onopen?.(new Event('open'));
  }

  simulateServerMessage(payload: unknown): void {
    this.onmessage?.({ data: JSON.stringify(payload) } as MessageEvent);
  }

  simulateUnexpectedClose(): void {
    this.readyState = 3;
    this.onclose?.({ code: 1006, reason: 'Abnormal closure' } as CloseEvent);
  }
}

test('calculateBackoffDelay doubles from 500ms and caps at 10s', () => {
  assert.equal(BACKOFF_BASE_MS, 500);
  assert.equal(BACKOFF_MAX_MS, 10_000);
  assert.equal(calculateBackoffDelay(0), 500);
  assert.equal(calculateBackoffDelay(1), 1000);
  assert.equal(calculateBackoffDelay(2), 2000);
  assert.equal(calculateBackoffDelay(3), 4000);
  assert.equal(calculateBackoffDelay(4), 8000);
  assert.equal(calculateBackoffDelay(5), 10_000);
  assert.equal(calculateBackoffDelay(8), 10_000);
});

test('SessionWSClient sends SESSION_START, gates audio until SESSION_READY, and streams binary PCM16', () => {
  const sockets: MockWebSocket[] = [];
  const client = new SessionWSClient({
    url: 'ws://localhost:4000/ws/session',
    profileId: 'prof_123',
    autoTrigger: true,
    createWebSocket: () => {
      const ws = new MockWebSocket();
      sockets.push(ws);
      return ws;
    },
  });

  client.connect();
  assert.equal(client.getSnapshot().status, 'connecting');
  assert.equal(sockets.length, 1);

  const ws = sockets[0];
  ws.simulateOpen();
  assert.equal(ws.binaryType, 'arraybuffer');
  assert.equal(ws.sentText.length, 1);
  assert.deepEqual(JSON.parse(ws.sentText[0]), {
    type: 'SESSION_START',
    payload: { profileId: 'prof_123', autoTrigger: true },
  });

  // Binary frames must not be sent before SESSION_READY
  const pcmFrame = new ArrayBuffer(6400);
  assert.equal(client.sendAudioFrame(pcmFrame), false);

  ws.simulateServerMessage({
    type: 'SESSION_READY',
    payload: { sessionId: 'sess_abc' },
  });
  assert.equal(client.getSnapshot().status, 'live');
  assert.equal(client.getSnapshot().sessionId, 'sess_abc');

  assert.equal(client.sendAudioFrame(pcmFrame), true);
  assert.equal(ws.sentBinary.length, 1);
  assert.equal(ws.sentBinary[0].byteLength, 6400);

  client.disconnect();
  assert.equal(client.getSnapshot().status, 'disconnected');
  assert.deepEqual(JSON.parse(ws.sentText[1]), {
    type: 'SESSION_END',
    payload: {},
  });
  assert.equal(ws.closeCalls.length, 1);
});

test('SessionWSClient PAUSE_AUDIO stops binary transmission and resumes on unpause', () => {
  const sockets: MockWebSocket[] = [];
  const client = new SessionWSClient({
    createWebSocket: () => {
      const ws = new MockWebSocket();
      sockets.push(ws);
      return ws;
    },
  });

  client.connect();
  const ws = sockets[0];
  ws.simulateOpen();
  ws.simulateServerMessage({ type: 'SESSION_READY', payload: { sessionId: 'sess_1' } });

  const frame = new ArrayBuffer(6400);
  assert.equal(client.sendAudioFrame(frame), true);

  // Pause
  assert.equal(client.togglePause(), true);
  assert.equal(client.getSnapshot().status, 'paused');
  assert.equal(client.getSnapshot().isPaused, true);
  assert.equal(client.sendAudioFrame(frame), false);
  assert.equal(ws.sentBinary.length, 1);
  assert.deepEqual(JSON.parse(ws.sentText[1]), {
    type: 'PAUSE_AUDIO',
    payload: { paused: true },
  });

  // Unpause
  assert.equal(client.togglePause(), false);
  assert.equal(client.getSnapshot().status, 'live');
  assert.equal(client.sendAudioFrame(frame), true);
  assert.equal(ws.sentBinary.length, 2);
  assert.deepEqual(JSON.parse(ws.sentText[2]), {
    type: 'PAUSE_AUDIO',
    payload: { paused: false },
  });

  client.disconnect();
});

test('SessionWSClient drops frames under bufferedAmount backpressure and forwards control/errors', () => {
  const sockets: MockWebSocket[] = [];
  const client = new SessionWSClient({
    createWebSocket: () => {
      const ws = new MockWebSocket();
      sockets.push(ws);
      return ws;
    },
  });

  client.connect();
  const ws = sockets[0];
  ws.simulateOpen();
  ws.simulateServerMessage({ type: 'SESSION_READY', payload: { sessionId: 'sess_bp' } });

  ws.bufferedAmount = MAX_WS_BUFFERED_BYTES + 1;
  assert.equal(client.sendAudioFrame(new ArrayBuffer(6400)), false);
  assert.equal(client.getSnapshot().framesDroppedBackpressure, 1);
  assert.equal(ws.sentBinary.length, 0);

  assert.equal(client.triggerHint('Focus on locking'), true);
  assert.equal(client.clearContext(), true);
  assert.deepEqual(JSON.parse(ws.sentText[1]), {
    type: 'TRIGGER_HINT',
    payload: { customInstruction: 'Focus on locking' },
  });
  assert.deepEqual(JSON.parse(ws.sentText[2]), {
    type: 'CLEAR_CONTEXT',
    payload: {},
  });

  ws.simulateServerMessage({
    type: 'ERROR',
    payload: { code: 'RATE_LIMITED', message: 'Slow down', retryAfterMs: 5000 },
  });
  assert.equal(client.getSnapshot().lastError?.code, 'RATE_LIMITED');

  client.disconnect();
});

test('SessionWSClient schedules exponential backoff reconnect on drop and cancels on disconnect', async () => {
  const sockets: MockWebSocket[] = [];
  const client = new SessionWSClient({
    createWebSocket: () => {
      const ws = new MockWebSocket();
      sockets.push(ws);
      return ws;
    },
  });

  client.connect();
  const ws1 = sockets[0];
  ws1.simulateOpen();
  ws1.simulateServerMessage({ type: 'SESSION_READY', payload: { sessionId: 'sess_drop' } });

  // Drop connection unexpectedly -> schedules 500ms reconnect
  ws1.simulateUnexpectedClose();
  assert.equal(client.getSnapshot().status, 'reconnecting');
  assert.equal(client.getSnapshot().reconnectAttempt, 1);

  // Wait ~560ms for reconnect socket to be created
  await new Promise((r) => setTimeout(r, 560));
  assert.equal(sockets.length, 2);

  const ws2 = sockets[1];
  ws2.simulateOpen();
  ws2.simulateServerMessage({ type: 'SESSION_READY', payload: { sessionId: 'sess_resumed' } });
  assert.equal(client.getSnapshot().status, 'live');
  assert.equal(client.getSnapshot().reconnectAttempt, 0);

  // Drop again then immediately call disconnect() -> cancels pending reconnect timer
  ws2.simulateUnexpectedClose();
  assert.equal(client.getSnapshot().status, 'reconnecting');
  client.disconnect();
  assert.equal(client.getSnapshot().status, 'disconnected');

  await new Promise((r) => setTimeout(r, 560));
  assert.equal(sockets.length, 2);
});
