import test from 'node:test';
import assert from 'node:assert/strict';
import {renderFragment} from '../dist/render-fragment.js';
import {parseMusic} from '../dist/fragment-notation.js';
import {presetLanes,groupPresetLanes} from '../dist/score-presets.js';
import {newScore,openScore,QUARTER} from '../dist/score.js';
import {engrave} from '../dist/engrave.js';
import {tutorialScore} from '../dist/score-review.js';
import {musicIndex,matchMusic} from '../dist/music-search.js';

test('implicit nested tuplets count the inner span and center both numbers',()=>{
  const query='{34{123}}',terms=parseMusic(query)[0];
  assert.equal(terms[2].ratio,'4:3;3:2;');
  assert.equal(terms.reduce((n,t)=>n+t.length,0),3*QUARTER);
  assert.deepEqual(parseMusic('{4:3;34{3;123}}')[0],terms);
  assert.equal(parseMusic('{1/2/3}')[0][0].ratio,'4:3;');
  for(const group of ['{1-2-3-}','{1.2.3.}','{1/2/3/}'])assert.equal(parseMusic(group)[0][0].ratio,'3:2;');
  const {svg,height,anchors}=renderFragment(query);
  const numbers=[...svg.matchAll(/class="tuplet-number" x="([^"]+)" y="([^"]+)"[^>]*>(\d+)</g)];
  assert.equal((svg.match(/class="arc tuplet-arc"/g)||[]).length,2);
  assert.deepEqual(numbers.map(m=>[+m[3],+m[1]]),[[3,(anchors[2].x+anchors[4].x)/2],[4,(anchors[0].x+anchors[4].x)/2]]);
  assert.ok(+numbers[1][2]<+numbers[0][2]);
  assert.ok(height>renderFragment('123').height);
});
test('written and numeric rhythms beam on the same beat boundaries',()=>{
  const {svg}=renderFragment('X/X/X/X/');
  assert.equal(renderFragment('0.5 0.5 0.5 0.5',{numeric:true}).svg,svg);
  assert.equal(renderFragment('0.75 0.25 2',{numeric:true}).svg,renderFragment('X/.X//X-').svg);
  assert.match(renderFragment('0.333',{numeric:true}).svg,/numeric-length/);
  const beams=(q,o)=>[...renderFragment(q,o).svg.matchAll(/d="M([\d.]+) 8L([\d.]+) 8"/g)].map(m=>[+m[1],+m[2]]);
  const b=beams('1/2/3/4/');
  assert.equal(b[0][1],b[1][0]);
  assert.ok(b[1][1]<b[2][0]);
  const off=beams('1/2/3/',{offset:48});
  assert.ok(off[0][1]<off[1][0]);
  assert.equal(off[1][1],off[2][0]);
  const compound=beams('1/2/3/',{meter:{numerator:6,denominator:8,groups:[3,3]}});
  assert.equal(compound[1][1],compound[2][0]);
  assert.equal(renderFragment('').height,0);
  assert.match(renderFragment('1/(2//2)//{34{123}}').svg,/class="arc tie"/);
});
test('temporary voices use braces and align simultaneous columns with other rows',()=>{
  const {svg,anchors,height}=renderFragment('<1/2/3;45>6\n1-6');
  assert.equal((svg.match(/class="divisi-brace"/g)||[]).length,2);
  assert.equal(new Set(anchors.filter(a=>a.at===0).map(a=>a.x)).size,1);
  assert.equal(new Set(anchors.filter(a=>a.at===192).map(a=>a.x)).size,1);
  assert.equal(new Set(anchors.map(a=>a.row)).size,3);
  assert.ok(height<100);
  assert.doesNotMatch(renderFragment('12\n34').svg,/divisi-brace/);
});
test('piano templates group the two hands separately and leave existing octaves intact',()=>{
  for(const preset of ['satbPiano','piano']){
    const s=newScore();s.lanes=presetLanes(preset);groupPresetLanes(s);
    const score=openScore(JSON.stringify(s));
    assert.deepEqual(score.lanes.slice(-2).map(l=>[l.octave,l.playbackSound]),[[4,'piano'],[4,'piano']]);
    assert.equal(score.brackets.at(-1).top,score.lanes.at(-2).id);
    assert.equal(score.brackets.at(-1).bottom,score.lanes.at(-1).id);
    const svg=engrave(score,{lane:score.lanes[0].id,at:0},null).pages;
    assert.match(svg,/solid staff-brace/);
    if(preset==='satbPiano')assert.match(svg,/solid choral-bracket/);
    score.lanes.at(-1).octave=3;
    assert.equal(openScore(JSON.stringify(score)).lanes.at(-1).octave,3);
  }
});
test('tutorial examples agree with search and reserve the choir bracket tip under a wide heading',()=>{
  const score=openScore(JSON.stringify(tutorialScore()));
  const pages=engrave(score,{lane:'S',at:0},null).pages.split('data-page=').slice(1);
  assert.equal(pages.length,18);
  assert.match(pages[5],/class="measure-number">11</);
  const box=pages[5].match(/data-stacked-mark="([^"]+)"[^>]*>(?:<g[^>]*>)*<rect class="rehearsal-box"/);
  assert.ok(box&&+box[1].split(',')[3]<=-13-9-3);
  const rows=matchMusic(musicIndex(score),parseMusic('1235\n1513'),{ignoreOct:true});
  for(const beat of [120,124])assert.ok(rows.some(row=>row.at===beat*QUARTER));
  assert.equal(score.notes.find(n=>n.id==='demo-7-0-5').pitches[0].alter,1);
  assert.equal(score.notes.find(n=>n.id==='demo-8-0-6').pitches[0].natural,true);
});
