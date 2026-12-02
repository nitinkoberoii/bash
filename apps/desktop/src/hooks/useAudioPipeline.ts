import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BYTES_PER_FRAME,
  STEREO_CHANNELS,
  TARGET_SAMPLE_RATE,
  acquireDualAudioStreams,
  createStereoPcmPipeline,
  createWavBlob,
  type StereoPcmPipeline,
  type WorkletPcmFrameMessage,
} from '../audio';

export type AudioPipelineStatus = 'idle' | 'starting' | 'active' | 'error';

export const WAV_TEST_DURATION_SEC = 5;
export const WAV_TEST_FRAME_TARGET = WAV_TEST_DURATION_SEC * 10; // 50 frames @ 100ms

/**
 * Converts linear RMS amplitude [0..1] into a perceptually scaled meter level [0..1]
 * across a -54 dBFS noise floor to 0 dBFS ceiling.
 */
export function rmsToMeterLevel(rms: number): number {
  if (!Number.isFinite(rms) || rms <= 0.002) {
    return 0;
  }
  const db = 20 * Math.log10(Math.min(1, rms));
  const minDb = -54;
  const normalized = (db - minDb) / -minDb;
  return Math.max(0, Math.min(1, normalized));
}

export interface UseAudioPipelineOptions {
  onPcmFrame?: (frame: WorkletPcmFrameMessage) => void;
}

export interface AudioPipelineHookResult {
  status: AudioPipelineStatus;
  errorMessage: string | null;
  /** Perceptually scaled meter level [0..1] for Ch 0 (System Loopback / Interviewer) */
  levelLeft: number;
  /** Perceptually scaled meter level [0..1] for Ch 1 (Microphone / Candidate) */
  levelRight: number;
  /** Latest telemetry snapshot */
  lastFrameBytes: number;
  isDevMode: boolean;
  isRecordingWav: boolean;
  wavProgress: number;
  wavUrl: string | null;
  isPlayingWav: boolean;
  startAudio: () => Promise<boolean>;
  stopAudio: () => Promise<void>;
  startWavTest: () => Promise<void>;
  togglePlayWav: () => void;
}

export function useAudioPipeline(options: UseAudioPipelineOptions = {}): AudioPipelineHookResult {
  const isDevMode = import.meta.env.DEV;
  const onPcmFrameRef = useRef<((frame: WorkletPcmFrameMessage) => void) | undefined>(
    options.onPcmFrame
  );
  onPcmFrameRef.current = options.onPcmFrame;

  const [status, setStatus] = useState<AudioPipelineStatus>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [levelLeft, setLevelLeft] = useState(0);
  const [levelRight, setLevelRight] = useState(0);
  const [lastFrameBytes, setLastFrameBytes] = useState(0);

  const [isRecordingWav, setIsRecordingWav] = useState(false);
  const [wavProgress, setWavProgress] = useState(0);
  const [wavUrl, setWavUrl] = useState<string | null>(null);
  const [isPlayingWav, setIsPlayingWav] = useState(false);

  const pipelineRef = useRef<StereoPcmPipeline | null>(null);
  const startInFlightRef = useRef<Promise<boolean> | null>(null);
  const isMountedRef = useRef(true);

  // Dev .wav recording state stored in refs for real-time callback access
  const recordingActiveRef = useRef(false);
  const autoStartedForWavRef = useRef(false);
  const recordedChunksRef = useRef<ArrayBuffer[]>([]);
  const wavUrlRef = useRef<string | null>(null);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);

  // Dev console telemetry counters (1-second aggregation)
  const telemetryFramesRef = useRef(0);
  const telemetryBytesRef = useRef(0);
  const telemetryLastLogRef = useRef(0);

  const cleanupPlayer = useCallback(() => {
    if (audioPlayerRef.current) {
      audioPlayerRef.current.pause();
      audioPlayerRef.current.onended = null;
      audioPlayerRef.current = null;
    }
    if (isMountedRef.current) {
      setIsPlayingWav(false);
    }
  }, []);

  const stopAudio = useCallback(async (): Promise<void> => {
    recordingActiveRef.current = false;
    autoStartedForWavRef.current = false;
    recordedChunksRef.current = [];

    const activePipeline = pipelineRef.current;
    pipelineRef.current = null;

    if (activePipeline) {
      await activePipeline.stop();
    }

    if (isMountedRef.current) {
      setIsRecordingWav(false);
      setWavProgress(0);
      setLevelLeft(0);
      setLevelRight(0);
      setStatus('idle');
    }
  }, []);

  const finalizeWavRecording = useCallback(() => {
    const captured = recordedChunksRef.current;
    recordingActiveRef.current = false;
    recordedChunksRef.current = [];

    const shouldStopAfterTest = autoStartedForWavRef.current;
    autoStartedForWavRef.current = false;

    if (captured.length > 0) {
      cleanupPlayer();
      if (wavUrlRef.current) {
        URL.revokeObjectURL(wavUrlRef.current);
      }

      const blob = createWavBlob(captured, TARGET_SAMPLE_RATE, STEREO_CHANNELS);
      const nextUrl = URL.createObjectURL(blob);
      wavUrlRef.current = nextUrl;

      if (isMountedRef.current) {
        setWavUrl(nextUrl);
      }
    }

    if (isMountedRef.current) {
      setIsRecordingWav(false);
      setWavProgress(1);
    }

    if (shouldStopAfterTest) {
      void stopAudio();
    }
  }, [cleanupPlayer, stopAudio]);

  const handlePcmFrame = useCallback(
    (frame: WorkletPcmFrameMessage) => {
      if (!isMountedRef.current) {
        return;
      }

      setLevelLeft(rmsToMeterLevel(frame.rmsLeft));
      setLevelRight(rmsToMeterLevel(frame.rmsRight));
      setLastFrameBytes(frame.byteLength);

      if (isDevMode) {
        telemetryFramesRef.current += 1;
        telemetryBytesRef.current += frame.byteLength;
        const now = performance.now();
        if (telemetryLastLogRef.current === 0) {
          telemetryLastLogRef.current = now;
        } else if (now - telemetryLastLogRef.current >= 1000) {
          const elapsedMs = now - telemetryLastLogRef.current;
          const elapsedSec = elapsedMs / 1000;
          const avgIntervalMs = elapsedMs / telemetryFramesRef.current;
          const kbPerSec = telemetryBytesRef.current / 1000 / elapsedSec;
          console.log(
            `[AudioPipeline] frames=${telemetryFramesRef.current} | interval=${avgIntervalMs.toFixed(1)}ms | frameBytes=${frame.byteLength} | throughput=${kbPerSec.toFixed(1)} KB/s | ch0Rms=${frame.rmsLeft.toFixed(4)} | ch1Rms=${frame.rmsRight.toFixed(4)}`
          );
          telemetryFramesRef.current = 0;
          telemetryBytesRef.current = 0;
          telemetryLastLogRef.current = now;
        }
      }

      if (recordingActiveRef.current) {
        // Clone buffer slice so downstream WS streaming can send frame.buffer independently
        const copy = frame.buffer.slice(0);
        recordedChunksRef.current.push(copy);

        const count = recordedChunksRef.current.length;
        setWavProgress(Math.min(1, count / WAV_TEST_FRAME_TARGET));

        if (count >= WAV_TEST_FRAME_TARGET) {
          finalizeWavRecording();
        }
      }

      onPcmFrameRef.current?.(frame);
    },
    [finalizeWavRecording, isDevMode]
  );

  const startAudio = useCallback(async (): Promise<boolean> => {
    if (pipelineRef.current) {
      return true;
    }
    if (startInFlightRef.current) {
      return startInFlightRef.current;
    }

    const startTask = (async (): Promise<boolean> => {
      if (isMountedRef.current) {
        setStatus('starting');
        setErrorMessage(null);
      }

      telemetryFramesRef.current = 0;
      telemetryBytesRef.current = 0;
      telemetryLastLogRef.current = 0;

      try {
        const streams = await acquireDualAudioStreams();
        const pipeline = await createStereoPcmPipeline(streams, {
          onPcmFrame: handlePcmFrame,
          onError: (err) => {
            if (isMountedRef.current) {
              setStatus('error');
              setErrorMessage(err.message);
            }
          },
        });

        if (!isMountedRef.current) {
          await pipeline.stop();
          return false;
        }

        pipelineRef.current = pipeline;
        setStatus('active');
        setLastFrameBytes(BYTES_PER_FRAME);
        return true;
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Failed to initialize dual-channel audio.';
        if (isMountedRef.current) {
          setStatus('error');
          setErrorMessage(message);
        }
        return false;
      } finally {
        startInFlightRef.current = null;
      }
    })();

    startInFlightRef.current = startTask;
    return startTask;
  }, [handlePcmFrame]);

  const startWavTest = useCallback(async (): Promise<void> => {
    if (!isDevMode || recordingActiveRef.current) {
      return;
    }

    cleanupPlayer();
    const wasAlreadyRunning = pipelineRef.current !== null;
    autoStartedForWavRef.current = !wasAlreadyRunning;

    if (!wasAlreadyRunning) {
      const started = await startAudio();
      if (!started) {
        autoStartedForWavRef.current = false;
        return;
      }
    }

    recordedChunksRef.current = [];
    recordingActiveRef.current = true;
    if (isMountedRef.current) {
      setIsRecordingWav(true);
      setWavProgress(0);
    }
  }, [cleanupPlayer, isDevMode, startAudio]);

  const togglePlayWav = useCallback(() => {
    if (!wavUrlRef.current) {
      return;
    }

    if (audioPlayerRef.current && !audioPlayerRef.current.paused) {
      cleanupPlayer();
      return;
    }

    cleanupPlayer();
    const player = new Audio(wavUrlRef.current);
    audioPlayerRef.current = player;
    player.onended = () => {
      if (isMountedRef.current) {
        setIsPlayingWav(false);
      }
      audioPlayerRef.current = null;
    };
    void player.play().then(
      () => {
        if (isMountedRef.current) {
          setIsPlayingWav(true);
        }
      },
      (err) => {
        if (isMountedRef.current) {
          setErrorMessage(err instanceof Error ? err.message : 'Unable to play recorded WAV.');
          setIsPlayingWav(false);
        }
      }
    );
  }, [cleanupPlayer]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      cleanupPlayer();
      if (wavUrlRef.current) {
        URL.revokeObjectURL(wavUrlRef.current);
        wavUrlRef.current = null;
      }
      const activePipeline = pipelineRef.current;
      pipelineRef.current = null;
      if (activePipeline) {
        void activePipeline.stop();
      }
    };
  }, [cleanupPlayer]);

  return {
    status,
    errorMessage,
    levelLeft,
    levelRight,
    lastFrameBytes,
    isDevMode,
    isRecordingWav,
    wavProgress,
    wavUrl,
    isPlayingWav,
    startAudio,
    stopAudio,
    startWavTest,
    togglePlayWav,
  };
}
