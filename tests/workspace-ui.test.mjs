import test from 'node:test';
import assert from 'node:assert/strict';
import {newScore,openScore,laneNameValue} from '../dist/score.js';
import {presetLanes,groupPresetLanes} from '../dist/score-presets.js';
import {appearanceOf,appearanceKey} from '../dist/elements.js';
import {engrave} from '../dist/engrave.js';
import {alignGroups} from '../dist/lane-labels.js';

function piano(){
  const s=newScore();
  s.lanes=presetLanes('satbPiano');
  groupPresetLanes(s);
  return openScore(JSON.stringify(s));
}

test('the two piano lanes retain separate identities with one centered caption',()=>{
  const s=piano();
  const [upper,lower]=s.lanes.slice(-2);
  assert.notEqual(upper.id,lower.id);
  assert.equal(laneNameValue(upper,'name'),'钢琴');
  assert.equal(laneNameValue(lower,'shortName'),'Pno.');
  const svg=engrave(s,{lane:s.lanes[0].id,at:0},null).pages;
  assert.equal(svg.match(/>钢琴</g)?.length,1);
  assert.doesNotMatch(svg,/>右手<|>左手</);
  alignGroups(s.lanes);
  assert.equal(upper.groupLabel,lower.groupLabel);
  const first=s.lanes.splice(4,1)[0];
  alignGroups(s.lanes);
  assert.equal(lower.groupLabel,undefined);
  assert.equal(first.id,upper.id);
});
test('hidden captions do not reserve space, a blank short name follows the full name',()=>{
  const s=piano(),lane=s.lanes[0];
  lane.hideShortName=true;
  delete lane.shortName;
  const reread=openScore(JSON.stringify(s));
  assert.equal(laneNameValue(reread.lanes[0],'shortName'),lane.name);
  const p={kind:'lane-name',at:0,lane:lane.id,field:'shortName'};
  assert.equal(appearanceOf(reread,p).layout,false);
  assert.equal(appearanceOf(reread,p).visible,false);
  assert.notEqual(appearanceOf(reread,{...p,field:'name'}).visible,false);
});
test('shared full and short name positions stay separate and legacy offsets remain local',()=>{
  const s=piano(),lane=s.lanes[0];
  const p={kind:'lane-name',at:0,lane:lane.id,field:'name'};
  lane.fullPlacement={x:5};lane.shortPlacement={x:2};
  const r=openScore(JSON.stringify(s));
  assert.equal(appearanceOf(r,p).independentPosition,false);
  assert.equal(appearanceOf(r,p).placement.x,5);
  assert.equal(appearanceOf(r,{...p,field:'shortName'}).placement.x,2);
  r.appearance={[appearanceKey(p)]:{placement:{x:7}}};
  assert.equal(appearanceOf(r,p).independentPosition,true);
  assert.equal(appearanceOf(r,p).placement.x,7);
  r.appearance[appearanceKey(p)].independentPosition=false;
  assert.equal(appearanceOf(r,p).placement.x,5);
});
