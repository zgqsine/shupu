import test from 'node:test';
import assert from 'node:assert/strict';
import { addSideLane, deleteTemporaryVoiceInterval, mergeTemporaryVoices, newScore, openScore, removeLanes, splitTemporaryVoices, writeNote } from '../dist/score.js';

const pitch = { degree: 1, octave: 4, alter: 0 };

test('cropping or splitting a temporary voice keeps a hairpin within its surviving lane', () => {
  const crop = (score, lane) => deleteTemporaryVoiceInterval(score, { lane, at: 192 }, 384);
  const split = (score, lane) => splitTemporaryVoices(score, { lane, at: 0 }, 192);
  for (const edit of [crop, split]) {
    const score = newScore();
    const side = addSideLane(score, 'S', 0, 384);
    writeNote(score, { lane: side.id, at: 0 }, [pitch], 96, 0);
    writeNote(score, { lane: side.id, at: 192 }, [pitch], 192, 0);
    const id = score.notes[0].id;
    score.spans.push({ kind: 'crescendo', from: id, to: id, fromAt: 0, toAt: 384 });

    edit(score, side.id);

    const loaded = openScore(JSON.stringify(score));
    assert.equal(loaded.lanes.find(lane => lane.id === side.id).end, 192);
    assert.equal(loaded.spans[0].toAt, 192);
  }
});

test('deleting a temporary voice removes its scoped tempo line', () => {
  const score = newScore();
  const side = addSideLane(score, 'S', 0, 384);
  score.tempoLines = [
    { id: 'side', lane: side.id, from: 0, to: 192, kind: 'rit.' },
    { id: 'main', lane: 'S', from: 192, to: 384, kind: 'accel.' }
  ];

  removeLanes(score, new Set([side.id]));
  assert.deepEqual(openScore(JSON.stringify(score)).tempoLines.map(line => line.id), ['main']);
});

test('deleting a whole hidden temporary voice removes its visibility entry and keeps the project loadable', () => {
  const score = newScore();
  const side = addSideLane(score, 'S', 0, 384);
  writeNote(score, { lane: side.id, at: 0 }, [pitch], 96, 0);
  score.measures[0].layout = { visibility: { [side.id]: 'hide' } };

  deleteTemporaryVoiceInterval(score, { lane: side.id, at: 0 }, 384);

  assert.equal(score.lanes.some(lane => lane.id === side.id), false);
  assert.deepEqual(score.measures[0].layout.visibility, {});
  assert.doesNotThrow(() => openScore(JSON.stringify(score)));
});

test('merging adjacent temporary voices removes the merged lane visibility and keeps the project loadable', () => {
  const score = newScore();
  addSideLane(score, 'S', 0, 192);
  const right = addSideLane(score, 'S', 192, 384);
  score.measures[0].layout = { visibility: { [right.id]: 'hide' } };

  mergeTemporaryVoices(score, 'S');

  assert.equal(score.lanes.some(lane => lane.id === right.id), false);
  assert.deepEqual(score.measures[0].layout.visibility, {});
  assert.doesNotThrow(() => openScore(JSON.stringify(score)));
});
