import test from 'node:test';
import assert from 'node:assert/strict';
import { WAV_HEADER_BYTES, encodeWavBytes } from '../src/audio/wav-encoder';
import { BYTES_PER_FRAME, STEREO_CHANNELS, TARGET_SAMPLE_RATE } from '../src/audio/pcm-codec';

function readAscii(bytes: Uint8Array, start: number, length: number): string {
  return String.fromCharCode(...bytes.slice(start, start + length));
}

test('encodeWavBytes writes a valid 44-byte RIFF/WAVE PCM16 stereo header', () => {
  // 2 frames of 6400 bytes each = 12800 bytes of PCM payload
  const frame1 = new Int16Array(BYTES_PER_FRAME / 2);
  const frame2 = new Int16Array(BYTES_PER_FRAME / 2);
  frame1[0] = 12345; // L0
  frame1[1] = -23456; // R0
  frame2[frame2.length - 2] = 777;
  frame2[frame2.length - 1] = -888;

  const wav = encodeWavBytes([frame1.buffer, frame2.buffer], TARGET_SAMPLE_RATE, STEREO_CHANNELS);

  const expectedDataSize = BYTES_PER_FRAME * 2;
  assert.equal(wav.byteLength, WAV_HEADER_BYTES + expectedDataSize);

  const view = new DataView(wav.buffer);

  // RIFF header
  assert.equal(readAscii(wav, 0, 4), 'RIFF');
  assert.equal(view.getUint32(4, true), 36 + expectedDataSize);
  assert.equal(readAscii(wav, 8, 4), 'WAVE');

  // fmt sub-chunk
  assert.equal(readAscii(wav, 12, 4), 'fmt ');
  assert.equal(view.getUint32(16, true), 16); // PCM chunk size
  assert.equal(view.getUint16(20, true), 1); // AudioFormat = 1 (PCM)
  assert.equal(view.getUint16(22, true), 2); // Channels = 2
  assert.equal(view.getUint32(24, true), 16000); // SampleRate = 16000 Hz
  assert.equal(view.getUint32(28, true), 64000); // ByteRate = 16000 * 2 * 2
  assert.equal(view.getUint16(32, true), 4); // BlockAlign = 2 * 2
  assert.equal(view.getUint16(34, true), 16); // BitsPerSample = 16

  // data sub-chunk
  assert.equal(readAscii(wav, 36, 4), 'data');
  assert.equal(view.getUint32(40, true), expectedDataSize);

  // Verify little-endian PCM payload samples immediately follow header
  assert.equal(view.getInt16(WAV_HEADER_BYTES, true), 12345);
  assert.equal(view.getInt16(WAV_HEADER_BYTES + 2, true), -23456);
  assert.equal(view.getInt16(wav.byteLength - 4, true), 777);
  assert.equal(view.getInt16(wav.byteLength - 2, true), -888);
});

test('encodeWavBytes handles 5-second (50-frame) recording buffer size accurately', () => {
  const frames: ArrayBuffer[] = [];
  for (let i = 0; i < 50; i++) {
    frames.push(new ArrayBuffer(BYTES_PER_FRAME));
  }

  const wav = encodeWavBytes(frames);
  assert.equal(wav.byteLength, 44 + 50 * 6400); // 320,044 bytes
});

test('encodeWavBytes throws on invalid sample rate or channel count', () => {
  assert.throws(() => encodeWavBytes([], 0, 2), /Invalid WAV sampleRate/);
  assert.throws(() => encodeWavBytes([], 16000, 0), /Invalid WAV channel count/);
});
