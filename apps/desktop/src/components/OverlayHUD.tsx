import React, { useEffect, useRef, useState } from 'react';
import { APP_METADATA } from '@bash/shared';
import { StatusBar } from './StatusBar';
import type { AudioPipelineHookResult } from '../hooks/useAudioPipeline';
import type { SessionWSHookResult } from '../hooks/useSessionWS';

export interface OverlayHUDProps {
  apiReady: boolean;
  isInteractive: boolean;
  feedbackToast: string | null;
  audio: AudioPipelineHookResult;
  sessionWS: SessionWSHookResult;
}

export const OverlayHUD: React.FC<OverlayHUDProps> = ({
  apiReady,
  isInteractive,
  feedbackToast,
  audio,
  sessionWS,
}) => {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const transcriptScrollRef = useRef<HTMLDivElement | null>(null);
  const [isTranscriptOpen, setIsTranscriptOpen] = useState(false);

  useEffect(() => {
    const cardEl = cardRef.current;
    if (!cardEl || typeof window === 'undefined' || !window.bashAPI?.setOverlayHeight) {
      return;
    }

    const syncWindowHeight = (): void => {
      // Card height + outer container p-2 (16px)
      const desiredHeight = Math.ceil(cardEl.getBoundingClientRect().height) + 16;
      void window.bashAPI.setOverlayHeight(desiredHeight);
    };

    syncWindowHeight();
    const observer = new ResizeObserver(() => {
      syncWindowHeight();
    });
    observer.observe(cardEl);

    return () => {
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!isTranscriptOpen) {
      return;
    }
    const container = transcriptScrollRef.current;
    if (container) {
      container.scrollTop = container.scrollHeight;
    }
  }, [isTranscriptOpen, sessionWS.transcripts]);

  return (
    <div className="w-full h-full p-2 flex flex-col justify-start items-center bg-transparent">
      {/* Floating HUD Card: Transparent Dark IDE Theme (#181818 with backdrop blur) */}
      <div
        ref={cardRef}
        className={`w-full bg-[#181818]/90 border ${
          isInteractive ? 'border-neutral-500/80 shadow-white/5' : 'border-white/10 shadow-black/60'
        } rounded-xl p-3.5 shadow-2xl backdrop-blur-md text-neutral-100 flex flex-col gap-2.5 transition-colors duration-200`}
      >
        {/* Top Header & Drag Handle Region */}
        <div
          style={
            isInteractive
              ? ({
                  WebkitAppRegion: 'drag',
                  cursor: 'grab',
                } as React.CSSProperties)
              : undefined
          }
        >
          <StatusBar
            apiReady={apiReady}
            isInteractive={isInteractive}
            audio={audio}
            sessionWS={sessionWS}
          />
        </div>

        {/* Transient Hotkey Feedback Banner */}
        {feedbackToast && (
          <div className="bg-[#242424] border border-white/15 text-neutral-200 text-[11px] px-2.5 py-1 rounded-md text-center font-medium animate-fadeIn">
            {feedbackToast}
          </div>
        )}

        {/* Gateway / STT Error Banner */}
        {sessionWS.lastError && (
          <div className="bg-red-500/10 border border-red-500/25 text-red-300 text-[10px] px-2.5 py-1 rounded-md font-mono">
            [{sessionWS.lastError.code}] {sessionWS.lastError.message}
          </div>
        )}

        {/* Scan-Optimized Technical Hint Body */}
        <div className="bg-[#121212]/85 border border-white/5 rounded-lg p-2.5 text-xs flex flex-col gap-1.5 select-none">
          <div className="text-[11px] text-neutral-400 font-medium flex items-center justify-between">
            <span className="flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
              <span>Topic: Distributed System Design</span>
            </span>
            <span className="text-[10px] text-neutral-500 font-mono">Live Session</span>
          </div>

          <ul className="space-y-1.5 text-neutral-200 text-[11px] list-disc list-inside">
            <li>
              <strong className="text-white font-medium">Approach:</strong> Partition with
              consistent hashing rings (Murmur3 / Ketama) to minimize rebalancing keys on scale-out.
            </li>
            <li>
              <strong className="text-white font-medium">Concurrency:</strong> Atomic CAS
              fixed-window rate limiter guarding upstream LLM tokens under high concurrent bursts.
            </li>
            <li>
              <strong className="text-white font-medium">Complexity:</strong> $O(1)$ amortized
              lookup with virtual vnodes ($V = 256$) mitigating hotspot skew.
            </li>
            <li>
              <strong className="text-white font-medium">Edge Cases:</strong> Split-brain network
              partitions resolved via quorum consensus ($W + R &gt; N$).
            </li>
          </ul>
        </div>

        {/* Toggleable Live Transcript Ticker Drawer */}
        <div
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          className="bg-[#121212]/85 border border-white/5 rounded-lg px-2.5 py-1.5 flex flex-col gap-1.5 select-none"
        >
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setIsTranscriptOpen((prev) => !prev)}
              className="flex items-center gap-1.5 text-[10px] font-medium text-neutral-300 hover:text-white transition-colors"
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  sessionWS.status === 'live'
                    ? 'bg-emerald-400 animate-pulse'
                    : sessionWS.status === 'paused'
                      ? 'bg-amber-400'
                      : 'bg-neutral-500'
                }`}
              />
              <span>Live Transcript</span>
              <span className="font-mono text-neutral-500">({sessionWS.transcripts.length})</span>
              <span className="text-[9px] text-neutral-500">{isTranscriptOpen ? '▲' : '▼'}</span>
            </button>

            {isTranscriptOpen && sessionWS.transcripts.length > 0 && (
              <button
                type="button"
                onClick={sessionWS.clearTranscripts}
                className="text-[10px] text-neutral-400 hover:text-neutral-200 px-1.5 py-0.5 rounded bg-white/5 hover:bg-white/10 transition-colors"
              >
                Clear
              </button>
            )}
          </div>

          {isTranscriptOpen && (
            <div
              ref={transcriptScrollRef}
              className="max-h-32 overflow-y-auto flex flex-col gap-1 pr-1 border-t border-white/5 pt-1.5"
            >
              {sessionWS.transcripts.length === 0 ? (
                <div className="text-[10px] text-neutral-500 italic py-1">
                  {sessionWS.status === 'live'
                    ? 'Listening for speech on CH0 (SYS) & CH1 (MIC)...'
                    : sessionWS.status === 'paused'
                      ? 'Audio paused — resume capture to continue transcribing.'
                      : 'Start capture in AUDIO to stream live transcripts.'}
                </div>
              ) : (
                sessionWS.transcripts.map((entry) => {
                  const isInterviewer = entry.speaker === 'interviewer';
                  return (
                    <div
                      key={entry.id}
                      className="flex items-start gap-1.5 text-[11px] leading-snug"
                    >
                      <span
                        className={`shrink-0 mt-0.5 px-1 py-px rounded text-[9px] font-mono font-semibold border ${
                          isInterviewer
                            ? 'bg-sky-500/15 text-sky-300 border-sky-500/25'
                            : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/25'
                        }`}
                      >
                        {isInterviewer ? 'INT' : 'YOU'}
                      </span>
                      <span
                        className={entry.isFinal ? 'text-neutral-100' : 'text-neutral-400 italic'}
                      >
                        {entry.text}
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* Footer Bar: Hotkey Help & Platform Telemetry */}
        <div className="flex items-center justify-between text-[10px] text-neutral-400 pt-0.5 border-t border-white/5 select-none">
          <span className="truncate max-w-[280px]">
            {isInteractive
              ? 'Press Ctrl+Shift+I to lock (click-through)'
              : 'Ctrl+Shift+I: unlock/drag • Ctrl+Shift+H: hide'}
          </span>
          <span className="font-mono text-neutral-500">
            v{APP_METADATA.version} • {apiReady ? 'IPC OK' : 'IPC Wait'}
          </span>
        </div>
      </div>
    </div>
  );
};

export default OverlayHUD;
