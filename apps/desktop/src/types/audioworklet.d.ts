/**
 * Minimal strict TypeScript declarations for the Web Audio API AudioWorkletGlobalScope.
 * Prevents the need for `any` inside AudioWorkletProcessor modules while keeping
 * standard DOM libs active for the rest of the Renderer workspace.
 */

declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor(options?: AudioWorkletNodeOptions);
  process(
    inputs: Float32Array[][],
    outputs: Float32Array[][],
    parameters: Record<string, Float32Array>
  ): boolean;
}

declare function registerProcessor(
  name: string,
  processorCtor: new (options?: AudioWorkletNodeOptions) => AudioWorkletProcessor
): void;

declare const sampleRate: number;
declare const currentFrame: number;
declare const currentTime: number;
