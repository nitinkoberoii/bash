import { DeepgramClient, type Deepgram } from '@deepgram/sdk';
import type { SpeakerRole, TranscriptDeltaPayload } from '@bash/shared';
import type { Logger } from '../config/logger.js';

export const DEEPGRAM_KEEPALIVE_INTERVAL_MS = 8_000;
export const DEEPGRAM_PREOPEN_BUFFER_LIMIT = 20; // Cap at ~2s of 100ms frames while connecting

export const DEEPGRAM_STREAM_CONFIG = {
  model: 'nova-2',
  encoding: 'linear16',
  sample_rate: 16000,
  channels: 2,
  multichannel: 'true',
  interim_results: 'true',
  punctuate: 'true',
  smart_format: 'true',
  endpointing: 300,
  utterance_end_ms: 1000,
} as const;

export type DeepgramListenMessage =
  | Deepgram.listen.ListenV1ConfigureSuccess
  | Deepgram.listen.ListenV1ConfigureFailure
  | Deepgram.listen.ListenV1Results
  | Deepgram.listen.ListenV1Metadata
  | Deepgram.listen.ListenV1UtteranceEnd
  | Deepgram.listen.ListenV1SpeechStarted
  | Deepgram.listen.ListenV1Error;

/**
 * Minimal socket interface compatible with @deepgram/sdk v5 Listen V1Socket
 * and mock test doubles.
 */
export interface DeepgramLiveSocket {
  readonly readyState: number;
  on(event: 'open', callback: () => void): void;
  on(event: 'message', callback: (message: DeepgramListenMessage) => void): void;
  on(event: 'close', callback: (event: { code?: number; reason?: string }) => void): void;
  on(event: 'error', callback: (error: Error) => void): void;
  connect(): unknown;
  close(): void;
  sendMedia(message: ArrayBuffer | ArrayBufferView): void;
  sendKeepAlive(message: { type: 'KeepAlive' }): void;
  sendCloseStream(message: { type: 'CloseStream' }): void;
}

export type DeepgramSocketFactory = (
  config: typeof DEEPGRAM_STREAM_CONFIG
) => Promise<DeepgramLiveSocket>;

export interface DeepgramTranscriptEvent extends TranscriptDeltaPayload {
  speechFinal: boolean;
}

export interface DeepgramUtteranceEndEvent {
  speaker: SpeakerRole;
  lastWordEnd: number;
}

export interface DeepgramBridgeCallbacks {
  onTranscript: (event: DeepgramTranscriptEvent) => void;
  onUtteranceEnd?: (event: DeepgramUtteranceEndEvent) => void;
  onError?: (error: Error) => void;
  onClose?: (code?: number, reason?: string) => void;
}

export interface DeepgramBridgeOptions {
  apiKey?: string;
  logger: Logger;
  callbacks: DeepgramBridgeCallbacks;
  socketFactory?: DeepgramSocketFactory;
  keepAliveIntervalMs?: number;
}

const SOCKET_OPEN = 1;

/**
 * Deterministically map Deepgram multichannel `channel_index` tuple to speaker role:
 * - Channel 0 (System Loopback) -> 'interviewer'
 * - Channel 1 (Microphone) -> 'candidate'
 */
export function mapChannelToSpeaker(channelIndex: number[] | undefined): SpeakerRole | null {
  if (!Array.isArray(channelIndex) || channelIndex.length === 0) {
    return null;
  }

  const channel = channelIndex[0];
  if (channel === 0) {
    return 'interviewer';
  }
  if (channel === 1) {
    return 'candidate';
  }
  return null;
}

/**
 * Extract normalized transcript payload from a Deepgram Results frame.
 * Returns null for empty transcripts or unrecognized channels.
 */
export function parseDeepgramResults(
  msg: Deepgram.listen.ListenV1Results,
  nowMs: number = Date.now()
): DeepgramTranscriptEvent | null {
  const speaker = mapChannelToSpeaker(msg.channel_index);
  if (!speaker) {
    return null;
  }

  const alternative = msg.channel?.alternatives?.[0];
  const transcript = alternative?.transcript?.trim() ?? '';
  if (transcript.length === 0) {
    return null;
  }

  const speechFinal = Boolean(msg.speech_final);
  const isFinal = Boolean(msg.is_final || speechFinal);

  return {
    speaker,
    text: transcript,
    isFinal,
    speechFinal,
    timestamp: nowMs,
  };
}

/**
 * Create the production Deepgram SDK v5 socket factory using server-side API credentials.
 */
export function createDeepgramSdkSocketFactory(apiKey: string): DeepgramSocketFactory {
  const client = new DeepgramClient({ apiKey });

  return async (config) => {
    const socket = await client.listen.v1.createConnection({
      model: config.model,
      encoding: config.encoding,
      sample_rate: config.sample_rate,
      channels: config.channels,
      multichannel: config.multichannel,
      interim_results: config.interim_results,
      punctuate: config.punctuate,
      smart_format: config.smart_format,
      endpointing: config.endpointing,
      utterance_end_ms: config.utterance_end_ms,
    });
    return socket as unknown as DeepgramLiveSocket;
  };
}

/**
 * Per-session bridge managing a full-duplex Deepgram multichannel STT WebSocket,
 * pre-open audio frame buffering, and 8s KeepAlive heartbeats during silence/pauses.
 */
export class DeepgramBridge {
  private readonly log: Logger;
  private readonly callbacks: DeepgramBridgeCallbacks;
  private readonly socketFactory: DeepgramSocketFactory;
  private readonly keepAliveIntervalMs: number;

  private socket: DeepgramLiveSocket | null = null;
  private isOpen = false;
  private closed = false;
  private pendingAudioQueue: Buffer[] = [];
  private keepAliveTimer: ReturnType<typeof setInterval> | null = null;
  private lastAudioSentAt = 0;

  constructor(options: DeepgramBridgeOptions) {
    this.log = options.logger.child({ component: 'deepgram-bridge' });
    this.callbacks = options.callbacks;
    this.keepAliveIntervalMs = options.keepAliveIntervalMs ?? DEEPGRAM_KEEPALIVE_INTERVAL_MS;

    if (options.socketFactory) {
      this.socketFactory = options.socketFactory;
    } else if (options.apiKey) {
      this.socketFactory = createDeepgramSdkSocketFactory(options.apiKey);
    } else {
      throw new Error('DeepgramBridge requires either apiKey or socketFactory');
    }
  }

  public async start(): Promise<void> {
    if (this.closed || this.socket) {
      return;
    }

    try {
      const socket = await this.socketFactory(DEEPGRAM_STREAM_CONFIG);
      if (this.closed) {
        socket.close();
        return;
      }

      this.socket = socket;
      this.attachHandlers(socket);
      socket.connect();
      this.startKeepAliveLoop();
    } catch (err) {
      const error = err instanceof Error ? err : new Error('Failed to initialize Deepgram stream');
      this.log.error({ err: error }, 'Deepgram connection setup failed');
      this.callbacks.onError?.(error);
    }
  }

  /**
   * Forward raw interleaved 16kHz Int16 stereo PCM audio to Deepgram.
   * Buffers briefly while the upstream socket completes its TLS/WS handshake.
   */
  public sendAudio(pcmChunk: Buffer): void {
    if (this.closed) {
      return;
    }

    if (!this.isOpen || !this.socket || this.socket.readyState !== SOCKET_OPEN) {
      if (this.pendingAudioQueue.length >= DEEPGRAM_PREOPEN_BUFFER_LIMIT) {
        this.pendingAudioQueue.shift();
      }
      this.pendingAudioQueue.push(Buffer.from(pcmChunk));
      return;
    }

    this.transmitMedia(this.socket, pcmChunk);
  }

  /**
   * Close the Deepgram stream gracefully and clear timers/buffers.
   */
  public close(): void {
    if (this.closed) {
      return;
    }

    this.closed = true;
    this.isOpen = false;
    this.pendingAudioQueue = [];
    this.stopKeepAliveLoop();

    const activeSocket = this.socket;
    this.socket = null;

    if (activeSocket) {
      if (activeSocket.readyState === SOCKET_OPEN) {
        try {
          activeSocket.sendCloseStream({ type: 'CloseStream' });
        } catch {
          // Ignore close-stream write errors during teardown
        }
      }
      try {
        activeSocket.close();
      } catch {
        // Ignore close errors
      }
    }
  }

  private attachHandlers(socket: DeepgramLiveSocket): void {
    socket.on('open', () => {
      if (this.closed || this.socket !== socket) {
        return;
      }

      this.isOpen = true;
      this.lastAudioSentAt = Date.now();
      this.log.info(
        {
          model: DEEPGRAM_STREAM_CONFIG.model,
          sampleRate: DEEPGRAM_STREAM_CONFIG.sample_rate,
          channels: DEEPGRAM_STREAM_CONFIG.channels,
          queuedFrames: this.pendingAudioQueue.length,
        },
        'Deepgram streaming STT connected'
      );

      while (this.pendingAudioQueue.length > 0 && !this.closed) {
        const queued = this.pendingAudioQueue.shift();
        if (queued) {
          this.transmitMedia(socket, queued);
        }
      }
    });

    socket.on('message', (message: DeepgramListenMessage) => {
      if (this.closed || this.socket !== socket) {
        return;
      }

      this.handleMessage(message);
    });

    socket.on('error', (error: Error) => {
      if (this.closed || this.socket !== socket) {
        return;
      }

      this.log.error({ err: error }, 'Deepgram socket error');
      this.callbacks.onError?.(error);
    });

    socket.on('close', (event) => {
      if (this.socket !== socket) {
        return;
      }

      this.isOpen = false;
      this.stopKeepAliveLoop();
      this.log.info({ code: event.code, reason: event.reason }, 'Deepgram streaming STT closed');
      this.callbacks.onClose?.(event.code, event.reason);
    });
  }

  private handleMessage(message: DeepgramListenMessage): void {
    switch (message.type) {
      case 'Results': {
        const parsed = parseDeepgramResults(message);
        if (parsed) {
          this.callbacks.onTranscript(parsed);
        }
        return;
      }

      case 'UtteranceEnd': {
        const speaker = mapChannelToSpeaker(message.channel);
        if (speaker) {
          this.callbacks.onUtteranceEnd?.({
            speaker,
            lastWordEnd: message.last_word_end,
          });
        }
        return;
      }

      case 'Error': {
        const errMsg = `${message.variant}: ${message.description}`;
        this.log.error({ deepgramError: message }, 'Deepgram protocol error frame');
        this.callbacks.onError?.(new Error(errMsg));
        return;
      }

      case 'Metadata':
      case 'SpeechStarted':
      case 'ConfigureSuccess':
      case 'ConfigureFailure':
        return;
    }
  }

  private transmitMedia(socket: DeepgramLiveSocket, chunk: Buffer): void {
    try {
      socket.sendMedia(chunk);
      this.lastAudioSentAt = Date.now();
    } catch (err) {
      this.log.warn({ err }, 'Failed to transmit PCM chunk to Deepgram');
    }
  }

  private startKeepAliveLoop(): void {
    this.stopKeepAliveLoop();

    // Poll at 1/4th of the keepalive threshold so paused sessions never overshoot Deepgram's ~10s timeout
    const checkIntervalMs = Math.max(15, Math.floor(this.keepAliveIntervalMs / 4));

    this.keepAliveTimer = setInterval(() => {
      if (this.closed || !this.isOpen || !this.socket || this.socket.readyState !== SOCKET_OPEN) {
        return;
      }

      const idleMs = Date.now() - this.lastAudioSentAt;
      if (idleMs >= this.keepAliveIntervalMs) {
        try {
          this.socket.sendKeepAlive({ type: 'KeepAlive' });
          this.lastAudioSentAt = Date.now();
          this.log.debug({ idleMs }, 'Sent Deepgram KeepAlive frame');
        } catch (err) {
          this.log.warn({ err }, 'Failed to send Deepgram KeepAlive frame');
        }
      }
    }, checkIntervalMs);

    this.keepAliveTimer.unref();
  }

  private stopKeepAliveLoop(): void {
    if (this.keepAliveTimer !== null) {
      clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
  }
}
