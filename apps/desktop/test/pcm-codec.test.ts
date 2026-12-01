import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BYTES_PER_FRAME,
  INTERLEAVED_SAMPLES_PER_FRAME,
  SAMPLES_PER_CHANNEL_PER_FRAME,
  StereoPcmFrameBuilder,
  TARGET_SAMPLE_RATE,
  float32ToInt16,
  type PcmFrameChunk,
} from '../src/audio/pcm-codec';

test('float32ToInt16 clamps out-of-range inputs and scales asymmetrically', () => {
  assert.equal(float32ToInt16(0), 0);
  assert.equal(float32ToInt16(1), 32767);
  assert.equal(float32ToInt16(-1), -32768);
  assert.equal(float32ToInt16(1.75), 32767);
  assert.equal(float32ToInt16(-2.5), -32768);
  assert.equal(float32ToInt16(0.5), 16384);
  assert.equal(float32ToInt16(-0.5), -16384);
});

test('StereoPcmFrameBuilder downsamples 48000 Hz to 16000 Hz in exact 6400-byte 100ms chunks', () => {
  const builder = new StereoPcmFrameBuilder(48000, TARGET_SAMPLE_RATE);
  const emitted: PcmFrameChunk[] = [];

  // Feed 1.0 second (48000 samples) in 128-sample Web Audio quanta (375 blocks)
  const blockSize = 128;
  const totalSamples = 48000;
  for (let offset = 0; offset < totalSamples; offset += blockSize) {
    const len = Math.min(blockSize, totalSamples - offset);
    const left = new Float32Array(len).fill(0.5);
    const right = new Float32Array(len).fill(-0.25);

    builder.pushPlanarBlock(left, right, (chunk) => {
      emitted.push(chunk);
    });
  }

  // 1.0s at 100ms/frame = exact 10 frames (64 KB/s)
  assert.equal(emitted.length, 10);

  for (const frame of emitted) {
    assert.equal(frame.sampleFrames, SAMPLES_PER_CHANNEL_PER_FRAME); // 1600
    assert.equal(frame.pcm.length, INTERLEAVED_SAMPLES_PER_FRAME); // 3200
    assert.equal(frame.pcm.byteLength, BYTES_PER_FRAME); // 6400 bytes
  }
});

test('StereoPcmFrameBuilder maintains zero drift for fractional 44100 Hz -> 16000 Hz ratio', () => {
  const builder = new StereoPcmFrameBuilder(44100, TARGET_SAMPLE_RATE);
  const emitted: PcmFrameChunk[] = [];

  // Feed 1.0 second at 44100 Hz in 128-sample blocks (last block shorter or pad to 44100)
  const blockSize = 128;
  const totalSamples = 44100;
  for (let offset = 0; offset < totalSamples; offset += blockSize) {
    const len = Math.min(blockSize, totalSamples - offset);
    const left = new Float32Array(len).fill(0.25);
    const right = new Float32Array(len).fill(0);

    builder.pushPlanarBlock(left, right, (chunk) => {
      emitted.push(chunk);
    });
  }

  // 44100 / 2.75625 = exact 16000 samples -> 10 frames of 1600 samples
  assert.equal(emitted.length, 10);
  const totalBytes = emitted.reduce((sum, f) => sum + f.pcm.byteLength, 0);
  assert.equal(totalBytes, 64000);
});

test('StereoPcmFrameBuilder preserves strict channel isolation in interleaved [L0, R0, L1, R1, ...]', () => {
  const builder = new StereoPcmFrameBuilder(48000, TARGET_SAMPLE_RATE);
  const emitted: PcmFrameChunk[] = [];

  // Feed 4800 samples (100ms at 48kHz) with Left = +0.5 and Right = 0.0
  const left = new Float32Array(4800).fill(0.5);
  const right = new Float32Array(4800).fill(0);

  builder.pushPlanarBlock(left, right, (chunk) => emitted.push(chunk));

  assert.equal(emitted.length, 1);
  const frame = emitted[0];

  for (let i = 0; i < frame.sampleFrames; i++) {
    const lSample = frame.pcm[i * 2];
    const rSample = frame.pcm[i * 2 + 1];
    assert.equal(lSample, 16384, `Left channel sample ${i} mismatch`);
    assert.equal(rSample, 0, `Right channel sample ${i} must stay silent (zero bleed)`);
  }

  assert.ok(Math.abs(frame.rmsLeft - 0.5) < 1e-6);
  assert.equal(frame.rmsRight, 0);
});

test('StereoPcmFrameBuilder preserves a 1000 Hz tone after downsampling 48000 Hz -> 16000 Hz', () => {
  const builder = new StereoPcmFrameBuilder(48000, TARGET_SAMPLE_RATE);
  const emitted: PcmFrameChunk[] = [];

  // Generate 100ms of 1000 Hz sine wave at 48000 Hz on Left, 500 Hz on Right
  const left = new Float32Array(4800);
  const right = new Float32Array(4800);
  for (let i = 0; i < 4800; i++) {
    const t = i / 48000;
    left[i] = 0.8 * Math.sin(2 * Math.PI * 1000 * t);
    right[i] = 0.8 * Math.sin(2 * Math.PI * 500 * t);
  }

  builder.pushPlanarBlock(left, right, (chunk) => emitted.push(chunk));
  assert.equal(emitted.length, 1);

  const pcm = emitted[0].pcm;
  // Count positive-going zero crossings in 100ms at 16kHz:
  // 1000 Hz in 0.1s = 100 cycles; 500 Hz in 0.1s = 50 cycles
  let leftCrossings = 0;
  let rightCrossings = 0;
  for (let i = 1; i < SAMPLES_PER_CHANNEL_PER_FRAME; i++) {
    const prevL = pcm[(i - 1) * 2];
    const currL = pcm[i * 2];
    if (prevL <= 0 && currL > 0) leftCrossings++;

    const prevR = pcm[(i - 1) * 2 + 1];
    const currR = pcm[i * 2 + 1];
    if (prevR <= 0 && currR > 0) rightCrossings++;
  }

  assert.ok(
    leftCrossings >= 99 && leftCrossings <= 101,
    `Expected ~100 cycles for 1kHz, got ${leftCrossings}`
  );
  assert.ok(
    rightCrossings >= 49 && rightCrossings <= 51,
    `Expected ~50 cycles for 500Hz, got ${rightCrossings}`
  );
});

test('StereoPcmFrameBuilder.reset() clears partial frame accumulation cleanly', () => {
  const builder = new StereoPcmFrameBuilder(48000, TARGET_SAMPLE_RATE);
  const emitted: PcmFrameChunk[] = [];

  // Push 50ms (2400 samples) -> half a frame, should not emit yet
  builder.pushPlanarBlock(
    new Float32Array(2400).fill(0.9),
    new Float32Array(2400).fill(-0.9),
    (c) => emitted.push(c)
  );
  assert.equal(emitted.length, 0);

  // Reset accumulator and push 100ms of silence
  builder.reset();
  builder.pushPlanarBlock(new Float32Array(4800).fill(0), new Float32Array(4800).fill(0), (c) =>
    emitted.push(c)
  );

  assert.equal(emitted.length, 1);
  assert.equal(emitted[0].rmsLeft, 0);
  assert.equal(emitted[0].rmsRight, 0);
});

test('StereoPcmFrameBuilder supports 1:1 passthrough and upsampling (< 16000 Hz)', () => {
  // 1:1 passthrough at 16000 Hz
  const passthrough = new StereoPcmFrameBuilder(16000, TARGET_SAMPLE_RATE);
  const passFrames = passthrough.pushPlanarBlock(
    new Float32Array(1600).fill(0.1),
    new Float32Array(1600).fill(-0.1)
  );
  assert.equal(passFrames.length, 1);
  assert.equal(passFrames[0].pcm.byteLength, BYTES_PER_FRAME);

  // Upsample from 8000 Hz -> 16000 Hz (100ms = 800 input samples -> 1600 output samples)
  const upsampler = new StereoPcmFrameBuilder(8000, TARGET_SAMPLE_RATE);
  const upFrames = upsampler.pushPlanarBlock(
    new Float32Array(800).fill(0.25),
    new Float32Array(800).fill(-0.25)
  );
  assert.equal(upFrames.length, 1);
  assert.equal(upFrames[0].pcm.byteLength, BYTES_PER_FRAME);
});
