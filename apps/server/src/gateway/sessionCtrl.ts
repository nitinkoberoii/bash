import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import {
  ClientWSMessageSchema,
  type ClientWSMessage,
  type ErrorCode,
  type ServerWSMessage,
} from '@bash/shared';
import { DeepgramBridge, type DeepgramSocketFactory } from '../ai/deepgram.js';
import type { Logger } from '../config/logger.js';

export interface SessionStats {
  sessionId: string;
  started: boolean;
  paused: boolean;
  autoTrigger: boolean;
  profileId: string | null;
  audioFramesReceived: number;
  audioBytesReceived: number;
}

export interface SessionControllerOptions {
  deepgramApiKey?: string;
  deepgramSocketFactory?: DeepgramSocketFactory;
}

/**
 * Owns the per-connection WebSocket session state and protocol routing.
 * Future milestones will attach the Deepgram STT bridge, context ring buffer,
 * and LLM trigger pipeline to this controller.
 */
export class SessionController {
  public readonly sessionId: string;
  public readonly createdAt: number;

  private readonly socket: WebSocket;
  private readonly log: Logger;
  private readonly deepgramApiKey?: string;
  private readonly deepgramSocketFactory?: DeepgramSocketFactory;

  private deepgramBridge: DeepgramBridge | null = null;
  private started = false;
  private paused = false;
  private autoTrigger = true;
  private profileId: string | null = null;
  private audioFramesReceived = 0;
  private audioBytesReceived = 0;
  private disposed = false;

  constructor(
    sessionId: string,
    socket: WebSocket,
    parentLogger: Logger,
    options: SessionControllerOptions = {}
  ) {
    this.sessionId = sessionId;
    this.createdAt = Date.now();
    this.socket = socket;
    this.log = parentLogger.child({ sessionId });
    this.deepgramApiKey = options.deepgramApiKey;
    this.deepgramSocketFactory = options.deepgramSocketFactory;
  }

  public getStats(): SessionStats {
    return {
      sessionId: this.sessionId,
      started: this.started,
      paused: this.paused,
      autoTrigger: this.autoTrigger,
      profileId: this.profileId,
      audioFramesReceived: this.audioFramesReceived,
      audioBytesReceived: this.audioBytesReceived,
    };
  }

  /**
   * Serialize and send a typed Server -> Client control frame if the socket is open.
   */
  public send(message: ServerWSMessage): void {
    if (this.disposed || this.socket.readyState !== WebSocket.OPEN) {
      return;
    }

    try {
      this.socket.send(JSON.stringify(message), (err) => {
        if (err) {
          this.log.warn({ err, messageType: message.type }, 'Failed to send WebSocket message');
        }
      });
    } catch (err) {
      this.log.warn({ err, messageType: message.type }, 'Synchronous error sending WS message');
    }
  }

  public sendError(code: ErrorCode, message: string, retryAfterMs?: number): void {
    this.send({
      type: 'ERROR',
      payload: retryAfterMs !== undefined ? { code, message, retryAfterMs } : { code, message },
    });
  }

  /**
   * Parse, validate, and dispatch an incoming JSON control frame.
   */
  public handleTextMessage(rawText: string): void {
    if (this.disposed) {
      return;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      this.log.warn('Rejected malformed JSON frame');
      this.sendError('INVALID_MESSAGE', 'Frame payload must be valid JSON');
      return;
    }

    const validation = ClientWSMessageSchema.safeParse(parsedJson);
    if (!validation.success) {
      this.log.warn(
        { issues: validation.error.issues },
        'Rejected JSON frame failing ClientWSMessageSchema'
      );
      this.sendError('INVALID_MESSAGE', 'Invalid client WebSocket message payload');
      return;
    }

    this.dispatchMessage(validation.data);
  }

  /**
   * Handle an incoming raw binary PCM16 stereo frame (100 ms / 6400 bytes nominal).
   */
  public handleBinaryAudio(chunk: Buffer): void {
    if (this.disposed) {
      return;
    }

    if (!this.started) {
      this.log.debug(
        { byteLength: chunk.byteLength },
        'Ignored binary audio frame before SESSION_START'
      );
      return;
    }

    if (this.paused) {
      return;
    }

    if (chunk.byteLength === 0 || chunk.byteLength % 4 !== 0) {
      this.log.warn(
        { byteLength: chunk.byteLength },
        'Received unaligned stereo PCM16 binary frame'
      );
      return;
    }

    this.audioFramesReceived += 1;
    this.audioBytesReceived += chunk.byteLength;
    this.deepgramBridge?.sendAudio(chunk);
  }

  /**
   * Idempotent teardown called on socket close or gateway shutdown.
   */
  public dispose(): void {
    if (this.disposed) {
      return;
    }

    this.disposed = true;
    this.closeDeepgramBridge();
    const durationMs = Date.now() - this.createdAt;
    this.log.info(
      {
        durationMs,
        audioFramesReceived: this.audioFramesReceived,
        audioBytesReceived: this.audioBytesReceived,
      },
      'Session controller disposed'
    );
  }

  private startDeepgramBridge(): void {
    this.closeDeepgramBridge();

    if (!this.deepgramSocketFactory && !this.deepgramApiKey) {
      this.log.debug('Deepgram API key/factory not configured; skipping live STT bridge');
      return;
    }

    const bridge = new DeepgramBridge({
      apiKey: this.deepgramApiKey,
      socketFactory: this.deepgramSocketFactory,
      logger: this.log,
      callbacks: {
        onTranscript: (evt) => {
          this.send({
            type: 'TRANSCRIPT_DELTA',
            payload: {
              speaker: evt.speaker,
              text: evt.text,
              isFinal: evt.isFinal,
              timestamp: evt.timestamp,
            },
          });
        },
        onUtteranceEnd: (evt) => {
          this.log.debug(
            { speaker: evt.speaker, lastWordEnd: evt.lastWordEnd },
            'Deepgram UtteranceEnd'
          );
        },
        onError: (err) => {
          this.sendError('STT_ERROR', err.message);
        },
      },
    });

    this.deepgramBridge = bridge;
    void bridge.start();
  }

  private closeDeepgramBridge(): void {
    if (this.deepgramBridge) {
      this.deepgramBridge.close();
      this.deepgramBridge = null;
    }
  }

  private dispatchMessage(msg: ClientWSMessage): void {
    switch (msg.type) {
      case 'SESSION_START': {
        this.profileId = msg.payload.profileId;
        this.autoTrigger = msg.payload.autoTrigger;
        this.started = true;
        this.paused = false;

        this.log.info(
          { profileId: this.profileId, autoTrigger: this.autoTrigger },
          'Session started'
        );
        this.startDeepgramBridge();
        this.send({
          type: 'SESSION_READY',
          payload: { sessionId: this.sessionId },
        });
        return;
      }

      case 'PAUSE_AUDIO': {
        if (!this.started) {
          this.sendError('INVALID_MESSAGE', 'Cannot pause audio before SESSION_START');
          return;
        }
        this.paused = msg.payload.paused;
        this.log.info({ paused: this.paused }, 'Audio pause state updated');
        return;
      }

      case 'CLEAR_CONTEXT': {
        if (!this.started) {
          this.sendError('INVALID_MESSAGE', 'Cannot clear context before SESSION_START');
          return;
        }
        this.log.info('Context clear requested (context manager wired in Phase 4)');
        return;
      }

      case 'TRIGGER_HINT': {
        if (!this.started) {
          this.sendError('INVALID_MESSAGE', 'Cannot trigger hint before SESSION_START');
          return;
        }
        const hintId = `hint_${randomUUID()}`;
        this.log.info(
          { hintId, hasCustomInstruction: Boolean(msg.payload.customInstruction) },
          'Manual hint trigger received (LLM orchestrator wired in Phase 4)'
        );
        return;
      }

      case 'SESSION_END': {
        this.log.info(
          {
            audioFramesReceived: this.audioFramesReceived,
            audioBytesReceived: this.audioBytesReceived,
          },
          'Session ended by client'
        );
        this.closeDeepgramBridge();
        this.started = false;
        this.paused = false;
        return;
      }
    }
  }
}
