import test from 'node:test';
import assert from 'node:assert/strict';
import { newScore, writeNote, addSideLane, insertBlankMeasure } from '../dist/score.js';
import { notation } from '../dist/notation.js';
import { engrave } from '../dist/engrave.js';
import { SystemCache } from '../dist/system-cache.js';

function fixture() {
  const score = newScore();
  score.measures = Array.from({length: 47}, () => ({length: 384}));
  for (let i = 0; i < 47 * 4; i++) {
    for (const lane of score.lanes) score.notes.push({
      id: lane.id + i, lane: lane.id, at: i * 96, length: 96, value: 96, lyric: '音',
      pitches: [{degree: i % 7 + 1, octave: lane.octave, alter: 0}]
    });
  }
  return score;
}

function compare(s, cache) {
  const draw = memo => engrave(s, {lane:'', at:-1}, null, null, true, notation(s),
    undefined, undefined, undefined, undefined, undefined, undefined, true, memo);
  const fast = draw(cache);
  const full = draw();
  assert.deepEqual(fast.warnings, full.warnings);
  assert.equal(fast.count, full.count);
  full.pageMarkup.forEach((page,i) => {
    const actual = fast.pageMarkup[i];
    assert.ok(actual.before === page.before && actual.after === page.after, 'page ' + i);
    assert.equal(actual.systems.length, page.systems.length);
    page.systems.forEach((row,j) => assert.ok(row === actual.systems[j], 'page ' + i + ' row ' + j));
  });
}

test('System reuse matches full layout across edits, changed wrapping and pagination', () => {
  const s = fixture();
  const cache = new SystemCache();
  compare(s, cache);
  s.notes[8].pitches[0].degree = 6;
  compare(s, cache);
  assert.ok(cache.reused >= 2);
  for (const index of [0, 7, 21, 29, 46]) {
    const n = s.notes[index*16];
    n.lyric = '把这一句歌词写得更长';
    n.pitches.push({degree: 7, octave: 5, alter: 1});
    compare(s, cache);
  }
  writeNote(s, {lane:'S',at:384*15}, [{degree:2,octave:4,alter:0}], 48, 1);
  compare(s, cache);
  insertBlankMeasure(s, 5, true);
  compare(s, cache);
  s.scalePercent = 92;
  compare(s, cache);
  assert.equal(cache.reused,0);
});

test('Cross-line links, lyric joins, page and beat objects, gaps and temporary voices', () => {
  const s = fixture();
  const cache = new SystemCache();
  s.spans = [{kind:'slur', from:'S3', to:'S71'}];
  s.notes[4].verses = [{number:1,text:'sing',syllabicNext:true}];
  s.layoutGaps = [{id:'g',axis:'system',at:0,side:'top',value:90,exact:true}];
  s.pageObjects = [{id:'beat',mode:'beat',kind:'text',page:1,lane:'S',at:384,x:0,y:-18,width:100,height:28,
    runs:[{text:'合唱'}],layer:1,layout:true,opacity:100}];
  s.pageObjects.push({...s.pageObjects[0],id:'page',mode:'page',y:350});
  addSideLane(s, 'B', 384*15, 384*18);
  compare(s,cache);
  s.notes[4*71].pitches[0].octave = 6;
  compare(s,cache);
  assert.ok(cache.reused > 0);
  s.timeMarks = [{id:'p',lane:'S',at:384,kind:'dynamic',text:'p'}];
  compare(s,cache);
  assert.ok(cache.reused > 0);
  s.timeMarks[0].at = 384*38;
  compare(s,cache);
  s.appearance = { [JSON.stringify(['mark','S1','lyric',null,1])]:{placement:{x:14,y:9}} };
  compare(s,cache);
  assert.ok(cache.reused > 0);
  s.notes[4].verses[0].syllabicNext = false;
  compare(s,cache);
  s.notes[18].lyric = '晚';
  compare(s,cache);
  assert.ok(cache.reused > 0);
  s.pageObjects[0].height = 60;
  compare(s,cache);
});
