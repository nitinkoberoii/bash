import React, { useState } from 'react';
import { PROJECT_NAME } from '@bash/shared';
import type { AudioPipelineHookResult } from '../hooks/useAudioPipeline';

export interface StatusBarProps {
  apiReady: boolean;
  isInteractive: boolean;
  audio: AudioPipelineHookResult;
}

interface ChannelMeterProps {
  label: string;
  tag: string;
  level: number;
  active: boolean;
}

const ChannelMeter: React.FC<ChannelMeterProps> = ({ label, tag, level, active }) => {
  const clamped = Math.max(0, Math.min(1, level));
  const percent = Math.round(clamped * 100);
  const barColor =
    clamped > 0.92
      ? 'bg-red-400'
      : clamped > 0.72
        ? 'bg-amber-400'
        : active
          ? 'bg-emerald-400'
          : 'bg-neutral-600';

  return (
    <div className="flex items-center gap-2 text-[10px]">
      <span className="w-16 shrink-0 font-mono text-neutral-300 flex items-center gap-1">
        <span className="text-neutral-500">{tag}</span>
        <span>{label}</span>
      </span>
      <div className="flex-1 h-1.5 rounded-full bg-white/5 border border-white/5 overflow-hidden">
        <div
          className={`h-full w-full origin-left rounded-full transition-transform duration-75 ${barColor}`}
          style={{ transform: `scaleX(${clamped})` }}
        />
      </div>
      <span className="w-7 text-right font-mono text-neutral-400 tabular-nums">{percent}%</span>
    </div>
  );
};

export const StatusBar: React.FC<StatusBarProps> = ({ apiReady, isInteractive, audio }) => {
  const [isAudioExpanded, setIsAudioExpanded] = useState(false);
  const isAudioActive = audio.status === 'active';
  const isAudioStarting = audio.status === 'starting';

  return (
    <div className="flex flex-col gap-2 select-none">
      {/* Top Status Strip */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <span
            className={`w-2 h-2 rounded-full ${
              apiReady ? (isInteractive ? 'bg-neutral-200' : 'bg-emerald-400') : 'bg-amber-400'
            } animate-pulse`}
          />
          <span className="text-[11px] font-semibold tracking-wide uppercase text-neutral-300">
            {PROJECT_NAME}
          </span>

          {/* Collapsible Audio Diagnostics Toggle */}
          <button
            type="button"
            onClick={() => setIsAudioExpanded((prev) => !prev)}
            style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
            title="Toggle Dual-Channel Audio Meters"
            className={`ml-1 inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded border transition-colors ${
              isAudioActive
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/25'
                : 'bg-[#202020] text-neutral-300 border-white/10 hover:border-white/25 hover:text-white'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                isAudioActive
                  ? 'bg-emerald-400 animate-pulse'
                  : audio.status === 'error'
                    ? 'bg-red-400'
                    : 'bg-neutral-500'
              }`}
            />
            <span>{isAudioActive ? 'AUDIO LIVE' : 'AUDIO'}</span>
            <span className="text-[9px] text-neutral-400">{isAudioExpanded ? '▲' : '▼'}</span>
          </button>
        </div>

        <div
          className="flex items-center gap-1.5"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          {isInteractive ? (
            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-white/10 text-neutral-100 border border-white/20 animate-pulse">
              INTERACTIVE (Draggable)
            </span>
          ) : (
            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/25">
              LOCKED (Click-Through)
            </span>
          )}
          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-[#202020] text-neutral-300 border border-white/10">
            STEALTH
          </span>
        </div>
      </div>

      {/* Collapsible Dual-Channel Audio Meter & Dev .wav Loopback Verifier */}
      {isAudioExpanded && (
        <div
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          className="bg-[#121212]/90 border border-white/10 rounded-lg p-2 flex flex-col gap-1.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] text-neutral-400 font-mono">
              16kHz Stereo PCM16{' '}
              {isAudioActive && audio.lastFrameBytes > 0 ? `• ${audio.lastFrameBytes}B/100ms` : ''}
            </span>
            <button
              type="button"
              disabled={isAudioStarting}
              onClick={() => {
                if (isAudioActive) {
                  void audio.stopAudio();
                } else {
                  void audio.startAudio();
                }
              }}
              className={`text-[10px] font-medium px-2 py-0.5 rounded border transition-colors ${
                isAudioActive
                  ? 'bg-red-500/15 text-red-300 border-red-500/30 hover:bg-red-500/25'
                  : 'bg-white/10 text-neutral-100 border-white/15 hover:bg-white/20'
              } disabled:opacity-50`}
            >
              {isAudioStarting ? 'Starting...' : isAudioActive ? 'Stop Capture' : 'Start Capture'}
            </button>
          </div>

          <ChannelMeter label="SYS" tag="CH0" level={audio.levelLeft} active={isAudioActive} />
          <ChannelMeter label="MIC" tag="CH1" level={audio.levelRight} active={isAudioActive} />

          {audio.errorMessage && (
            <div className="text-[10px] text-red-300 bg-red-500/10 border border-red-500/20 rounded px-2 py-1">
              {audio.errorMessage}
            </div>
          )}

          {/* Dev-Only 5s .wav Loopback Verifier */}
          {audio.isDevMode && (
            <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/5">
              <button
                type="button"
                disabled={audio.isRecordingWav || isAudioStarting}
                onClick={() => void audio.startWavTest()}
                className="text-[10px] font-medium px-2 py-0.5 rounded bg-[#222222] text-neutral-200 border border-white/10 hover:border-white/25 hover:text-white disabled:opacity-50"
              >
                {audio.isRecordingWav
                  ? `Recording ${(audio.wavProgress * 5).toFixed(1)}s / 5.0s...`
                  : 'Record 5s .wav Test'}
              </button>

              {audio.wavUrl && !audio.isRecordingWav && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={audio.togglePlayWav}
                    className="text-[10px] font-medium px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/25"
                  >
                    {audio.isPlayingWav ? 'Stop Playback' : 'Play .wav'}
                  </button>
                  <a
                    href={audio.wavUrl}
                    download="bash-loopback-test.wav"
                    className="text-[10px] font-medium px-2 py-0.5 rounded bg-white/10 text-neutral-200 border border-white/15 hover:bg-white/20"
                  >
                    Save .wav
                  </a>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default StatusBar;
