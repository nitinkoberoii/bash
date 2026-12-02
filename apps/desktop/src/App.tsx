import React, { useState, useEffect, useRef } from 'react';
import { OverlayHUD } from './components/OverlayHUD';
import { useAudioPipeline } from './hooks/useAudioPipeline';
import { useSessionWS } from './hooks/useSessionWS';

export const App: React.FC = () => {
  const [apiReady, setApiReady] = useState(false);
  const [isInteractive, setIsInteractive] = useState(false);
  const [feedbackToast, setFeedbackToast] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const sessionWS = useSessionWS();
  const audio = useAudioPipeline({
    onPcmFrame: (frame) => {
      sessionWS.sendAudioFrame(frame.buffer);
    },
  });

  const showToast = (message: string): void => {
    if (toastTimerRef.current !== null) {
      clearTimeout(toastTimerRef.current);
    }
    setFeedbackToast(message);
    toastTimerRef.current = setTimeout(() => {
      setFeedbackToast(null);
      toastTimerRef.current = null;
    }, 2500);
  };

  // Connect WS gateway when dual-channel audio capture becomes active; disconnect when stopped
  useEffect(() => {
    if (audio.status === 'active') {
      sessionWS.connect();
    } else if (audio.status === 'idle' || audio.status === 'error') {
      sessionWS.disconnect();
    }
  }, [audio.status, sessionWS.connect, sessionWS.disconnect]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.bashAPI) return;
    setApiReady(true);

    const unsubInteractive = window.bashAPI.onInteractiveToggle((interactive) => {
      setIsInteractive(interactive);
    });

    const unsubTrigger = window.bashAPI.onManualTrigger(() => {
      sessionWS.triggerHint();
      showToast('⚡ Manual Hint Triggered (Ctrl+Shift+Space)');
    });

    const unsubClear = window.bashAPI.onClearContext(() => {
      sessionWS.clearContext();
      showToast('🧹 Conversation Context Flushed (Ctrl+Shift+X)');
    });

    return () => {
      unsubInteractive();
      unsubTrigger();
      unsubClear();
      if (toastTimerRef.current !== null) {
        clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
    };
  }, [sessionWS.triggerHint, sessionWS.clearContext]);

  return (
    <OverlayHUD
      apiReady={apiReady}
      isInteractive={isInteractive}
      feedbackToast={feedbackToast}
      audio={audio}
      sessionWS={sessionWS}
    />
  );
};

export default App;
