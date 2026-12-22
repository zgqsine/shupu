import test from 'node:test';
import assert from 'node:assert/strict';
import {
  boundaryAt, createTuplet, deleteMeasures, newScore, openScore, setBoundaryStyle,
  setMeasureLength, systemVisibility, tickEnd, writeNote
} from '../dist/score.js';
import { displayedDuration, notation } from '../dist/notation.js';
import { engrave } from '../dist/engrave.js';
import { exportJPWABC } from '../dist/jpwabc-export.js';
import { importJPWABC } from '../dist/jpwabc.js';
import { exportMidi } from '../dist/audio-output.js';
import { arrangePlayback, preCount, repeatIntervals, scoreTones } from '../dist/playback.js';
import { scoreTempoAt, tempoClock } from '../dist/tempo.js';
import { musicIndex, selectedText } from '../dist/music-search.js';
import { importMusicXML } from '../dist/musicxml.js';
import { installDOMParser } from './musicxml-dom.mjs';

const pitch = { degree: 1, octave: 4, alter: 0 };

test('removing bars keeps the outgoing tie on the surviving note tail', () => {
  const score = newScore();
  score.lanes = score.lanes.slice(0, 1);
  score.measures = [{ length: 384 }, { length: 384 }, { length: 384 }];
  writeNote(score, { lane: 'S', at: 0 }, [pitch], 384, 0);
  score.notes[0].length = 900;
  score.notes[0].value = score.notes[0].dots = undefined;
  writeNote(score, { lane: 'S', at: 900 }, [pitch], 192, 0);
  const first = score.notes.find(note => note.at === 0), target = score.notes.find(note => note.at === 900);
  score.spans = [{ id: 'tie-a', kind: 'tie', from: first.id, to: target.id, pitch: 0, targetPitch: 0 }];
  openScore(JSON.stringify(score));
  deleteMeasures(score, [0, 1]);
  assert.equal(score.spans.length, 1);
  assert.equal(score.notes.find(note => note.id === score.spans[0].from).at, 0);
  assert.equal(tickEnd(score.notes.find(note => note.id === score.spans[0].from)), target.at);
});

test('shortening a bar and keeping overflow carries local layout, names and highlights', () => {
  const score = newScore();
  score.measures = [
    { length: 384, layout: { visibility: { S: 'hide' } }, localNames: { S: { content: '独唱' } },
      highlights: { A: { color: '#123456', opacity: 40 } } },
    { length: 384, layout: { visibility: { S: 'hide' } } }
  ];
  score.notes.push({ id: 'tail-a', lane: 'A', at: 288, length: 96, value: 96, dots: 0,
    pitches: [{ degree: 1, octave: 4, alter: 0 }] });
  openScore(JSON.stringify(score));
  setMeasureLength(score, 0, 192, true);
  const overflow = score.measures[1];
  assert.deepEqual(overflow.layout, { visibility: { S: 'hide' } });
  assert.deepEqual(overflow.localNames, { S: { content: '独唱' } });
  assert.deepEqual(overflow.highlights, { A: { color: '#123456', opacity: 40 } });
  assert.ok(!systemVisibility(score, 0, 1, 0, 384, () => true).visible.some(lane => lane.id === 'S'));
});

test('overwriting part of a split note keeps tail beam and fragment appearance', () => {
  const score = newScore();
  score.measures = [{ length: 384 }, { length: 384 }];
  writeNote(score, { lane: 'S', at: 0 }, [], 96, 0);
  writeNote(score, { lane: 'S', at: 96 }, [], 192, 0);
  writeNote(score, { lane: 'S', at: 288 }, [pitch], 192, 0);
  const later = score.notes.find(note => note.at === 288);
  later.beams = { 384: 'isolated' };
  score.appearance = { [JSON.stringify(['pitch', later.id, 384, 0])]: { color: '#ff0000' } };
  openScore(JSON.stringify(score));
  writeNote(score, { lane: 'S', at: 288 }, [{ degree: 3, octave: 4, alter: 0 }], 48, 0);
  const tail = score.notes.find(note => note.at === 336);
  assert.ok(tail);
  assert.deepEqual(tail.beams, { 384: 'isolated' });
  assert.deepEqual(score.appearance[JSON.stringify(['pitch', tail.id, 384, 0])], { color: '#ff0000' });
  assert.equal(Object.keys(score.appearance).some(key => key.includes(later.id)), false);
  assert.match(engrave(score, { lane: 'S', at: 0 }, null).pages, /data-ink="#ff0000"/);
});

test('trimming a bar remaps extension text after the deleted interval', () => {
  const score = newScore();
  score.measures = [{ length: 384 }, { length: 384 }, { length: 384 }];
  score.notes = [{ id: 'long', lane: 'S', at: 0, length: 768, pitches: [pitch],
    extensionText: { 100: { text: '起' }, 300: { text: '截掉' }, 500: { text: '保留1' }, 700: { text: '保留2' } } }];
  openScore(JSON.stringify(score));
  setMeasureLength(score, 0, 192, false);
  assert.deepEqual(score.notes[0].extensionText, { 100: { text: '起' }, 308: { text: '保留1' }, 508: { text: '保留2' } });
});

test('resizing a bar with an explicit actual meter still reopens with a valid project', () => {
  const score = newScore();
  score.measures = [{ length: 96, actualMeter: { numerator: 1, denominator: 8, groups: [1] } }];
  setMeasureLength(score, 0, 192, false);
  assert.doesNotThrow(() => openScore(JSON.stringify(score)));
});

test('a long dotted note reports a representable displayed duration', () => {
  const score = newScore(6, 4);
  score.measures = score.measures.slice(0, 1);
  score.lanes = score.lanes.slice(0, 1);
  writeNote(score, { lane: 'S', at: 0 }, [pitch], 384, 1);
  const token = notation(openScore(JSON.stringify(score))).byLane.get('S')[0];
  assert.deepEqual(displayedDuration(token), { value: 384, dots: 1 });
});

test('JPWABC export uses current repeat boundaries and round-trips them', () => {
  const score = newScore();
  score.lanes = score.lanes.slice(0, 1);
  for (const at of [0, 384, 768, 1152]) writeNote(score, { lane: 'S', at }, [pitch], 96, 0);
  setBoundaryStyle(score, 1, 'repeat-start');
  setBoundaryStyle(score, 3, 'repeat-end');
  const { text, warnings } = exportJPWABC(score);
  assert.equal(warnings.filter(item => item.includes('反复次数')).length, 0);
  assert.match(text, /\|:/);
  assert.match(text, /:\|/);
  const reopened = importJPWABC(text).score;
  assert.equal(boundaryAt(reopened, 1).style, 'repeat-start');
  assert.equal(boundaryAt(reopened, 3).style, 'repeat-end');
  setBoundaryStyle(score, 3, 'normal');
  assert.doesNotMatch(exportJPWABC(score).text, /:\|/);
});

test('JPWABC export warns before dropping tempo marks or custom beat groups', () => {
  const score = newScore(6, 8);
  score.groups = [2, 2, 2];
  score.tempo = 100;
  score.tempoMarks = [{ id: 't1', at: 144, kind: 'metronome', unit: 96, dots: 0, bpm: 144 }];
  writeNote(score, { lane: 'S', at: 0 }, [pitch], 144, 0);
  const { warnings } = exportJPWABC(score);
  assert.ok(warnings.some(item => item.includes('中途速度')));
  assert.ok(warnings.some(item => item.includes('自定义拍组')));
});

test('reading a selection keeps a selected temporary voice beside its parent', () => {
  const score = newScore();
  writeNote(score, { lane: 'S', at: 0 }, [], 96, 0);
  writeNote(score, { lane: 'S', at: 96 }, [pitch], 96, 0);
  score.lanes.push({ id: 'sub', parent: 'S', start: 0, end: 192, name: 'S2', octave: 4 });
  writeNote(score, { lane: 'sub', at: 0 }, [{ degree: 5, octave: 4, alter: 0 }], 96, 0);
  writeNote(score, { lane: 'sub', at: 96 }, [{ degree: 6, octave: 4, alter: 0 }], 96, 0);
  const index = musicIndex(score);
  const selection = new Map(index.notes.filter(note => note.pitches.length).map(note => [note.id, new Set()]));
  assert.equal(selectedText(index, selection), '<0 1;5 6>');
});

test('tremolo strokes follow their written subdivision in playback', () => {
  for (const [strokes, attacks, unit] of [[1, 8, 48], [2, 16, 24], [3, 32, 12]]) {
    const score = newScore();
    writeNote(score, { lane: 'S', at: 0 }, [pitch], 384, 0);
    score.notes[0].ornaments = { tremolo: { strokes } };
    const tones = scoreTones(score);
    assert.equal(tones.length, attacks);
    assert.equal(tones[0].end - tones[0].start, unit);
  }
});

test('a forward coda jump keeps the tempo at its source point', () => {
  const score = newScore();
  score.measures = Array.from({ length: 6 }, () => ({ length: 384 }));
  score.tempo = 100;
  score.measures[1].route = [{ id: 's', kind: 'segno', target: 'A' }];
  score.measures[2].route = [{ id: 't', kind: 'tocoda', target: 'B' }];
  score.measures[3].route = [{ id: 'j', kind: 'ds', target: 'A', until: 'coda' }];
  score.measures[5].route = [{ id: 'c', kind: 'coda', target: 'B' }];
  score.tempoLines = [{ id: 'rit', from: 0, to: 2304, kind: 'rit.' }];
  const plan = arrangePlayback(score, [], repeatIntervals(score, 0, 5));
  const clock = tempoClock(score, plan.segments);
  const at = plan.segments.at(-1).at;
  assert.ok(Math.abs(clock.bpmAt(at) - scoreTempoAt(score, plan.positionAt(at))) < 1e-9);
});

test('pre-count uses the tempo after audition-speed scaling', () => {
  const pc = preCount({ numerator: 4, denominator: 4, groups: [1, 1, 1, 1] }, 1, 100 * 2, false);
  assert.ok(Math.abs(pc.clicks[1].at - pc.clicks[0].at - 0.3) < 1e-9);
});

test('MIDI uses a time signature matching a pickup and actual meter', async () => {
  for (const withActual of [false, true]) {
    const score = newScore(4, 4, 96);
    if (withActual) score.measures[0].actualMeter = { numerator: 1, denominator: 4, groups: [1] };
    const data = Buffer.from(await exportMidi(score, new Map()).blob.arrayBuffer());
    const first = (() => {
      for (let i = 0; i + 6 < data.length; i++) if (data[i] === 255 && data[i + 1] === 88 && data[i + 2] === 4) return [...data.subarray(i + 3, i + 7)];
    })();
    assert.deepEqual(first, [1, 2, 24, 8]);
  }
});

test('MusicXML reads a tied continue chain, modal warning and right-side forward repeat', () => {
  installDOMParser();
  const head = '<?xml version="1.0"?><score-partwise version="4.0"><part-list><score-part id="P1"><part-name>X</part-name></score-part></part-list><part id="P1">';
  const tail = '</part></score-partwise>';
  const attrs = '<attributes><divisions>1</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time></attributes>';
  const note = (step, duration, extra = '') => `<note><pitch><step>${step}</step><octave>4</octave></pitch><duration>${duration}</duration><voice>1</voice><type>quarter</type>${extra}</note>`;
  const tied = importMusicXML(head + '<measure number="1">' + attrs
    + note('C', 1, '<notations><tied type="start"/></notations>')
    + note('C', 1, '<notations><tied type="continue"/></notations>')
    + note('C', 2, '<notations><tied type="stop"/></notations>')
    + '</measure>' + tail, 'tie.musicxml', false);
  assert.equal(tied.score.spans.filter(span => span.kind === 'tie').length, 2);
  const modal = importMusicXML(head + '<measure number="1"><attributes><divisions>1</divisions><key><fifths>1</fifths><mode>dorian</mode></key><time><beats>4</beats><beat-type>4</beat-type></time></attributes>' + note('D', 4) + '</measure>' + tail, 'mode.musicxml', false);
  assert.ok(modal.warnings.some(warning => warning.text.includes('dorian')));
  const repeated = importMusicXML(head + '<measure number="1">' + attrs + note('C', 4)
    + '<barline location="right"><repeat direction="forward"/></barline></measure><measure number="2">' + note('D', 4)
    + '<barline location="right"><repeat direction="backward"/></barline></measure>' + tail, 'repeat.musicxml', false);
  assert.equal(boundaryAt(repeated.score, 1).style, 'repeat-start');
  assert.equal(boundaryAt(repeated.score, 2).style, 'repeat-end');
});
