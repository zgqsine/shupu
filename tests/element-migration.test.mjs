import test from 'node:test';
import assert from 'node:assert/strict';
import { copyRhythm, pasteRhythm, shortenIntoNext } from '../dist/rhythm-edit.js';
import { newScore, openScore, writeNote, insertBlankMeasure, deleteMeasures, setMeasureLength, swapTemporaryVoices, addSideLane } from '../dist/score.js';
import { appearanceKey, appearanceOf } from '../dist/engrave.js';
import { notation } from '../dist/notation.js';
import { capturePartPresentation, ensurePartAnchors, editablePart } from '../dist/linked-parts.js';

function restAt(s, at, lane='S') {
  const t=notation(s).byLane.get(lane).find(t=>t.at===at);
  assert.ok(t && !t.note.pitches.length);
  return {kind:'pitch',id:t.note.id,at,index:0};
}
function shortNotes(){
  const score = newScore();
  score.notes = [0,24].map(at => ({id:'s'+at, lane:'S', at, value:24, length:24, pitches:[{degree:1,octave:4,alter:0}]}));
  const beam = {kind:'rhythm-detail',id:'s24',at:24,field:'beam'};
  score.appearance = {[appearanceKey(beam)]:{placement:{y:2}}};
  return {score,beam};
}

test('a malformed unrelated appearance key cannot break shortening or rhythm paste',()=>{
  const {score}=shortNotes();
  score.appearance['[invalid']={visible:false};
  const clip=copyRhythm(score,'S',0,48);
  shortenIntoNext(score,score.notes[0],12,0);
  pasteRhythm(score,'S',0,clip);
  assert.equal(score.notes[1].at,24);
  assert.equal(score.appearance['[invalid'].visible,false);
});

test('Shift shortening carries the next beam position to the earlier onset',()=>{
  const {score,beam}=shortNotes();
  shortenIntoNext(score,score.notes[0],12,0);
  assert.equal(appearanceOf(score,{...beam,at:12})?.placement.y,2);
  assert.equal(appearanceOf(score,beam),undefined);
});

test('rhythm paste moves the beam key with the second onset',()=>{
  const {score,beam}=shortNotes();
  const pattern=shortNotes().score;
  shortenIntoNext(pattern,pattern.notes[0],12,0);
  pasteRhythm(score,'S',0,copyRhythm(pattern,'S',0,48));
  assert.equal(score.notes[1].at,12);
  assert.equal(appearanceOf(score,{...beam,at:12})?.placement.y,2);
});

test('opening an older file recovers the following rest after an earlier note was written',()=>{
  const score=newScore();
  score.appearance={[appearanceKey(restAt(score,480))]:{visible:false}};
  writeNote(score,{lane:'S',at:0},[{degree:1,octave:4,alter:0}],96,0);
  const reopened=openScore(JSON.stringify(score));
  assert.equal(appearanceOf(reopened,restAt(reopened,480))?.visible,false);
});

function setup(){
  const s=newScore();
  s.notes=[{id:'real',lane:'S',at:384,value:96,length:96,pitches:[{degree:1,octave:4,alter:0}]}];
  s.appearance={[appearanceKey(restAt(s,480))]:{visible:false}};
  return s;
}
test('resizing a measure remaps both the synthetic rest id and its fragment',()=>{
  const s=setup();
  setMeasureLength(s,0,288,false);
  assert.equal(appearanceOf(s,restAt(s,384))?.visible,false);
});
test('linked part rest appearance survives inserting and deleting a preceding bar',()=>{
  const s=setup();
  ensurePartAnchors(s);
  const p={id:'p',lanes:['S'],name:'S'};
  s.linkedParts=[p];
  p.presentation=capturePartPresentation(editablePart(s,p));
  insertBlankMeasure(s,0,false);
  ensurePartAnchors(s);
  const view=editablePart(s,p);
  assert.equal(appearanceOf(view,restAt(view,864))?.visible,false);
  deleteMeasures(s,[0]);
  assert.equal(appearanceOf(editablePart(s,p),restAt(s,480))?.visible,false);
});
test('swapping a silent passage remaps rests with an earlier start and preserves other beats',()=>{
  const s=newScore(), side=addSideLane(s,'S',384,768);
  s.appearance={[appearanceKey(restAt(s,480))]:{visible:false},[appearanceKey(restAt(s,96))]:{placement:{x:7}}};
  swapTemporaryVoices(s,{lane:'S',at:480},1,2);
  assert.equal(appearanceOf(s,restAt(s,480,side.id))?.visible,false);
  assert.equal(appearanceOf(s,restAt(s,96)).placement.x,7);
});

test('inserting a measure into an implicit rest does not detach later appearance',()=>{
  const s=newScore();
  s.appearance={[appearanceKey(restAt(s,768))]:{visible:false}};
  insertBlankMeasure(s,0,false);
  assert.equal(appearanceOf(s,restAt(s,1152))?.visible,false);
});
