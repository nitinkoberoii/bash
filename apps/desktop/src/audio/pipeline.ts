import type { AudioCaptureStreams } from './capture';
import {
  BASH_PCM_PROCESSOR_NAME,
  STEREO_CHANNELS,
  TARGET_SAMPLE_RATE,
  type WorkletPcmFrameMessage,
} from './pcm-codec';
import pcmWorkletUrl from './pcm-worklet.ts?worker&url';

export interface StereoPcmPipelineOptions {
  /** Called every ~100 ms with a 6400-byte interleaved 16kHz Int16 stereo frame */
  onPcmFrame: (frame: WorkletPcmFrameMessage) => void;
  /** Optional error callback for AudioWorklet processor runtime errors */
  onError?: (error: Error) => void;
  /** Target output sample rate (defaults to 16000 Hz) */
  targetSampleRate?: number;
}

export interface StereoPcmPipeline {
  /** Native sample rate of the underlying Web Audio AudioContext */
  readonly inputSampleRate: number;
  /** Target PCM output sample rate (16000 Hz) */
  readonly targetSampleRate: number;
  /** Disconnects all nodes, stops the AudioWorklet, closes AudioContext, and stops media tracks */
  stop: () => Promise<void>;
  /** Resets internal resampler accumulators (e.g., on resume from pause) */
  reset: () => void;
}

function isWorkletPcmFrameMessage(data: unknown): data is WorkletPcmFrameMessage {
  if (typeof data !== 'object' || data === null || !('type' in data)) {
    return false;
  }
  return (data as { type: unknown }).type === 'pcm-frame';
}

/**
 * Builds and starts the Web Audio API stereo DSP graph:
 *
 *   systemStream (Ch 0 / Interviewer) ─┐
 *                                      ├─> ChannelMergerNode(2) ─> AudioWorkletNode ─> Gain(0) ─> Destination
 *   micStream    (Ch 1 / Candidate)   ─┘                               │
 *                                                                      ▼ (MessagePort Transferable)
 *                                                             onPcmFrame (16kHz Int16, 6.4 KB / 100ms)
 *
 * Connecting through a zero-gain GainNode to `audioContext.destination` guarantees
 * Chromium's audio thread pulls every 128-sample quantum without emitting speaker output.
 */
export async function createStereoPcmPipeline(
  streams: AudioCaptureStreams,
  options: StereoPcmPipelineOptions
): Promise<StereoPcmPipeline> {
  const targetSampleRate = options.targetSampleRate ?? TARGET_SAMPLE_RATE;

  const audioContext = new AudioContext({ latencyHint: 'interactive' });

  let systemSource: MediaStreamAudioSourceNode | null = null;
  let micSource: MediaStreamAudioSourceNode | null = null;
  let merger: ChannelMergerNode | null = null;
  let workletNode: AudioWorkletNode | null = null;
  let muteSink: GainNode | null = null;

  try {
    if (audioContext.state === 'suspended') {
      await audioContext.resume();
    }

    await audioContext.audioWorklet.addModule(pcmWorkletUrl);

    systemSource = audioContext.createMediaStreamSource(streams.systemStream);
    micSource = audioContext.createMediaStreamSource(streams.micStream);

    // ChannelMergerNode(2) enforces channelCount=1 per input:
    // - Input 0 downmixes stereo system loopback into Left channel (Ch 0)
    // - Input 1 downmixes microphone input into Right channel (Ch 1)
    merger = audioContext.createChannelMerger(STEREO_CHANNELS);

    workletNode = new AudioWorkletNode(audioContext, BASH_PCM_PROCESSOR_NAME, {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [STEREO_CHANNELS],
      channelCount: STEREO_CHANNELS,
      channelCountMode: 'explicit',
      channelInterpretation: 'discrete',
      processorOptions: {
        targetSampleRate,
      },
    });

    // Zero-gain sink keeps graph active in Chromium without playing audio through speakers
    muteSink = audioContext.createGain();
    muteSink.gain.value = 0;

    workletNode.port.onmessage = (event: MessageEvent<unknown>) => {
      if (isWorkletPcmFrameMessage(event.data)) {
        options.onPcmFrame(event.data);
      }
    };

    workletNode.onprocessorerror = () => {
      options.onError?.(new Error('AudioWorkletProcessor encountered a runtime error.'));
    };

    systemSource.connect(merger, 0, 0);
    micSource.connect(merger, 0, 1);
    merger.connect(workletNode);
    workletNode.connect(muteSink);
    muteSink.connect(audioContext.destination);

    let stopped = false;

    const stop = async (): Promise<void> => {
      if (stopped) {
        return;
      }
      stopped = true;

      if (workletNode) {
        workletNode.port.postMessage({ type: 'stop' });
        workletNode.port.onmessage = null;
        workletNode.onprocessorerror = null;
        workletNode.disconnect();
      }
      systemSource?.disconnect();
      micSource?.disconnect();
      merger?.disconnect();
      muteSink?.disconnect();

      streams.stopAll();

      if (audioContext.state !== 'closed') {
        await audioContext.close();
      }
    };

    const reset = (): void => {
      if (!stopped && workletNode) {
        workletNode.port.postMessage({ type: 'reset' });
      }
    };

    return {
      inputSampleRate: audioContext.sampleRate,
      targetSampleRate,
      stop,
      reset,
    };
  } catch (error) {
    workletNode?.disconnect();
    systemSource?.disconnect();
    micSource?.disconnect();
    merger?.disconnect();
    muteSink?.disconnect();
    if (audioContext.state !== 'closed') {
      await audioContext.close();
    }
    throw error;
  }
}
