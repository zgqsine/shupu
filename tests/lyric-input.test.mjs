import test from 'node:test';
import assert from 'node:assert/strict';
import { appearanceKey, engrave } from '../dist/engrave.js';
import { distributePastedLyrics, insertLyrics, lyricGroups, lyricStops } from '../dist/lyric-input.js';
import { notation } from '../dist/notation.js';
import { newScore, openScore, setSpanEnd, setSpanTime, writeNote } from '../dist/score.js';

const pitch = degree => ({ degree, octave: 4, alter: 0 });
test('a sung hyphen is a separate mark at the midpoint after moving a syllable', () => {
  const score = newScore();
  for (const at of [0, 96]) writeNote(score, { lane: 'S', at }, [pitch(1)], 96, 0);
  score.notes[0].verses = [{ number: 1, text: 'la', syllabicNext: true }];
  score.notes[1].verses = [{ number: 1, text: 'la' }];
  const right = appearanceKey({ kind: 'mark', id: score.notes[1].id, field: 'lyric', verse: 1 });
  score.appearance = { [right]: { placement: { x: 6 } } };
  const html = engrave(score, { lane: 'S', at: 0 }, null).pages;
  const words = [...html.matchAll(/<text x="([^"]+)"[^>]*class="lyric">la<\/text>/g)].map(match => +match[1]);
  const dash = +html.match(/<text x="([^"]+)"[^>]*class="lyric lyric-hyphen">-<\/text>/)[1];
  assert.equal(words.length, 2);
  assert.ok(Math.abs(dash - (words[0] + words[1] + 6) / 2) < 1e-6);
});
function demo() {
  const score = newScore();
  for (const at of [0, 96, 192, 288, 384]) writeNote(score, { lane: 'S', at }, at === 288 ? [] : [pitch(at === 384 ? 6 : 5)], 96, 0);
  const [first, middle, last] = score.notes;
  score.spans.push(
    { kind: 'tie', from: first.id, to: middle.id, pitch: 0, targetPitch: 0 },
    { kind: 'tie', from: middle.id, to: last.id, pitch: 0, targetPitch: 0 }
  );
  return score;
}

test('a whole tie chain expands and contracts for the active verse, never counting rests', () => {
  const score = demo();
  const prepared = notation(score);
  const tokens = prepared.byLane.get('S');
  const groups = lyricGroups(score, prepared, 'S');
  assert.deepEqual(groups[0].sources, [0, 1]);
  const words = new Map([[0, '啊']]);
  assert.deepEqual(lyricStops(tokens, groups, words), [0, 384]);
  assert.deepEqual(lyricStops(tokens, groups, words, 192), [0, 96, 192, 384]);
  words.set(192, '哦');
  assert.deepEqual(lyricStops(tokens, groups, words), [0, 96, 192, 384]);
  words.delete(192);
  assert.deepEqual(lyricStops(tokens, groups, words), [0, 384]);
});

test('an automatic slur and a forced first-only tie apply independently', () => {
  const score = demo();
  score.spans[0].lyricFlow = score.spans[1].lyricFlow = 'first';
  score.spans.push({ kind: 'slur', from: score.notes[0].id, to: score.notes[4].id });
  const prepared = notation(score);
  const tokens = prepared.byLane.get('S');
  const groups = lyricGroups(score, prepared, 'S');
  const words = new Map([[192, '字']]);
  assert.deepEqual(lyricStops(tokens, groups, words), [0, 384]);
  assert.deepEqual(lyricStops(tokens, groups, words, 192), [0, 192, 384]);
  assert.deepEqual(lyricStops(tokens, groups, words, 96), [0, 96, 384]);
  assert.equal(words.get(192), '字');
});

test('Chinese advances, initial punctuation appends to the previous word without moving the caret, and Tab pins it', () => {
  const words = new Map();
  const caret = { at: 0, offset: 0 };
  const next = at => [0, 96, 384].find(item => item > at);
  insertLyrics('你好！', words, caret, false, next);
  assert.deepEqual([...words], [[0, '你'], [96, '好！']]);
  assert.deepEqual(caret, { at: 384, offset: 0 });
  insertLyrics(',?', words, caret, false, next);
  assert.equal(words.get(96), '好！,?');
  assert.deepEqual(caret, { at: 384, offset: 0 });
  Object.assign(caret, { at: 96, offset: words.get(96).length });
  insertLyrics('世界, x', words, caret, true, next);
  assert.equal(words.get(96), '好！,?世界,x');
  insertLyrics(' hello.', words, caret, false, next);
  assert.equal(words.get(384), 'hello.');
});

test('plain lyric paste ignores Chinese whitespace, separates English once, and stops at capacity', () => {
  const run = (text, slots = 8) => {
    const words = new Map(), joins = new Set();
    const extra = distributePastedLyrics(text, words, joins, { at: 0, offset: 0 }, false, at => at + 1 < slots ? at + 1 : undefined);
    return [[...words.values()], [...joins], extra];
  };
  assert.deepEqual(run('  我　\r\n 爱\t你'), [['我', '爱', '你'], [], false]);
  assert.deepEqual(run('Hel-lo   世\n界  again'), [['Hel', 'lo', '世', '界', 'again'], [0], false]);
  assert.deepEqual(run('我爱！北京', 2), [['我', '爱！'], [], true]);
  assert.deepEqual(run('one   two', 1), [['one'], [], true]);
});

test('an empty verse being edited appears below all preceding rows at the same beat', () => {
  const score = demo();
  const cursor = { at: 0, lane: 'S' };
  const anchor = verse => engrave(score, cursor, null, null, false, notation(score),
    { ...cursor, verse, rows: [1, 2, 3] }).pages.match(/class="lyric-anchor" cx="([^"]+)" cy="([^"]+)"/)?.slice(1).map(Number);
  const first = anchor(1);
  const last = anchor(3);
  assert.equal(last[0], first[0]);
  assert.equal(last[1] - first[1], 34);
});

test('a gradual dynamic endpoint can land inside a rest and round-trip', () => {
  const score = demo();
  score.spans.push({ kind: 'crescendo', from: score.notes[0].id, to: score.notes[4].id });
  setSpanTime(score, 2, 'to', 312);
  assert.equal(openScore(JSON.stringify(score)).spans[2].toAt, 312);
  assert.throws(() => setSpanTime(score, 2, 'from', 350));
  assert.throws(() => setSpanEnd(score, 0, 'to', score.notes[4], 0), /同音线/);
});

test('cross-page lines expose only their two real handles and an empty rest has an inline lyric anchor', () => {
  const score = demo();
  score.measures[1].system = 'page';
  score.spans.push({ kind: 'slur', from: score.notes[0].id, to: score.notes[4].id });
  const result = engrave(score, { at: 288, lane: 'S' }, null, { kind: 'span', index: 2 },
    false, notation(score), { lane: 'S', at: 288, verse: 2 });
  const [first, second] = result.pages.split('</svg>');
  assert.match(first, /data-endpoint="from"/);
  assert.doesNotMatch(first, /data-endpoint="to"/);
  assert.match(second, /data-endpoint="to"/);
  assert.doesNotMatch(second, /data-endpoint="from"/);
  assert.match(first, /class="lyric-anchor"/);
});

import { lyricUnits, subdivision } from '../dist/lyric-rhythm.js';
import { exportMusicXML } from '../dist/musicxml-export.js';

test('placeholder and X receive lyrics and keep them when pitched', () => {
  const score = demo();
  score.spans = [];
  for (const [i, kind] of ['placeholder','unpitched'].entries()) {
    score.notes[i].pitches = [];
    score.notes[i][kind] = true;
    score.notes[i].verses = [{number:1,text:'风雨',rhythm:{weights:[3,1]}}];
  }
  const tokens = notation(score).byLane.get('S');
  assert.deepEqual(lyricStops(tokens, [], new Map()), [0,96,192,384]);
  for (const at of [0,96]) writeNote(score,{lane:'S',at},[pitch(4)],96,0);
  const saved = openScore(JSON.stringify(score));
  for (const n of saved.notes.slice(0,2)) assert.deepEqual(n.verses[0].rhythm.weights,[3,1]);
  const svg = engrave(saved,{lane:'S',at:0},null).pages;
  assert.equal((svg.match(/class="lyric-dot"/g)??[]).length,2);
  assert.equal((svg.match(/class="lyric-beam"/g)??[]).length,6);
  const exported = exportMusicXML(saved);
  assert.match(exported.xml,/风雨/);
  assert.ok(exported.warnings.some(w=>w.includes('一音多字')));
  saved.notes[0].verses[0].rhythm.weights[1] = -1;
  assert.throws(()=>openScore(JSON.stringify(saved)));
});

test('relative subdivisions preserve punctuation and do not imply an absolute note length', () => {
  assert.deepEqual(lyricUnits('“风雨。”'),['“风','雨。”']);
  assert.deepEqual(subdivision([3,1]).parts,[{depth:1,dotted:true},{depth:2,dotted:false}]);
  assert.deepEqual(subdivision([1,1,2]).parts.map(p=>p.depth),[2,2,1]);
  assert.equal(subdivision([1,1,1]).label,'3');
  assert.equal(subdivision([2,3]).label,'2:3');
});

test('auto flow follows only the current verse and a manual first-only exception is local', () => {
  const score = demo();
  score.spans=[{kind:'slur',from:score.notes[0].id,to:score.notes[2].id}];
  score.notes[0].pitches=[];
  score.notes[0].placeholder=true;
  const layout=notation(score), tokens=layout.byLane.get('S');
  const groups=lyricGroups(score,layout,'S');
  assert.deepEqual(lyricStops(tokens,groups,new Map()),[0,384]);
  assert.deepEqual(lyricStops(tokens,groups,new Map([[96,'中']])),[0,96,192,384]);
  assert.deepEqual(lyricStops(tokens,groups,new Map(),96),[0,96,192,384]);
  groups[0].flow='first';
  assert.deepEqual(lyricStops(tokens,groups,new Map(),96),[0,96,384]);
  assert.deepEqual(lyricStops(tokens,groups,new Map()),[0,384]);
});

test('ordinary and subdivided lyrics align the first, middle or last text position without counting outside punctuation', () => {
  const score = demo(), cursor = {lane:'S',at:0};
  const row = {number:1, text:'“风雨。'};
  score.notes[0].verses=[row];
  const render = align => {
    row.align=align;
    const saved=openScore(JSON.stringify(score));
    assert.equal(saved.notes[0].verses[0].align,align);
    const svg=engrave(saved,cursor,null).pages;
    const digit=Number(svg.match(/<text x="([^"]+)"[^>]*class="digit">5/)[1]);
    return [...svg.matchAll(/<text x="([^"]+)"[^>]*class="lyric">/g)].map(m=>Number(m[1])-digit);
  };
  const [first]=render('first'), [middle]=render('center'), [last]=render('last');
  assert.ok(first>middle && middle>last);
  assert.ok(Math.abs(first+last-2*middle)<.001);
  row.rhythm={weights:[1,1]};
  const a=render('first'), b=render('center'), c=render('last');
  assert.ok(a[0]>b[0] && b[0]>c[0]);
  assert.ok(Math.abs(a[0]+c[0]-2*b[0])<.001);
  row.align='invalid';
  assert.throws(()=>openScore(JSON.stringify(score)));
});
