import { STEREO_CHANNELS, TARGET_SAMPLE_RATE } from './pcm-codec';

export const WAV_HEADER_BYTES = 44;
export const BITS_PER_SAMPLE = 16;

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

/**
 * Encodes raw interleaved Int16 PCM buffers into a valid RIFF/WAVE binary byte array
 * with a standard 44-byte PCM header.
 *
 * Defaults to 16000 Hz, 2 channels (stereo), 16-bit signed little-endian PCM.
 */
export function encodeWavBytes(
  pcmBuffers: readonly ArrayBuffer[],
  sampleRate: number = TARGET_SAMPLE_RATE,
  channels: number = STEREO_CHANNELS
): Uint8Array {
  if (!Number.isInteger(sampleRate) || sampleRate <= 0) {
    throw new Error(`Invalid WAV sampleRate: ${sampleRate}`);
  }
  if (!Number.isInteger(channels) || channels <= 0) {
    throw new Error(`Invalid WAV channel count: ${channels}`);
  }

  let dataByteLength = 0;
  for (const buf of pcmBuffers) {
    dataByteLength += buf.byteLength;
  }

  const totalBytes = WAV_HEADER_BYTES + dataByteLength;
  const wavBytes = new Uint8Array(totalBytes);
  const view = new DataView(wavBytes.buffer);

  const bytesPerSample = BITS_PER_SAMPLE / 8;
  const blockAlign = channels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;

  // RIFF chunk descriptor
  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeAscii(view, 8, 'WAVE');

  // fmt sub-chunk
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM sub-chunk size
  view.setUint16(20, 1, true); // AudioFormat: 1 = Linear PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, BITS_PER_SAMPLE, true);

  // data sub-chunk
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataByteLength, true);

  // Copy raw PCM frames immediately after the 44-byte header
  let writeOffset = WAV_HEADER_BYTES;
  for (const buf of pcmBuffers) {
    wavBytes.set(new Uint8Array(buf), writeOffset);
    writeOffset += buf.byteLength;
  }

  return wavBytes;
}

/**
 * Wraps raw interleaved Int16 PCM buffers into an `audio/wav` Blob suitable for
 * local HTML5 `<audio>` playback or `<a download>` file saving.
 */
export function createWavBlob(
  pcmBuffers: readonly ArrayBuffer[],
  sampleRate: number = TARGET_SAMPLE_RATE,
  channels: number = STEREO_CHANNELS
): Blob {
  const wavBytes = encodeWavBytes(pcmBuffers, sampleRate, channels);
  // Copy into a fresh ArrayBuffer so Blob receives a strict ArrayBuffer (not ArrayBufferLike)
  const copy = new Uint8Array(wavBytes.byteLength);
  copy.set(wavBytes);
  return new Blob([copy.buffer], { type: 'audio/wav' });
}
