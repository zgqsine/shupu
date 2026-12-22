import test from 'node:test';
import assert from 'node:assert/strict';
import { newScore, openScore, insertBlankMeasure, deleteMeasures } from '../dist/score.js';
import { engrave } from '../dist/engrave.js';
import { resizePageBox } from '../dist/page-objects.js';
import { notation } from '../dist/notation.js';

const object = (overrides = {}) => ({
  id: 'rich', kind: 'text', mode: 'beat', page: 1, at: 0, lane: 'S', x: 0, y: -18,
  width: 180, height: 24, layer: 1, layout: true, opacity: 100,
  runs: [{ text: '<试唱>', size: 18, bold: true }], ...overrides
});

function scoreWithMeasures() {
  const score = newScore();
  score.measures = [{ length: 384 }, { length: 384 }];
  score.lanes = score.lanes.slice(0, 2);
  score.notes = [0, 96, 192, 288].map((at, i) => ({ id: 'note-' + i, lane: 'S', at, length: 96,
    value: 96, pitches: [{ degree: 3, octave: 4, alter: 0 }] }));
  return score;
}
const render = (score, editor = false) => engrave(score, {lane: 'S', at: -1}, null, null, false, notation(score),
  undefined, undefined, undefined, undefined, undefined, undefined, editor).pages;
const xPos = (svg, id) => {
  const match = new RegExp('data-element="[^"]*' + id + '[^"]*"[^>]*><text x="([^"]+)"').exec(svg);
  return Number(match?.[1]);
};

test('rich text and decorations round-trip, with explicit SVG drawing order and no editor guides', () => {
  const score = scoreWithMeasures();
  score.pageObjects = [object({ mode: 'page', layer: -1 }), object({ id: 'row', mode: 'row', at: 384, runs: [{text:'段间说明'}] }),
    object({ id: 'watermark', mode: 'page', decoration: 'watermark', scope: 'all', opacity: 16, angle: -30, runs: [{text:'排练'}] })];
  score.layoutGaps = [{ id: 'distance', axis: 'horizontal', from: {kind:'beat',at:0}, to: {kind:'beat',at:96}, exact: true, value: 31 }];
  const restored = openScore(JSON.stringify(score));
  const svg = render(restored);
  assert.match(svg, /&lt;试唱&gt;/);
  assert.match(svg, /font-weight="bold"/);
  assert.match(svg, /段间说明/);
  assert.ok(svg.indexOf('&lt;试唱&gt;') < svg.indexOf('class="score-system"'));
  assert.ok(svg.lastIndexOf('data-decoration="watermark"') > svg.lastIndexOf('class="score-system"'));
  assert.doesNotMatch(svg, /data-gap-end|page-object-hit|page-object-resize/);
  assert.match(render(restored, true), /data-system-first="1"/);
  assert.throws(() => openScore(JSON.stringify({ ...score, pageObjects: [object({kind:'image',image:'javascript:alert(1)'})] })));
});

test('a feasible horizontal exact distance survives line justification and a collision marks it unmet', () => {
  const score = scoreWithMeasures();
  score.layoutGaps = [{id:'x', axis:'horizontal', from:{kind:'beat',at:0}, to:{kind:'beat',at:96}, exact:true, value:31}];
  const svg = render(score, true);
  assert.ok(Math.abs(xPos(svg, 'note-1') - xPos(svg, 'note-0') - 31) < .25);
  assert.match(svg, /data-gap-end="start"/);
  score.layoutGaps[0].value = 1;
  assert.match(render(score, true), /class="layout-gap unmet"/);
  score.layoutGaps[0].exact = false;
  assert.doesNotMatch(render(score, true), /data-gap-end="start"/);
});

test('anchored page objects follow inserted measures and survive loss of their anchor', () => {
  const score = scoreWithMeasures();
  score.pageObjects = [object()];
  score.layoutGaps = [{id:'space',axis:'horizontal',from:{kind:'beat',at:0},to:{kind:'beat',at:96},value:27,exact:false}];
  insertBlankMeasure(score, 0, false);
  assert.equal(score.pageObjects[0].at, 384);
  assert.equal(score.layoutGaps[0].to.at, 480);
  deleteMeasures(score, [1]);
  assert.equal(score.pageObjects[0].mode, 'page');
  assert.equal(score.pageObjects[0].runs[0].text, '<试唱>');
  assert.deepEqual(score.layoutGaps, []);
});

test('a fixed voice interval does not absorb page stretch from the lyrics above it', () => {
  const score = scoreWithMeasures();
  score.notes[0].lyric = '歌词';
  score.layoutGaps = [{id:'voice-locked',axis:'voice',at:0,upper:'S',lower:'A',exact:true,value:72}];
  for (const justifyBottom of [false, true]) {
    score.justifyBottom = justifyBottom;
    const svg = render(score, true);
    assert.match(svg, /class="layout-gap" data-gap-distance="72(?:\.0+)?"/);
  }
});

test('edge and shifted corner resizing keep the opposite edge fixed', () => {
  assert.deepEqual(resizePageBox(100, 50, 'w', 30, 10, false), {width:70,height:50,x:30,y:0});
  assert.deepEqual(resizePageBox(100, 50, 'nw', -50, -5, true), {width:150,height:75,x:-50,y:-25});
  assert.deepEqual(resizePageBox(100, 50, 'se', 0, 25, false), {width:100,height:75,x:0,y:0});
});

const sharedGap = (id, value, exact = false, lane = 'S', reverse = false) => ({
  id, value, exact, lane, reverse, axis: 'horizontal', from: { kind: 'beat', at: 0 }, to: { kind: 'beat', at: 96 }
});
const renderedGap = (score, id) => {
  const source = render(score, true);
  const match = source.match(new RegExp(
    '&quot;kind&quot;:&quot;layout-gap&quot;,&quot;id&quot;:&quot;' + id + '&quot;[^>]*>.*?data-gap-distance="([^"]+)" data-gap-reason="([^"]*)"'));
  assert.ok(match, 'missing ' + id);
  return { actual: Number(match[1]), reason: match[2] };
};

test('shared horizontal minima combine and stay at the requested floor when adjacent intervals can stretch', () => {
  const score = scoreWithMeasures();
  score.layoutGaps = [sharedGap('lo', 26), sharedGap('hi', 43, false, 'A', true)];
  assert.deepEqual(renderedGap(score, 'lo'), { actual: 43, reason: '' });
  assert.deepEqual(renderedGap(score, 'hi'), { actual: 43, reason: '' });
  score.layoutGaps.pop();
  assert.deepEqual(renderedGap(score, 'lo'), { actual: 26, reason: '' });
});

test('fixed gaps preserve priority, report separate conflicts and promote the next after deletion', () => {
  const score = scoreWithMeasures();
  score.layoutGaps = [sharedGap('first', 24, true), sharedGap('next', 48, true, 'A'), sharedGap('minimum', 36)];
  assert.deepEqual(renderedGap(score, 'first'), { actual: 36, reason: '低于最小间距' });
  assert.deepEqual(renderedGap(score, 'next'), { actual: 36, reason: '有更早的固定间距' });
  score.layoutGaps.shift();
  assert.deepEqual(renderedGap(score, 'next'), { actual: 48, reason: '' });
  score.layoutGaps.push(sharedGap('equal', 48, true, 'S', true));
  assert.deepEqual(renderedGap(score, 'equal'), { actual: 48, reason: '有更早的固定间距' });
});

test('a local minimum between voices does not absorb lyric or page justification slack', () => {
  const score = scoreWithMeasures();
  score.justifyBottom = true;
  score.notes[0].lyric = '歌词';
  score.layoutGaps = [
    {id:'upper-min',axis:'voice',at:0,upper:'S',lower:'A',exact:false,value:70},
    {id:'lower-min',axis:'voice',at:96,upper:'S',lower:'A',exact:false,value:80,reverse:true},
    {id:'upper-fixed',axis:'voice',at:192,upper:'S',lower:'A',exact:true,value:76}
  ];
  assert.deepEqual(renderedGap(score, 'upper-min'), { actual: 80, reason: '' });
  assert.deepEqual(renderedGap(score, 'upper-fixed'), { actual: 80, reason: '低于最小间距' });
});

test('disabling a gap removes its layout effect without deleting its guide', () => {
  const score = scoreWithMeasures();
  score.layoutGaps = [sharedGap('disabled', 52, true), sharedGap('active', 30, true, 'A')];
  score.appearance = { '["layout-gap","disabled"]': { layout: false } };
  const svg = render(openScore(JSON.stringify(score)), true);
  assert.match(svg, /class="layout-gap inactive" data-gap-distance="30" data-gap-reason="不参与排版"/);
  assert.deepEqual(renderedGap(score, 'active'), { actual: 30, reason: '' });
});

test('horizontal edge gaps reach the margins and the first note independently', () => {
  const score = scoreWithMeasures();
  score.measures.pop();
  const from = { kind: 'bar', at: 0 }, to = { kind: 'beat', at: 0 };
  score.layoutGaps = [
    { id: 'left', axis: 'horizontal', edge: 'left-margin', staff: 'staff-guide', reverse: true, from, to, exact: true, value: 125 },
    { id: 'first-note', axis: 'horizontal', edge: 'first-note', staff: 'staff-guide', from, to, exact: true, value: 55 },
    { id: 'right', axis: 'horizontal', edge: 'right-margin', from: { kind: 'beat', at: 288 },
      to: { kind: 'bar', at: 384 }, exact: true, value: 60 }
  ];
  const restored = openScore(JSON.stringify(score));
  assert.deepEqual(renderedGap(restored, 'left'), { actual: 125, reason: '' });
  assert.deepEqual(renderedGap(restored, 'first-note'), { actual: 55, reason: '' });
  assert.deepEqual(renderedGap(restored, 'right'), { actual: 60, reason: '' });
  assert.match(render(restored, true), /data-spacing-x="[^"]+"/);
});

test('system edges use page boundaries or share the same interval with the neighboring system', () => {
  const score = scoreWithMeasures();
  score.boundaries = { 1: { break: 'line' } };
  score.layoutGaps = [
    { id: 'page-top', axis: 'system', at: 0, side: 'top', reverse: true, exact: true, value: 210 },
    { id: 'outgoing', axis: 'system', at: 96, side: 'bottom', exact: false, value: 38 },
    { id: 'incoming', axis: 'system', at: 384, side: 'top', reverse: true, exact: true, value: 32 },
    { id: 'page-bottom', axis: 'system', at: 384, side: 'bottom', exact: true, value: 95 }
  ];
  const restored = openScore(JSON.stringify(score));
  assert.deepEqual(renderedGap(restored, 'page-top'), { actual: 210, reason: '' });
  assert.deepEqual(renderedGap(restored, 'outgoing'), { actual: 38, reason: '' });
  assert.deepEqual(renderedGap(restored, 'incoming'), { actual: 38, reason: '低于最小间距' });
  assert.deepEqual(renderedGap(restored, 'page-bottom'), { actual: 95, reason: '' });
  assert.match(render(restored, true), /data-gap-position="page-top"/);
  assert.match(render(restored, true), /data-gap-position="page-bottom"/);
});
