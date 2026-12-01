import {
  BASH_PCM_PROCESSOR_NAME,
  StereoPcmFrameBuilder,
  TARGET_SAMPLE_RATE,
  type WorkletPcmFrameMessage,
} from './pcm-codec';

type WorkletControlMessage = { type: 'stop' } | { type: 'reset' };

function isWorkletControlMessage(data: unknown): data is WorkletControlMessage {
  if (typeof data !== 'object' || data === null || !('type' in data)) {
    return false;
  }
  const msgType = (data as { type: unknown }).type;
  return msgType === 'stop' || msgType === 'reset';
}

/**
 * Custom AudioWorkletProcessor running off the main UI thread inside AudioWorkletGlobalScope.
 *
 * Receives 2-channel planar Float32 quanta (128 samples per channel) from ChannelMergerNode(2):
 *   - Channel 0: System Audio Loopback (Interviewer)
 *   - Channel 1: Microphone Input (Candidate)
 *
 * Downsamples to 16000 Hz, interleaves into 16-bit signed PCM [L0, R0, L1, R1, ...],
 * batches 100 ms frames (6400 bytes), and transfers ownership zero-copy to the main Renderer thread.
 */
class BashPcmProcessor extends AudioWorkletProcessor {
  private readonly builder: StereoPcmFrameBuilder;
  private silenceBlock: Float32Array = new Float32Array(128);
  private isActive = true;

  constructor(options?: AudioWorkletNodeOptions) {
    super(options);
    const targetRate =
      typeof options?.processorOptions?.targetSampleRate === 'number'
        ? options.processorOptions.targetSampleRate
        : TARGET_SAMPLE_RATE;

    this.builder = new StereoPcmFrameBuilder(sampleRate, targetRate);

    this.port.onmessage = (event: MessageEvent<unknown>) => {
      if (!isWorkletControlMessage(event.data)) {
        return;
      }
      if (event.data.type === 'stop') {
        this.isActive = false;
        this.builder.reset();
      } else if (event.data.type === 'reset') {
        this.builder.reset();
      }
    };
  }

  private getSilenceBlock(length: number): Float32Array {
    if (this.silenceBlock.length !== length) {
      this.silenceBlock = new Float32Array(length);
    }
    return this.silenceBlock;
  }

  process(
    inputs: Float32Array[][],
    _outputs: Float32Array[][],
    _parameters: Record<string, Float32Array>
  ): boolean {
    if (!this.isActive) {
      return false;
    }

    const input = inputs[0];
    if (!input || input.length === 0) {
      return true;
    }

    const blockLength = input[0]?.length ?? input[1]?.length ?? 128;
    const leftChannel = input[0] ?? this.getSilenceBlock(blockLength);
    const rightChannel = input[1] ?? this.getSilenceBlock(blockLength);

    this.builder.pushPlanarBlock(leftChannel, rightChannel, (chunk) => {
      const payload: WorkletPcmFrameMessage = {
        type: 'pcm-frame',
        buffer: chunk.pcm.buffer as ArrayBuffer,
        byteLength: chunk.pcm.byteLength,
        sampleFrames: chunk.sampleFrames,
        rmsLeft: chunk.rmsLeft,
        rmsRight: chunk.rmsRight,
        timestamp: Date.now(),
      };

      // Transfer ArrayBuffer ownership directly to Renderer thread (zero-copy)
      this.port.postMessage(payload, [payload.buffer]);
    });

    return true;
  }
}

registerProcessor(BASH_PCM_PROCESSOR_NAME, BashPcmProcessor);
