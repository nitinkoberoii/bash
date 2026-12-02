import {
  ServerWSMessageSchema,
  type ClientWSMessage,
  type ErrorPayload,
  type ServerWSMessage,
} from '@bash/shared';

export const DEFAULT_WS_URL = 'ws://localhost:4000/ws/session';
export const BACKOFF_BASE_MS = 500;
export const BACKOFF_MAX_MS = 10_000;
export const MAX_WS_BUFFERED_BYTES = 64_000; // ~1s of 64 KB/s stereo PCM16

export type SessionWSStatus = 'disconnected' | 'connecting' | 'live' | 'paused' | 'reconnecting';

/**
 * Minimal browser-compatible WebSocket interface so both native Chromium WebSocket
 * and deterministic test doubles can drive SessionWSClient.
 */
export interface WebSocketLike {
  readonly readyState: number;
  readonly bufferedAmount: number;
  binaryType: BinaryType;
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: Event) => void) | null;
  onclose: ((event: CloseEvent) => void) | null;
  send(data: string | ArrayBuffer | ArrayBufferView): void;
  close(code?: number, reason?: string): void;
}

export type WebSocketFactory = (url: string) => WebSocketLike;

export interface SessionWSStateSnapshot {
  status: SessionWSStatus;
  sessionId: string | null;
  isPaused: boolean;
  reconnectAttempt: number;
  lastError: ErrorPayload | null;
  framesSent: number;
  framesDroppedBackpressure: number;
}

export interface SessionWSClientOptions {
  url?: string;
  profileId?: string;
  autoTrigger?: boolean;
  createWebSocket?: WebSocketFactory;
  onStateChange?: (snapshot: SessionWSStateSnapshot) => void;
  onServerMessage?: (message: ServerWSMessage) => void;
}

const WS_READY_STATE_OPEN = 1;
const WS_READY_STATE_CONNECTING = 0;

/**
 * Exponential backoff delay: 500ms, 1s, 2s, 4s, 8s, capped at 10s.
 */
export function calculateBackoffDelay(
  attempt: number,
  baseMs = BACKOFF_BASE_MS,
  maxMs = BACKOFF_MAX_MS
): number {
  const safeAttempt = Math.max(0, Math.floor(attempt));
  return Math.min(maxMs, baseMs * Math.pow(2, safeAttempt));
}

/**
 * Stateful WebSocket transport client for `/ws/session`.
 * Owns handshake (`SESSION_START` -> `SESSION_READY`), binary PCM16 transmission,
 * `PAUSE_AUDIO` gating, `bufferedAmount` backpressure shedding, and exponential backoff reconnect.
 */
export class SessionWSClient {
  private readonly url: string;
  private readonly profileId: string;
  private readonly autoTrigger: boolean;
  private readonly createWebSocket: WebSocketFactory;
  private readonly onStateChange?: (snapshot: SessionWSStateSnapshot) => void;
  private readonly onServerMessage?: (message: ServerWSMessage) => void;

  private socket: WebSocketLike | null = null;
  private status: SessionWSStatus = 'disconnected';
  private sessionId: string | null = null;
  private isPaused = false;
  private sessionReady = false;
  private reconnectAttempt = 0;
  private lastError: ErrorPayload | null = null;
  private framesSent = 0;
  private framesDroppedBackpressure = 0;

  private intentionalClose = false;
  private generation = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private lastBackpressureWarnAt = 0;

  constructor(options: SessionWSClientOptions = {}) {
    this.url = options.url ?? DEFAULT_WS_URL;
    this.profileId = options.profileId ?? 'prof_default';
    this.autoTrigger = options.autoTrigger ?? true;
    this.createWebSocket = options.createWebSocket ?? ((url) => new WebSocket(url));
    this.onStateChange = options.onStateChange;
    this.onServerMessage = options.onServerMessage;
  }

  public getSnapshot(): SessionWSStateSnapshot {
    return {
      status: this.status,
      sessionId: this.sessionId,
      isPaused: this.isPaused,
      reconnectAttempt: this.reconnectAttempt,
      lastError: this.lastError,
      framesSent: this.framesSent,
      framesDroppedBackpressure: this.framesDroppedBackpressure,
    };
  }

  public connect(): void {
    if (
      this.socket &&
      (this.socket.readyState === WS_READY_STATE_OPEN ||
        this.socket.readyState === WS_READY_STATE_CONNECTING)
    ) {
      return;
    }

    this.clearReconnectTimer();
    this.intentionalClose = false;
    this.lastError = null;
    this.status = this.reconnectAttempt > 0 ? 'reconnecting' : 'connecting';
    this.emitState();

    this.openSocket();
  }

  public disconnect(): void {
    this.intentionalClose = true;
    this.generation += 1;
    this.clearReconnectTimer();

    const activeSocket = this.socket;
    this.socket = null;

    if (activeSocket) {
      if (activeSocket.readyState === WS_READY_STATE_OPEN && this.sessionReady) {
        this.sendControlUnsafe(activeSocket, { type: 'SESSION_END', payload: {} });
      }
      this.detachSocketHandlers(activeSocket);
      try {
        activeSocket.close(1000, 'Client session ended');
      } catch {
        // Ignore close errors on already-closing sockets
      }
    }

    this.sessionReady = false;
    this.sessionId = null;
    this.isPaused = false;
    this.reconnectAttempt = 0;
    this.status = 'disconnected';
    this.emitState();
  }

  /**
   * Toggle or explicitly set audio streaming pause state and notify backend via PAUSE_AUDIO.
   */
  public setPaused(paused: boolean): void {
    if (this.isPaused === paused) {
      return;
    }

    this.isPaused = paused;
    if (this.socket && this.socket.readyState === WS_READY_STATE_OPEN && this.sessionReady) {
      this.sendControlUnsafe(this.socket, {
        type: 'PAUSE_AUDIO',
        payload: { paused },
      });
      this.status = paused ? 'paused' : 'live';
    }
    this.emitState();
  }

  public togglePause(): boolean {
    const nextPaused = !this.isPaused;
    this.setPaused(nextPaused);
    return nextPaused;
  }

  public triggerHint(customInstruction?: string): boolean {
    if (!this.socket || this.socket.readyState !== WS_READY_STATE_OPEN || !this.sessionReady) {
      return false;
    }
    this.sendControlUnsafe(this.socket, {
      type: 'TRIGGER_HINT',
      payload: customInstruction ? { customInstruction } : {},
    });
    return true;
  }

  public clearContext(): boolean {
    if (!this.socket || this.socket.readyState !== WS_READY_STATE_OPEN || !this.sessionReady) {
      return false;
    }
    this.sendControlUnsafe(this.socket, {
      type: 'CLEAR_CONTEXT',
      payload: {},
    });
    return true;
  }

  /**
   * Stream a 100ms interleaved stereo PCM16 frame as a raw WebSocket binary frame.
   * Drops frames cleanly when paused, disconnected, or exceeding bufferedAmount cap.
   */
  public sendAudioFrame(buffer: ArrayBuffer): boolean {
    if (
      this.isPaused ||
      !this.sessionReady ||
      !this.socket ||
      this.socket.readyState !== WS_READY_STATE_OPEN
    ) {
      return false;
    }

    if (this.socket.bufferedAmount > MAX_WS_BUFFERED_BYTES) {
      this.framesDroppedBackpressure += 1;
      const now = Date.now();
      if (now - this.lastBackpressureWarnAt >= 2000) {
        this.lastBackpressureWarnAt = now;
        console.warn(
          `[SessionWS] Dropped PCM frame due to backpressure (bufferedAmount=${this.socket.bufferedAmount}B)`
        );
      }
      this.emitState();
      return false;
    }

    this.socket.send(buffer);
    this.framesSent += 1;
    return true;
  }

  private openSocket(): void {
    const currentGen = ++this.generation;
    let socket: WebSocketLike;

    try {
      socket = this.createWebSocket(this.url);
    } catch (err) {
      this.lastError = {
        code: 'INTERNAL_ERROR',
        message: err instanceof Error ? err.message : 'Unable to construct WebSocket',
      };
      this.scheduleReconnect();
      return;
    }

    socket.binaryType = 'arraybuffer';
    this.socket = socket;

    socket.onopen = () => {
      if (currentGen !== this.generation || this.intentionalClose) {
        return;
      }

      this.sessionReady = false;
      this.sendControlUnsafe(socket, {
        type: 'SESSION_START',
        payload: {
          profileId: this.profileId,
          autoTrigger: this.autoTrigger,
        },
      });
    };

    socket.onmessage = (event: MessageEvent) => {
      if (currentGen !== this.generation || this.intentionalClose) {
        return;
      }
      if (typeof event.data !== 'string') {
        return;
      }

      let rawJson: unknown;
      try {
        rawJson = JSON.parse(event.data);
      } catch {
        return;
      }

      const parsed = ServerWSMessageSchema.safeParse(rawJson);
      if (!parsed.success) {
        return;
      }

      this.handleServerMessage(socket, parsed.data);
    };

    socket.onerror = () => {
      if (currentGen !== this.generation || this.intentionalClose) {
        return;
      }
      this.lastError = {
        code: 'INTERNAL_ERROR',
        message: 'WebSocket connection error',
      };
      this.emitState();
    };

    socket.onclose = () => {
      if (currentGen !== this.generation) {
        return;
      }
      this.detachSocketHandlers(socket);
      this.socket = null;
      this.sessionReady = false;

      if (this.intentionalClose) {
        this.status = 'disconnected';
        this.emitState();
        return;
      }

      this.scheduleReconnect();
    };
  }

  private handleServerMessage(socket: WebSocketLike, msg: ServerWSMessage): void {
    switch (msg.type) {
      case 'SESSION_READY': {
        this.sessionReady = true;
        this.sessionId = msg.payload.sessionId;
        this.reconnectAttempt = 0;
        this.lastError = null;

        if (this.isPaused) {
          this.sendControlUnsafe(socket, {
            type: 'PAUSE_AUDIO',
            payload: { paused: true },
          });
          this.status = 'paused';
        } else {
          this.status = 'live';
        }

        this.emitState();
        break;
      }

      case 'ERROR': {
        this.lastError = msg.payload;
        this.emitState();
        break;
      }

      case 'TRANSCRIPT_DELTA':
      case 'HINT_START':
      case 'HINT_TOKEN':
      case 'HINT_END':
        break;
    }

    this.onServerMessage?.(msg);
  }

  private scheduleReconnect(): void {
    this.clearReconnectTimer();
    const delayMs = calculateBackoffDelay(this.reconnectAttempt);
    this.reconnectAttempt += 1;
    this.status = 'reconnecting';
    this.emitState();

    const scheduledGen = this.generation;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (scheduledGen !== this.generation || this.intentionalClose) {
        return;
      }
      this.openSocket();
    }, delayMs);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private sendControlUnsafe(socket: WebSocketLike, message: ClientWSMessage): void {
    socket.send(JSON.stringify(message));
  }

  private detachSocketHandlers(socket: WebSocketLike): void {
    socket.onopen = null;
    socket.onmessage = null;
    socket.onerror = null;
    socket.onclose = null;
  }

  private emitState(): void {
    this.onStateChange?.(this.getSnapshot());
  }
}
