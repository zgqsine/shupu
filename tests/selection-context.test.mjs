import assert from 'node:assert/strict';
import test from 'node:test';
import { readSelection, oncePerRead, indexTokens, groupPicks } from '../dist/selection-context.js';

test('one synchronous UI pass shares results, not command execution or the next pass', () => {
  let runs = 0;
  const count = oncePerRead(() => ++runs);
  const empty = oncePerRead(() => { runs++; });
  readSelection(() => {
    assert.equal(count(), 1);
    readSelection(() => assert.equal(count(), 1));
    empty(); empty();
    assert.equal(runs, 2);
  });
  assert.equal(count(), 3);
  assert.equal(count(), 4);
  assert.throws(() => readSelection(() => { count(); throw new Error('draw'); }), /draw/);
  assert.equal(readSelection(count), 6);
});

test('a mixed selection keeps score order across type filters and classifies only once', () => {
  const picks = ['pitch','span','pitch','extension','span'].map((kind, index) => ({ kind, index }));
  let calls = 0;
  const groups = groupPicks(picks, p => { calls++; return p.kind; });
  assert.equal(groups.counts.get('pitch'), 2);
  assert.deepEqual(groups.filter(new Set(['span','pitch'])).map(p => p.index), [0,1,2,4]);
  assert.deepEqual(groups.filter(new Set(['*'])), picks);
  assert.deepEqual(groups.filter(new Set(['unknown'])), []);
  assert.equal(calls, picks.length);
});

test('simultaneous voices and rest fragments have unambiguous predecessors', () => {
  const note = { id:'r', lane:'A' };
  const a = [{ note, at:0 }, { note, at:480 }, { note:{ id:'a', lane:'A' }, at:960 }];
  const b = [{ note:{ id:'b', lane:'B' }, at:480 }];
  const index = indexTokens(new Map([['A',a],['B',b]]));
  assert.equal(index.byId.get('r').get(480), a[1]);
  assert.equal(index.byLane.get('B').get(480), b[0]);
  assert.equal(index.previous.get(a[1]), a[0]);
  assert.equal(index.previous.get(a[2]), a[1]);
  assert.equal(index.previous.has(b[0]), false);
});
