/**
 * Pure DSP Codec & Stereo Resampling Engine for Project Bash.
 *
 * Converts dual-channel Float32 Web Audio buffers (Channel 0 = System/Interviewer,
 * Channel 1 = Mic/Candidate) from any native hardware sample rate (e.g. 48000 Hz,
 * 44100 Hz) into interleaved 16-bit signed PCM stereo frames at 16000 Hz:
 *   - Layout: [L0, R0, L1, R1, ...] (little-endian Int16)
 *   - Frame duration: 100 ms (1600 stereo sample pairs = 3200 Int16 values = 6400 bytes)
 *   - Sustained bandwidth: 64 KB/s
 *
 * Designed with zero per-quantum heap allocations inside `pushPlanarBlock()`
 * to remain glitch-free inside the real-time AudioWorklet rendering thread.
 */

export const BASH_PCM_PROCESSOR_NAME = 'bash-pcm-processor';

export const TARGET_SAMPLE_RATE = 16000;
export const STEREO_CHANNELS = 2;
export const FRAME_DURATION_MS = 100;
export const SAMPLES_PER_CHANNEL_PER_FRAME = (TARGET_SAMPLE_RATE * FRAME_DURATION_MS) / 1000; // 1600
export const INTERLEAVED_SAMPLES_PER_FRAME = SAMPLES_PER_CHANNEL_PER_FRAME * STEREO_CHANNELS; // 3200
export const BYTES_PER_FRAME = INTERLEAVED_SAMPLES_PER_FRAME * Int16Array.BYTES_PER_ELEMENT; // 6400

export interface WorkletPcmFrameMessage {
  type: 'pcm-frame';
  buffer: ArrayBuffer;
  byteLength: number;
  sampleFrames: number;
  rmsLeft: number;
  rmsRight: number;
  timestamp: number;
}

export interface PcmFrameChunk {
  /** Interleaved 16-bit signed PCM stereo frame (exact length: 3200 Int16 / 6400 bytes) */
  pcm: Int16Array;
  /** RMS amplitude [0, 1] for Channel 0 (System Loopback / Interviewer) */
  rmsLeft: number;
  /** RMS amplitude [0, 1] for Channel 1 (Microphone / Candidate) */
  rmsRight: number;
  /** Number of stereo sample pairs in this frame (1600) */
  sampleFrames: number;
}

/**
 * Clamps a normalized Web Audio Float32 sample [-1.0, 1.0] and converts it
 * to a 16-bit signed integer [-32768, 32767].
 */
export function float32ToInt16(sample: number): number {
  const clamped = sample < -1 ? -1 : sample > 1 ? 1 : sample;
  return clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
}

/**
 * Stateful, allocation-free stereo downsampler and 100ms Int16 frame accumulator.
 *
 * Uses an exact Bresenham-style rational phase accumulator (`step = targetSampleRate`,
 * `limit = inputSampleRate`) with weighted box-averaging across input samples.
 * Because phase arithmetic uses exact integers (for standard integer sample rates
 * like 44100 Hz or 48000 Hz), there is zero floating-point clock drift even over
 * multi-hour sessions.
 */
export class StereoPcmFrameBuilder {
  private readonly ratio: number;
  private readonly step: number;
  private readonly limit: number;
  private readonly framesPerChunk: number;

  // Exact phase accumulator state across render quanta
  private acc = 0;
  private leftAcc = 0;
  private rightAcc = 0;

  // Pre-allocated active frame buffer (3200 Int16 samples = 6400 bytes)
  private frameBuffer: Int16Array;
  private writeIndex = 0;

  // Running sum-of-squares for RMS telemetry per channel
  private leftSumSq = 0;
  private rightSumSq = 0;

  // Fallback tracking for upsampling (if inputSampleRate < targetSampleRate)
  private upsamplePhase = 0;
  private prevLeft = 0;
  private prevRight = 0;

  constructor(
    readonly inputSampleRate: number,
    readonly targetSampleRate: number = TARGET_SAMPLE_RATE,
    framesPerChunk: number = SAMPLES_PER_CHANNEL_PER_FRAME
  ) {
    if (!Number.isFinite(inputSampleRate) || inputSampleRate <= 0) {
      throw new Error(`Invalid inputSampleRate: ${inputSampleRate}`);
    }
    if (!Number.isFinite(targetSampleRate) || targetSampleRate <= 0) {
      throw new Error(`Invalid targetSampleRate: ${targetSampleRate}`);
    }
    if (!Number.isInteger(framesPerChunk) || framesPerChunk <= 0) {
      throw new Error(`Invalid framesPerChunk: ${framesPerChunk}`);
    }

    this.ratio = inputSampleRate / targetSampleRate;
    this.step = targetSampleRate;
    this.limit = inputSampleRate;
    this.framesPerChunk = framesPerChunk;
    this.frameBuffer = new Int16Array(framesPerChunk * STEREO_CHANNELS);
  }

  /**
   * Feeds a planar stereo audio block (typically 128 samples from AudioWorklet)
   * into the resampler and returns any completed 100ms PCM frames.
   *
   * Note: Each emitted `PcmFrameChunk.pcm` owns a fresh `ArrayBuffer` that can be
   * transferred zero-copy via `MessagePort.postMessage(..., [chunk.pcm.buffer])`.
   */
  pushPlanarBlock(
    leftChannel: Float32Array,
    rightChannel: Float32Array,
    onFrame?: (chunk: PcmFrameChunk) => void
  ): PcmFrameChunk[] {
    const sampleCount = Math.min(leftChannel.length, rightChannel.length);
    const emitted: PcmFrameChunk[] = [];

    if (this.ratio >= 1) {
      this.processDownsample(leftChannel, rightChannel, sampleCount, (chunk) => {
        if (onFrame) {
          onFrame(chunk);
        } else {
          emitted.push(chunk);
        }
      });
    } else {
      this.processUpsample(leftChannel, rightChannel, sampleCount, (chunk) => {
        if (onFrame) {
          onFrame(chunk);
        } else {
          emitted.push(chunk);
        }
      });
    }

    return emitted;
  }

  private processDownsample(
    leftChannel: Float32Array,
    rightChannel: Float32Array,
    sampleCount: number,
    emit: (chunk: PcmFrameChunk) => void
  ): void {
    const step = this.step;
    const limit = this.limit;

    for (let i = 0; i < sampleCount; i++) {
      const l = leftChannel[i];
      const r = rightChannel[i];
      const remaining = limit - this.acc;

      if (remaining > step) {
        this.leftAcc += l * step;
        this.rightAcc += r * step;
        this.acc += step;
      } else {
        const w1 = remaining;
        const w2 = step - w1;

        this.leftAcc += l * w1;
        this.rightAcc += r * w1;

        const avgL = this.leftAcc / limit;
        const avgR = this.rightAcc / limit;

        this.writeSamplePair(avgL, avgR, emit);

        this.leftAcc = l * w2;
        this.rightAcc = r * w2;
        this.acc = w2;
      }
    }
  }

  private processUpsample(
    leftChannel: Float32Array,
    rightChannel: Float32Array,
    sampleCount: number,
    emit: (chunk: PcmFrameChunk) => void
  ): void {
    const ratio = this.ratio;

    for (let i = 0; i < sampleCount; i++) {
      const l = leftChannel[i];
      const r = rightChannel[i];

      while (this.upsamplePhase < 1) {
        const t = this.upsamplePhase;
        const interpL = this.prevLeft + (l - this.prevLeft) * t;
        const interpR = this.prevRight + (r - this.prevRight) * t;
        this.writeSamplePair(interpL, interpR, emit);
        this.upsamplePhase += ratio;
      }

      this.upsamplePhase -= 1;
      this.prevLeft = l;
      this.prevRight = r;
    }
  }

  private writeSamplePair(
    leftSample: number,
    rightSample: number,
    emit: (chunk: PcmFrameChunk) => void
  ): void {
    const clampedL = leftSample < -1 ? -1 : leftSample > 1 ? 1 : leftSample;
    const clampedR = rightSample < -1 ? -1 : rightSample > 1 ? 1 : rightSample;

    this.leftSumSq += clampedL * clampedL;
    this.rightSumSq += clampedR * clampedR;

    const offset = this.writeIndex * STEREO_CHANNELS;
    this.frameBuffer[offset] = float32ToInt16(clampedL);
    this.frameBuffer[offset + 1] = float32ToInt16(clampedR);
    this.writeIndex += 1;

    if (this.writeIndex >= this.framesPerChunk) {
      const completedBuffer = this.frameBuffer;
      const rmsLeft = Math.sqrt(this.leftSumSq / this.framesPerChunk);
      const rmsRight = Math.sqrt(this.rightSumSq / this.framesPerChunk);

      // Allocate next buffer before emitting so transferred ownership never mutates state
      this.frameBuffer = new Int16Array(this.framesPerChunk * STEREO_CHANNELS);
      this.writeIndex = 0;
      this.leftSumSq = 0;
      this.rightSumSq = 0;

      emit({
        pcm: completedBuffer,
        rmsLeft,
        rmsRight,
        sampleFrames: this.framesPerChunk,
      });
    }
  }

  /**
   * Resets internal accumulator and buffer pointers without reallocating memory.
   */
  reset(): void {
    this.acc = 0;
    this.leftAcc = 0;
    this.rightAcc = 0;
    this.writeIndex = 0;
    this.leftSumSq = 0;
    this.rightSumSq = 0;
    this.upsamplePhase = 0;
    this.prevLeft = 0;
    this.prevRight = 0;
    this.frameBuffer.fill(0);
  }
}
