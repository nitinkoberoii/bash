import test from 'node:test';
import assert from 'node:assert/strict';
import type { Deepgram } from '@deepgram/sdk';
import {
  DEEPGRAM_KEEPALIVE_INTERVAL_MS,
  DEEPGRAM_STREAM_CONFIG,
  DeepgramBridge,
  mapChannelToSpeaker,
  parseDeepgramResults,
  type DeepgramListenMessage,
  type DeepgramLiveSocket,
  type DeepgramTranscriptEvent,
  type DeepgramUtteranceEndEvent,
} from '../src/ai/deepgram.js';
import { createLogger } from '../src/config/logger.js';

const silentLogger = createLogger({ level: 'silent', nodeEnv: 'test' });

class MockDeepgramSocket implements DeepgramLiveSocket {
  public readyState = 0; // CONNECTING
  public mediaChunks: Array<ArrayBuffer | ArrayBufferView> = [];
  public keepAliveCount = 0;
  public closeStreamCount = 0;
  public closedCount = 0;
  public connectCalled = false;

  private handlers: {
    open?: () => void;
    message?: (msg: DeepgramListenMessage) => void;
    close?: (evt: { code?: number; reason?: string }) => void;
    error?: (err: Error) => void;
  } = {};

  on(event: 'open', callback: () => void): void;
  on(event: 'message', callback: (message: DeepgramListenMessage) => void): void;
  on(event: 'close', callback: (event: { code?: number; reason?: string }) => void): void;
  on(event: 'error', callback: (error: Error) => void): void;
  on(
    event: 'open' | 'message' | 'close' | 'error',
    callback:
      | (() => void)
      | ((message: DeepgramListenMessage) => void)
      | ((event: { code?: number; reason?: string }) => void)
      | ((error: Error) => void)
  ): void {
    if (event === 'open') this.handlers.open = callback as () => void;
    if (event === 'message')
      this.handlers.message = callback as (message: DeepgramListenMessage) => void;
    if (event === 'close')
      this.handlers.close = callback as (event: { code?: number; reason?: string }) => void;
    if (event === 'error') this.handlers.error = callback as (error: Error) => void;
  }

  connect(): this {
    this.connectCalled = true;
    return this;
  }

  close(): void {
    this.closedCount += 1;
    this.readyState = 3;
    this.handlers.close?.({ code: 1000, reason: 'Closed' });
  }

  sendMedia(message: ArrayBuffer | ArrayBufferView): void {
    this.mediaChunks.push(message);
  }

  sendKeepAlive(message: { type: 'KeepAlive' }): void {
    assert.equal(message.type, 'KeepAlive');
    this.keepAliveCount += 1;
  }

  sendCloseStream(message: { type: 'CloseStream' }): void {
    assert.equal(message.type, 'CloseStream');
    this.closeStreamCount += 1;
  }

  simulateOpen(): void {
    this.readyState = 1;
    this.handlers.open?.();
  }

  simulateMessage(message: DeepgramListenMessage): void {
    this.handlers.message?.(message);
  }
}

function makeResults(
  channelIndex: number[],
  transcript: string,
  opts: { isFinal?: boolean; speechFinal?: boolean } = {}
): Deepgram.listen.ListenV1Results {
  return {
    type: 'Results',
    channel_index: channelIndex,
    duration: 0.4,
    start: 1.0,
    is_final: opts.isFinal ?? false,
    speech_final: opts.speechFinal ?? false,
    channel: {
      alternatives: [
        {
          transcript,
          confidence: 0.99,
          words: [],
        },
      ],
    },
    metadata: {
      request_id: 'req_1',
      model_uuid: 'mod_1',
      model_info: { name: 'nova-2', version: '1', arch: 'base' },
    },
  };
}

test('mapChannelToSpeaker deterministically maps stereo channels', () => {
  assert.equal(mapChannelToSpeaker([0, 2]), 'interviewer');
  assert.equal(mapChannelToSpeaker([1, 2]), 'candidate');
  assert.equal(mapChannelToSpeaker([2, 2]), null);
  assert.equal(mapChannelToSpeaker([]), null);
  assert.equal(mapChannelToSpeaker(undefined), null);
});

test('parseDeepgramResults normalizes interim and final transcripts and filters blanks', () => {
  assert.equal(parseDeepgramResults(makeResults([0, 2], '   '), 1000), null);

  const interim = parseDeepgramResults(
    makeResults([0, 2], 'How does Raft', { isFinal: false, speechFinal: false }),
    12345
  );
  assert.deepEqual(interim, {
    speaker: 'interviewer',
    text: 'How does Raft',
    isFinal: false,
    speechFinal: false,
    timestamp: 12345,
  });

  const final = parseDeepgramResults(
    makeResults([1, 2], 'It uses a leader election term.', { isFinal: true, speechFinal: true }),
    23456
  );
  assert.deepEqual(final, {
    speaker: 'candidate',
    text: 'It uses a leader election term.',
    isFinal: true,
    speechFinal: true,
    timestamp: 23456,
  });
});

test('DeepgramBridge configures nova-2 multichannel, flushes pre-open audio, and routes events', async () => {
  assert.equal(DEEPGRAM_KEEPALIVE_INTERVAL_MS, 8_000);
  let capturedConfig: typeof DEEPGRAM_STREAM_CONFIG | null = null;
  const mockSocket = new MockDeepgramSocket();
  const transcripts: DeepgramTranscriptEvent[] = [];
  const utteranceEnds: DeepgramUtteranceEndEvent[] = [];

  const bridge = new DeepgramBridge({
    logger: silentLogger,
    socketFactory: async (config) => {
      capturedConfig = config;
      return mockSocket;
    },
    callbacks: {
      onTranscript: (evt) => transcripts.push(evt),
      onUtteranceEnd: (evt) => utteranceEnds.push(evt),
    },
  });

  await bridge.start();
  assert.equal(mockSocket.connectCalled, true);
  assert.deepEqual(capturedConfig, {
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
  });

  // Audio sent prior to open is buffered and flushed on open
  bridge.sendAudio(Buffer.alloc(6400, 7));
  assert.equal(mockSocket.mediaChunks.length, 0);

  mockSocket.simulateOpen();
  assert.equal(mockSocket.mediaChunks.length, 1);

  // Subsequent audio transmits immediately
  bridge.sendAudio(Buffer.alloc(6400, 9));
  assert.equal(mockSocket.mediaChunks.length, 2);

  mockSocket.simulateMessage(makeResults([0, 2], 'Explain consistent hashing.', { isFinal: true }));
  mockSocket.simulateMessage({
    type: 'UtteranceEnd',
    channel: [0, 2],
    last_word_end: 2.5,
  });

  assert.equal(transcripts.length, 1);
  assert.equal(transcripts[0]?.speaker, 'interviewer');
  assert.equal(transcripts[0]?.text, 'Explain consistent hashing.');
  assert.equal(transcripts[0]?.isFinal, true);

  assert.deepEqual(utteranceEnds, [{ speaker: 'interviewer', lastWordEnd: 2.5 }]);

  bridge.close();
  assert.equal(mockSocket.closeStreamCount, 1);
  assert.equal(mockSocket.closedCount, 1);
});

test('DeepgramBridge sends KeepAlive frames during idle/paused periods', async () => {
  const mockSocket = new MockDeepgramSocket();

  const bridge = new DeepgramBridge({
    logger: silentLogger,
    keepAliveIntervalMs: 40,
    socketFactory: async () => mockSocket,
    callbacks: {
      onTranscript: () => {},
    },
  });

  await bridge.start();
  mockSocket.simulateOpen();

  await new Promise((r) => setTimeout(r, 110));
  assert.ok(mockSocket.keepAliveCount >= 1, 'Expected at least 1 KeepAlive frame during silence');

  bridge.close();
});
