import type { SpeakerRole, TranscriptDeltaPayload } from '@bash/shared';

export const MAX_FINALIZED_TRANSCRIPTS = 50;

export interface TranscriptEntry {
  id: string;
  speaker: SpeakerRole;
  text: string;
  isFinal: boolean;
  timestamp: number;
}

export interface TranscriptBufferState {
  finalized: TranscriptEntry[];
  interimBySpeaker: Partial<Record<SpeakerRole, TranscriptEntry>>;
  nextSeq: number;
}

export function createEmptyTranscriptBuffer(): TranscriptBufferState {
  return {
    finalized: [],
    interimBySpeaker: {},
    nextSeq: 1,
  };
}

/**
 * Apply an incoming server TRANSCRIPT_DELTA into an immutable rolling transcript buffer.
 * - Interim deltas (`isFinal === false`) replace the active interim line for that speaker only.
 * - Final deltas (`isFinal === true`) clear that speaker's interim line and append to `finalized`,
 *   bounded to MAX_FINALIZED_TRANSCRIPTS to keep HUD memory & DOM size constant.
 */
export function applyTranscriptDelta(
  state: TranscriptBufferState,
  delta: TranscriptDeltaPayload,
  maxEntries = MAX_FINALIZED_TRANSCRIPTS
): TranscriptBufferState {
  const trimmed = delta.text.trim();
  if (trimmed.length === 0) {
    return state;
  }

  if (!delta.isFinal) {
    const existingInterim = state.interimBySpeaker[delta.speaker];
    const id = existingInterim ? existingInterim.id : `interim_${delta.speaker}_${state.nextSeq}`;
    const nextSeq = existingInterim ? state.nextSeq : state.nextSeq + 1;

    return {
      finalized: state.finalized,
      interimBySpeaker: {
        ...state.interimBySpeaker,
        [delta.speaker]: {
          id,
          speaker: delta.speaker,
          text: trimmed,
          isFinal: false,
          timestamp: delta.timestamp,
        },
      },
      nextSeq,
    };
  }

  const nextInterim = { ...state.interimBySpeaker };
  delete nextInterim[delta.speaker];

  const finalizedEntry: TranscriptEntry = {
    id: `final_${state.nextSeq}`,
    speaker: delta.speaker,
    text: trimmed,
    isFinal: true,
    timestamp: delta.timestamp,
  };

  const combined = [...state.finalized, finalizedEntry];
  const bounded =
    combined.length > maxEntries ? combined.slice(combined.length - maxEntries) : combined;

  return {
    finalized: bounded,
    interimBySpeaker: nextInterim,
    nextSeq: state.nextSeq + 1,
  };
}

/**
 * Flatten finalized and active interim entries in chronological display order
 * (finalized utterances followed by active interim lines sorted by timestamp).
 */
export function getVisibleTranscriptEntries(state: TranscriptBufferState): TranscriptEntry[] {
  const interims = Object.values(state.interimBySpeaker).filter(
    (entry): entry is TranscriptEntry => entry !== undefined
  );
  interims.sort((a, b) => a.timestamp - b.timestamp);
  return [...state.finalized, ...interims];
}
