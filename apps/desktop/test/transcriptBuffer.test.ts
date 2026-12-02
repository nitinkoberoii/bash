import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyTranscriptDelta,
  createEmptyTranscriptBuffer,
  getVisibleTranscriptEntries,
} from '../src/ws/transcriptBuffer';

test('applyTranscriptDelta updates interim in place per speaker and promotes on isFinal', () => {
  let state = createEmptyTranscriptBuffer();

  // Interviewer interim updates in place without duplicating rows
  state = applyTranscriptDelta(state, {
    speaker: 'interviewer',
    text: 'How do you',
    isFinal: false,
    timestamp: 100,
  });
  state = applyTranscriptDelta(state, {
    speaker: 'interviewer',
    text: 'How do you shard',
    isFinal: false,
    timestamp: 200,
  });

  let visible = getVisibleTranscriptEntries(state);
  assert.equal(visible.length, 1);
  assert.equal(visible[0]?.speaker, 'interviewer');
  assert.equal(visible[0]?.isFinal, false);
  assert.equal(visible[0]?.text, 'How do you shard');

  // Overlapping candidate interim stays independent of interviewer interim
  state = applyTranscriptDelta(state, {
    speaker: 'candidate',
    text: 'Consistent hashing',
    isFinal: false,
    timestamp: 250,
  });

  visible = getVisibleTranscriptEntries(state);
  assert.equal(visible.length, 2);
  assert.equal(visible[0]?.speaker, 'interviewer');
  assert.equal(visible[1]?.speaker, 'candidate');

  // Interviewer finalizes -> promotes to finalized and clears only interviewer interim
  state = applyTranscriptDelta(state, {
    speaker: 'interviewer',
    text: 'How do you shard a database?',
    isFinal: true,
    timestamp: 300,
  });

  visible = getVisibleTranscriptEntries(state);
  assert.equal(visible.length, 2);
  assert.equal(visible[0]?.isFinal, true);
  assert.equal(visible[0]?.text, 'How do you shard a database?');
  assert.equal(visible[1]?.speaker, 'candidate');
  assert.equal(visible[1]?.isFinal, false);
});

test('applyTranscriptDelta enforces maxEntries rolling cap and ignores blanks', () => {
  let state = createEmptyTranscriptBuffer();

  state = applyTranscriptDelta(
    state,
    { speaker: 'interviewer', text: '   ', isFinal: true, timestamp: 50 },
    3
  );
  assert.equal(state.finalized.length, 0);

  for (let i = 1; i <= 5; i += 1) {
    state = applyTranscriptDelta(
      state,
      { speaker: 'interviewer', text: `Question ${i}`, isFinal: true, timestamp: i * 100 },
      3
    );
  }

  assert.equal(state.finalized.length, 3);
  assert.deepEqual(
    state.finalized.map((e) => e.text),
    ['Question 3', 'Question 4', 'Question 5']
  );
});
