import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ErrorPayload, ServerWSMessage } from '@bash/shared';
import {
  DEFAULT_WS_URL,
  SessionWSClient,
  type SessionWSStateSnapshot,
  type SessionWSStatus,
} from '../ws/sessionClient';
import {
  applyTranscriptDelta,
  createEmptyTranscriptBuffer,
  getVisibleTranscriptEntries,
  type TranscriptBufferState,
  type TranscriptEntry,
} from '../ws/transcriptBuffer';

export interface UseSessionWSOptions {
  url?: string;
  profileId?: string;
  autoTrigger?: boolean;
  onServerMessage?: (message: ServerWSMessage) => void;
}

export interface SessionWSHookResult {
  status: SessionWSStatus;
  sessionId: string | null;
  isPaused: boolean;
  reconnectAttempt: number;
  lastError: ErrorPayload | null;
  transcripts: TranscriptEntry[];
  connect: () => void;
  disconnect: () => void;
  setPaused: (paused: boolean) => void;
  togglePause: () => boolean;
  triggerHint: (customInstruction?: string) => boolean;
  clearContext: () => boolean;
  clearTranscripts: () => void;
  sendAudioFrame: (buffer: ArrayBuffer) => boolean;
}

function resolveDefaultWsUrl(): string {
  const configured: unknown = import.meta.env.VITE_WS_URL;
  if (typeof configured === 'string' && configured.trim().length > 0) {
    return configured.trim();
  }
  return DEFAULT_WS_URL;
}

const INITIAL_SNAPSHOT: SessionWSStateSnapshot = {
  status: 'disconnected',
  sessionId: null,
  isPaused: false,
  reconnectAttempt: 0,
  lastError: null,
  framesSent: 0,
  framesDroppedBackpressure: 0,
};

/**
 * React lifecycle hook managing the full-duplex WebSocket connection to `/ws/session`.
 */
export function useSessionWS(options: UseSessionWSOptions = {}): SessionWSHookResult {
  const url = options.url ?? resolveDefaultWsUrl();
  const profileId = options.profileId ?? 'prof_default';
  const autoTrigger = options.autoTrigger ?? true;

  const [snapshot, setSnapshot] = useState<SessionWSStateSnapshot>(INITIAL_SNAPSHOT);
  const [transcriptState, setTranscriptState] = useState<TranscriptBufferState>(
    createEmptyTranscriptBuffer
  );
  const clientRef = useRef<SessionWSClient | null>(null);
  const isMountedRef = useRef(true);
  const onServerMessageRef = useRef<((message: ServerWSMessage) => void) | undefined>(
    options.onServerMessage
  );
  onServerMessageRef.current = options.onServerMessage;

  useEffect(() => {
    isMountedRef.current = true;

    const client = new SessionWSClient({
      url,
      profileId,
      autoTrigger,
      onStateChange: (next) => {
        if (isMountedRef.current) {
          setSnapshot(next);
        }
      },
      onServerMessage: (msg) => {
        if (isMountedRef.current && msg.type === 'TRANSCRIPT_DELTA') {
          setTranscriptState((prev) => applyTranscriptDelta(prev, msg.payload));
        }
        onServerMessageRef.current?.(msg);
      },
    });

    clientRef.current = client;

    return () => {
      isMountedRef.current = false;
      client.disconnect();
      if (clientRef.current === client) {
        clientRef.current = null;
      }
    };
  }, [url, profileId, autoTrigger]);

  const connect = useCallback(() => {
    clientRef.current?.connect();
  }, []);

  const disconnect = useCallback(() => {
    clientRef.current?.disconnect();
  }, []);

  const setPaused = useCallback((paused: boolean) => {
    clientRef.current?.setPaused(paused);
  }, []);

  const togglePause = useCallback((): boolean => {
    return clientRef.current?.togglePause() ?? false;
  }, []);

  const triggerHint = useCallback((customInstruction?: string): boolean => {
    return clientRef.current?.triggerHint(customInstruction) ?? false;
  }, []);

  const clearContext = useCallback((): boolean => {
    return clientRef.current?.clearContext() ?? false;
  }, []);

  const clearTranscripts = useCallback(() => {
    setTranscriptState(createEmptyTranscriptBuffer());
  }, []);

  const sendAudioFrame = useCallback((buffer: ArrayBuffer): boolean => {
    return clientRef.current?.sendAudioFrame(buffer) ?? false;
  }, []);

  const transcripts = useMemo(
    () => getVisibleTranscriptEntries(transcriptState),
    [transcriptState]
  );

  return {
    status: snapshot.status,
    sessionId: snapshot.sessionId,
    isPaused: snapshot.isPaused,
    reconnectAttempt: snapshot.reconnectAttempt,
    lastError: snapshot.lastError,
    transcripts,
    connect,
    disconnect,
    setPaused,
    togglePause,
    triggerHint,
    clearContext,
    clearTranscripts,
    sendAudioFrame,
  };
}
