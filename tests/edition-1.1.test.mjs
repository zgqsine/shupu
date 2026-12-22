import test from 'node:test';
import assert from 'node:assert/strict';
import { addSideLane, newScore, openScore } from '../dist/score.js';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { copyRhythm, layRhythm, pasteRhythm, shortenIntoNext } from '../dist/rhythm-edit.js';
import { encodeWav, exportMidi } from '../dist/audio-output.js';
import { addSoundFont, availableSounds, defaultChoir, knownSound } from '../dist/instruments.js';
import { mergeVoices } from '../dist/voice-conversion.js';
import { symbolAnchors, symbolDrawing, traditionalSymbols, validDefinition } from '../dist/custom-symbols.js';
import { appearanceKey, engrave, markLayerOrder } from '../dist/engrave.js';

const make = (id, lane, at, length, degree, props = {}) => ({
  id, lane, at, length, pitches: degree ? [{ degree, octave: 4, alter: 0 }] : [], ...props
});

test('common vocal names choose choir and common instrumental qualifiers do not', () => {
  for (const name of ['Baritone', 'Bass-baritone', 'Mezzo-Soprano', 'Counter Tenor', 'SSA A Cappella', 'T. II', 'Ａ２', '男中音'])
    assert.equal(defaultChoir(name), true, name);
  for (const name of ['Double Bass', 'Bass Guitar', 'Tenor Sax', 'Bassoon', 'Alto Recorder', 'Piano', 'Guitar and Voice'])
    assert.equal(defaultChoir(name), false, name);
});

test('combining a hidden temporary lane preserves custom symbols, including duplicate IDs across notes', () => {
  const score = newScore();
  const side = addSideLane(score, 'S', 0, 96);
  const primary = { ...traditionalSymbols[0], id: 'mark' };
  const secondary = { ...traditionalSymbols[1], id: 'mark' };
  score.measures[0].layout = { visibility: { [side.id]: 'hide' } };
  score.notes = [make('s', 'S', 0, 96, 1, { customMarks: [primary] }),
    make('side', side.id, 0, 96, 3, { customMarks: [secondary] })];
  const source = appearanceKey({ kind: 'custom-symbol', note: 'side', id: 'mark' });
  score.appearance = { [source]: { visible: false } };
  mergeVoices(score, { lanes: ['S', side.id], start: 0, end: 96 });
  const result = openScore(JSON.stringify(score));
  const combined = result.notes[0];
  assert.deepEqual(combined.customMarks.map(mark => mark.name), [primary.name, secondary.name]);
  assert.equal(result.appearance[appearanceKey({ kind: 'custom-symbol', note: combined.id, id: combined.customMarks[1].id })].visible, false);
  assert.equal(result.lanes.some(lane => lane.id === side.id), false);
});

test('rejected rhythm paste leaves both notes and marked rests intact', () => {
  const score = newScore();
  score.notes = [make('s', 'S', 0, 24, 1), make('a', 'A', 0, 96, 3, { extensionText: { 48: { text: '记号' } } })];
  const clip = copyRhythm(score, 'S', 0, 48);
  const before = structuredClone(score);
  assert.throws(() => pasteRhythm(score, 'A', 0, clip), /覆盖增时线文字/);
  assert.deepEqual(score, before);
  score.notes = [make('a', 'A', 0, 24, 3),
    make('r', 'A', 24, 72, 0, { customMarks: [{ ...traditionalSymbols[0], id: 'mark' }] })];
  assert.throws(() => pasteRhythm(score, 'A', 0, clip), /连续休止中有独立的记号/);
});

test('rhythm paste counts source rests as slots without replacing target pitches or shifting later notes', () => {
  const score = newScore();
  score.notes = [make('s1', 'S', 0, 48, 1, { value: 48 }), make('r', 'S', 48, 48, 0, {value: 48}),
    make('s2', 'S', 96, 24, 2, { value: 24 }), make('s3', 'S', 120, 24, 3, { value: 24 }),
    make('a1', 'A', 0, 96, 3, { lyric: '我' }), make('a2', 'A', 96, 48, 5, { dynamic: 'f' }),
    make('a3', 'A', 144, 48, 6), make('a4', 'A', 192, 96, 7), make('a5', 'A', 288, 96, 1)];
  const clip = copyRhythm(score, 'S', 0, 144);
  pasteRhythm(score, 'A', 0, clip);
  const result = openScore(JSON.stringify(score)).notes.filter(note => note.lane === 'A');
  assert.deepEqual(result.map(note => [note.at, note.length, note.pitches[0]?.degree]), [
    [0, 48, 3], [48, 48, 5], [96, 24, 6], [120, 24, 7], [288, 96, 1]
  ]);
  assert.equal(result[0].lyric, '我');
  assert.equal(result[1].dynamic, 'f');
});

test('ties and continuous rest runs are each one slot and long ties are re-engraved', () => {
  const score = newScore();
  score.notes = [make('s', 'S', 0, 96, 1), make('t', 'S', 96, 48, 1),
    make('r1', 'S', 144, 24, 0), make('r2', 'S', 168, 24, 0), make('e', 'S', 192, 48, 2),
    make('a', 'A', 0, 48, 3, { lyric: '词' }), make('b', 'A', 48, 48, 3),
    make('c', 'A', 168, 72, 5), make('d', 'A', 288, 96, 6)];
  score.spans = [
    { kind: 'tie', from: 's', to: 't', pitch: 0, targetPitch: 0 },
    { kind: 'slur', from: 't', to: 'e', lyricFlow: 'first' },
    { kind: 'tie', from: 'a', to: 'b', pitch: 0, targetPitch: 0 },
  ];
  const clip = copyRhythm(score, 'S', 0, 240);
  assert.deepEqual(clip.slots.map(slot => [slot.length, slot.rest]), [[144,false],[48,true],[48,false]]);
  pasteRhythm(score, 'A', 0, clip);
  assert.deepEqual(openScore(JSON.stringify(score)).notes.filter(note => note.lane === 'A')
    .map(note => [note.at, note.length, note.pitches[0]?.degree]), [[0,144,3],[144,48,undefined],[192,48,5],[288,96,6]]);
  assert.equal(layRhythm(score, 'A', 384, clip), 384);
  const restored = openScore(JSON.stringify(score));
  const laid = restored.notes.filter(note => note.lane === 'A' && note.at >= 384);
  assert.deepEqual(laid.map(note => [note.at, note.length, !!note.placeholder]), [[384,96,true],[480,48,true],[528,48,false],[576,48,true]]);
  assert.equal(laid[1].placeholderContinuation, true);
  assert.ok(restored.spans.some(span => span.kind === 'tie' && span.from === laid[0].id && span.to === laid[1].id));
  assert.ok(restored.spans.some(span => span.kind === 'slur' && span.from === laid[1].id && span.to === laid[3].id && span.lyricFlow === 'first'));
});

test('laying a rhythm over a sounding note keeps the portion beyond the pasted interval', () => {
  const score = newScore();
  score.notes = [make('source', 'S', 0, 96, 3), make('sustain', 'A', 0, 192, 5)];
  layRhythm(score, 'A', 48, copyRhythm(score, 'S', 0, 96));
  assert.deepEqual(openScore(JSON.stringify(score)).notes.filter(note => note.lane === 'A')
    .map(note => [note.at, note.length, !!note.placeholder, note.pitches[0]?.degree]),
  [[0,48,false,5],[48,96,true,undefined],[144,48,false,5]]);
});

test('only the immediately following note grows leftward after Shift-shortening', () => {
  const score = newScore();
  score.notes = [make('a', 'S', 0, 72, 1, { value: 48, dots: 1 }),
    make('b', 'S', 72, 24, 2, { value: 24, lyric: '后' }), make('c', 'S', 96, 96, 3)];
  assert.equal(shortenIntoNext(score, score.notes[0], 48, 0), true);
  assert.deepEqual(openScore(JSON.stringify(score)).notes.map(note => [note.at, note.length]), [[0, 48], [48, 48], [96, 96]]);
  assert.equal(score.notes[1].lyric, '后');
  score.notes[1].at = 72;
  score.notes[1].length = 24;
  assert.throws(() => shortenIntoNext(score, score.notes[0], 24, 0), /没有紧接/);
});

test('rhythm paste copies a whole tuplet and rejects a partial one', () => {
  const score = newScore();
  score.tuplets = [{ id: 'triplet', lane: 'S', at: 0, length: 96, count: 3, unit: 48 }];
  score.notes = [0, 32, 64].map((at, i) => make('s' + i, 'S', at, 32, i + 1, { value: 48 }));
  score.notes.push(...[0, 48, 96].map((at, i) => make('a' + i, 'A', at, 48, i + 4, { value: 48 })));
  assert.throws(() => copyRhythm(score, 'S', 0, 64), /完整选择多连音/);
  pasteRhythm(score, 'A', 0, copyRhythm(score, 'S', 0, 96));
  const loaded = openScore(JSON.stringify(score));
  assert.equal(loaded.tuplets.length, 2);
  assert.equal(loaded.tuplets[1].lane, 'A');
  assert.deepEqual(loaded.notes.filter(note => note.lane === 'A').map(note => note.at), [0, 32, 64]);
});

test('exported MIDI is type 1 and stereo WAV is 16-bit PCM', async () => {
  const score = newScore();
  score.notes = [make('a', 'S', 0, 96, 1)];
  score.measures[1] = { length: 288, meter: { numerator: 3, denominator: 4, groups: [1, 1, 1] } };
  const { blob } = exportMidi(score, new Map([['S', { volume: 1, sound: 'choir-attack', muted: false, solo: false }]]));
  const stream = Buffer.from(await blob.arrayBuffer());
  assert.equal(stream.toString('ascii', 0, 4), 'MThd');
  assert.equal(stream.readUInt16BE(8), 1);
  assert.equal(stream.readUInt16BE(10), 2);
  assert.ok(stream.includes(Buffer.from([0xc0, 52])));
  assert.ok(stream.includes(Buffer.from([255, 88, 4, 3, 2, 24, 8])));
  const audio = { length: 2, sampleRate: 44100, numberOfChannels: 2, getChannelData: channel =>
    new Float32Array(channel ? [.25, -.25] : [1, -1]) };
  const wav = Buffer.from(await encodeWav(audio).arrayBuffer());
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
  assert.equal(wav.readUInt16LE(22), 2);
  assert.equal(wav.readUInt16LE(34), 16);
  assert.equal(wav.readInt16LE(44), 32767);
  assert.equal(wav.readInt16LE(48), -32768);
});

test('custom symbol vectors are validated before engraving and custom text is escaped', () => {
  const score = newScore();
  const mark = { id: 'x', name: '示例', search: '笛子', size: 14, side: 'above', align: 'center', text: '<吐>' };
  assert.match(symbolDrawing(mark, 0, 0), /&lt;吐&gt;/);
  score.notes = [make('a', 'S', 0, 96, 1, { customMarks: [mark] })];
  assert.match(engrave(openScore(JSON.stringify(score)), { lane: 'S', at: 0 }, null).pages, /custom-symbol/);
  const bad = { ...mark, text: undefined, vector: { box: [0, 0, 10, 10], shapes: [{ kind: 'path', attrs: { d: 'M0 0L9 9', onload: 'x' } }] } };
  assert.equal(validDefinition(bad), false);
  score.notes[0].customMarks = [bad];
  assert.throws(() => openScore(JSON.stringify(score)), /不是受支持/);
});

test('custom symbol placement allows multiple ordinary anchors and preserves legacy and concrete anchors', () => {
  const definition = { name: '测试记号', search: '', size: 14, side: 'above', align: 'center', text: '◇' };
  assert.deepEqual(symbolAnchors(definition), ['note']);
  assert.deepEqual(symbolAnchors({ ...definition, anchor: 'beat' }), ['beat']);
  assert.deepEqual(symbolAnchors({ ...definition, anchor: 'line' }), ['line']);
  const multiple = { ...definition, anchors: ['note', 'beat', 'barline'] };
  assert.ok(validDefinition(multiple));
  assert.deepEqual(symbolAnchors(multiple), ['note', 'beat', 'barline']);
  assert.ok(validDefinition({ ...multiple, anchor: 'barline' }));
  assert.ok(!validDefinition({ ...multiple, anchor: 'line' }));
  assert.ok(!validDefinition({ ...definition, anchors: ['note', 'line'] }));
  assert.ok(!validDefinition({ ...definition, anchors: ['note', 'note'] }));
  assert.ok(!validDefinition({ ...definition, anchors: [] }));
});

test('rejects a non-SoundFont and registers the choir with a separate attack preset', () => {
  assert.throws(() => addSoundFont(new ArrayBuffer(16), 'broken.sf2'), /SoundFont/);
  assert.deepEqual(availableSounds().map(item => item.label), ['钢琴', '合唱', '带音头合唱']);
  assert.equal(knownSound('strings')?.program, 48);
});

test('packaged sound bank contains piano and choir presets', async () => {
  const gzip = await readFile(new URL('../assets/shupu-factory.sf2.gz', import.meta.url));
  const pcm = gunzipSync(gzip);
  const sf2 = pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength);
  assert.deepEqual(addSoundFont(sf2, 'factory').map(item => item.program), [0, 52]);
});

test('factory choir overlaps ordinary note endings, layers piano, and preserves detached timing', async () => {
  const bank = await readFile(new URL('../assets/shupu-factory.sf2.gz', import.meta.url));
  globalThis.shupuFactorySoundFont = bank.toString('base64');
  const { factorySoundsReady, scheduleVoices } = await import('../dist/instruments.js?factory-voice-test');
  await factorySoundsReady;

  const connect = node => node;
  const context = {
    createBuffer: (_channels, length) => ({ getChannelData: () => new Float32Array(length) }),
    createGain: () => {
      const ramps = [];
      return { connect, ramps, gain: { setValueAtTime() {}, linearRampToValueAtTime: (...point) => ramps.push(point) } };
    },
    createBufferSource: () => ({
      connect, start() {}, stop(time) { this.endTime = time; },
      playbackRate: { setValueAtTime() {} }
    })
  };
  const tone = { midi: 60, level: 1, levels: [{ at: .06, level: .7 }] };
  const voices = scheduleVoices(context, {}, tone, 1, 1.2, 'choir-attack');
  assert.deepEqual(voices.map(({ source }) => [source.loop, source.endTime.toFixed(3)]), [[true, '1.265'], [false, '1.226']]);
  assert.deepEqual(voices[0].envelope.ramps.map(([value, time]) => [value, time.toFixed(3)]),
    [[1, '1.018'], [.7, '1.060'], [.7, '1.200'], [0, '1.265']]);
  assert.equal(voices[1].envelope.ramps[0][0], .30);
  const [detached] = scheduleVoices(context, {}, { ...tone, detached: true }, 1, 1.2, 'choir');
  assert.equal(detached.source.endTime, 1.2);
});

test('stacked marks follow the default order, local overrides and fixed note-relative offsets', () => {
  const score = newScore();
  score.notes = [make('a', 'S', 0, 96, 1, { staccato: true, accent: true }),
    make('b', 'S', 192, 96, 1, { staccato: true, accent: true })];
  const cursor = { lane: 'S', at: 0 };
  const pick = { kind: 'mark', id: 'a', field: 'staccato' };
  const top = (html, id, mark) => Number(html.match(new RegExp(
    `&quot;field&quot;:&quot;${mark}&quot;,&quot;id&quot;:&quot;${id}&quot;[^>]+data-stacked-mark="[^,]+,[^,]+,([^,]+)`))[1]);
  const initial = engrave(score, cursor, null).pages;
  assert.ok(top(initial, 'a', 'accent') < top(initial, 'a', 'staccato'));
  score.appearance = { [appearanceKey(pick)]: { stackOrder: -1 } };
  const changed = engrave(openScore(JSON.stringify(score)), cursor, null).pages;
  assert.ok(top(changed, 'a', 'staccato') < top(changed, 'a', 'accent'));
  assert.ok(top(changed, 'b', 'accent') < top(changed, 'b', 'staccato'));
  score.appearance[appearanceKey(pick)].placement = { manualY: -24 };
  const saved = openScore(JSON.stringify(score));
  const fixed = engrave(saved, cursor, null, null, false, undefined, undefined, undefined, undefined, undefined, undefined,
    markLayerOrder(['staccato', 'accent'])).pages;
  assert.match(fixed, /data-mark-offset="0,-24"/);
  assert.ok(top(fixed, 'b', 'staccato') < top(fixed, 'b', 'accent'));
});

test('linear marks have layer priorities and notes under long arcs can be placed inside', () => {
  const score = newScore();
  score.notes = [make('a', 'S', 0, 96, 1), make('b', 'S', 96, 96, 2, { accent: true }),
    make('c', 'S', 192, 96, 3), make('d', 'S', 288, 96, 4)];
  score.spans = [{ kind: 'slur', from: 'a', to: 'd', appearance: { arcShape: 'long' } },
    { kind: 'crescendo', from: 'b', to: 'd' }];
  score.tempoLines = [{ id: 'rit', lane: 'S', from: 96, to: 288, kind: 'rit.' }];
  score.endings = [{ start: 1, end: 1, passes: [1] }];
  const cursor = { lane: 'S', at: 0 };
  const stack = (html, element) => html.match(new RegExp(element + '[\\s\\S]*?data-stacked-mark="([^"]+)"'))[1].split(',');
  const top = (html, element) => Number(stack(html, element)[2]);
  const accent = '&quot;field&quot;:&quot;accent&quot;';
  const tempo = '&quot;kind&quot;:&quot;tempo-line&quot;';
  const hairpin = '&quot;kind&quot;:&quot;span&quot;,&quot;index&quot;:1';
  const ending = '&quot;kind&quot;:&quot;ending&quot;';
  const ordinary = engrave(score, cursor, null).pages;
  assert.equal(stack(ordinary, ending)[7], '1');
  assert.ok(top(ordinary, hairpin) < top(ordinary, tempo));
  const order = markLayerOrder(['ending', 'tempo-line', 'accent', 'dynamic-line']);
  const sorted = engrave(score, cursor, null, null, false, undefined, undefined, undefined, undefined, undefined, undefined, order).pages;
  assert.ok(top(sorted, tempo) < top(sorted, hairpin));
  score.appearance = { [appearanceKey({ kind: 'mark', id: 'b', field: 'accent' })]: { arcSide: 'inside' } };
  const inside = engrave(openScore(JSON.stringify(score)), cursor, null).pages;
  assert.ok(top(inside, accent) > top(ordinary, accent));
  assert.match(inside, /data-long-arc-placement/);
});

test('folk palette entries only contain valid vector definitions', () => {
  assert.equal(traditionalSymbols.length, 8);
  assert.ok(traditionalSymbols.every(item => item.vector && validDefinition(item) && !item.text));
});
