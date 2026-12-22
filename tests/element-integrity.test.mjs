import test from 'node:test';
import assert from 'node:assert/strict';
import { newScore, setMeasureLength, addSideLane, deleteTemporaryVoiceInterval, insertBlankMeasure,
  splitTemporaryVoices, measureTable } from '../dist/score.js';
import { editablePart, capturePartPresentation, mergePartEdit, ensurePartAnchors } from '../dist/linked-parts.js';
import { mergeVoices } from '../dist/voice-conversion.js';
import { writeProjectFile, openProjectFile } from '../dist/project-file.js';
import { exportMusicXML } from '../dist/musicxml-export.js';
import { placeTempoLine, setTempoLinePlayback } from '../dist/tempo.js';
import { scoreTones } from '../dist/playback.js';

const reopen = async score => openProjectFile(new Blob([await writeProjectFile(score)]));
const pitch = {degree: 1, octave: 4, alter: 0};
const note = (lane, at = 0) => ({id: lane, lane, at, length: 96, value: 96, pitches: [{...pitch}]});
const box = (lane, at) => ({id: 'box', kind: 'text', mode: 'beat', at, lane, page: 1, x: 0, y: 0, width: 90, height: 30,
  layer: 1, layout: false, opacity: 100, runs: [{text:'test'}]});
const symbol = {name:'line-graphic', search:'', text:'sym', size:14, side:'above', align:'center', anchor:'line'};
const lastBeat = () => {
  const s = newScore();
  s.notes = [{...note('S',1440), value:48, dots:1, length:72}];
  s.timeMarks = [{kind:'dynamic',text:'mf',id:'a',lane:'S',at:1440}];
  s.pageObjects = [box('S',1440), {...box('S',1440), mode:'page', id:'fixed'}];
  s.layoutGaps = [{id:'gap',axis:'voice',upper:'S',lower:'A',value:70,at:1440,exact:false}];
  s.appearance = {'["rhythm-detail","S",1440,"dot"]':{placement:{x:1}}};
  return s;
};

test('shortening an earlier measure keeps the last beat editable after save', async () => {
  const s = lastBeat();
  setMeasureLength(s,0,288,true);
  s.measures[0].actualMeter = {numerator:3,denominator:4,groups:[1,1,1]};
  const loaded = await reopen(s);
  assert.equal(measureTable(loaded).at(-1).end,1440);
  for (const item of [loaded.notes[0],loaded.pageObjects[0],loaded.timeMarks[0],loaded.layoutGaps[0]]) assert.equal(item.at,1344);
  assert.equal(loaded.pageObjects[1].at,1440);
  s.timeMarks[0].at = 1440;
  await assert.rejects(writeProjectFile(s));
});

test('keep music preserves a marked silent tail when shortening a bar', async () => {
  const s = newScore();
  s.notes = [];
  s.timeMarks = [{kind:'comment', text:'keep', id:'a', lane:'S', at:288}];
  setMeasureLength(s,0,288,true);
  assert.equal(s.measures.length,5);
  assert.equal((await reopen(s)).timeMarks[0].at,288);
});

test('a part only inherits beat objects attached to included lanes', () => {
  const s = newScore();
  s.pageObjects = [box('A',0), {...box('S',0),id:'in'}, {...box('A',0),mode:'page',id:'fixed'}];
  const view = editablePart(s,{id:'p',lanes:['S'],name:'S'});
  assert.deepEqual(view.pageObjects.map(item => item.id),['in','fixed']);
  assert.equal(s.pageObjects.length,3);
});

test('a temporary voice closing symbol stays on its boundary when inserting after it', async () => {
  const s = newScore(), lane = addSideLane(s,'S',0,384).id;
  s.timeMarks = [{kind:'symbol', id:'z', symbol:{...symbol,anchor:'barline'}, lane, at:384}];
  s.appearance = {'["staff-guide",1]':{placement:{x:5}}};
  insertBlankMeasure(s,0,true);
  const loaded = await reopen(s);
  assert.equal(loaded.timeMarks[0].at,384);
  assert.equal(loaded.appearance['["staff-guide",2]'].placement.x,5);
});

test('removing a temporary voice tail drops orphan chords but keeps earlier chords', async () => {
  const s = newScore(), lane = addSideLane(s,'S',0,384).id;
  s.chordSymbols = [0,288].map(at => ({id:String(at),lane,at,text:'Am'}));
  deleteTemporaryVoiceInterval(s,{lane,at:192},384);
  assert.deepEqual((await reopen(s)).chordSymbols.map(c => c.at),[0]);
});

test('a part edit preserves the unrepresented tempo line and its playback', async () => {
  const s = newScore();
  s.tempoLines = ['S','A'].map(lane => ({id:lane,lane,kind:'rit.',from:0,to:192,playback:lane==='A'}));
  ensurePartAnchors(s);
  const part = {id:'p',lanes:['S'],name:'S'};
  s.linkedParts = [part];
  const view = editablePart(s,part);
  view.title = 'edited';
  const result = await reopen(mergePartEdit(s,part.id,view));
  assert.equal(result.title,view.title);
  assert.deepEqual(result.tempoLines.map(l => [l.lane,l.playback]),[['S',false],['A',true]]);
});

test('part tempo lines respect earlier hidden lines until explicitly enabled', async () => {
  const s = newScore();
  s.tempoLines = [{id:'A',kind:'rit.',lane:'A',from:0,to:192}];
  ensurePartAnchors(s);
  const part = {id:'p',lanes:['S'],name:'S'};
  s.linkedParts = [part];
  const view = editablePart(s,part);
  placeTempoLine(view,{id:'S',kind:'accel.',lane:'S',from:96,to:288});
  const master = mergePartEdit(s,'p',view);
  assert.equal(view.tempoLines[0].playback,false);
  assert.equal(master.tempoLines[1].autoMuted,true);
  setTempoLinePlayback(view,view.tempoLines[0],true);
  const result = await reopen(mergePartEdit(master,'p',view));
  assert.deepEqual(result.tempoLines.map(t=>t.playback),[false,true]);
});

test('folding a temporary voice retains independent marks and beat objects', async () => {
  const s = newScore(), lane = addSideLane(s,'S',0,96).id;
  s.notes = [note('S'),note(lane)];
  s.notes[1].pitches[0].degree=3;
  s.timeMarks = [{id:'a',kind:'dynamic',text:'p',lane,at:0},{id:'b',kind:'comment',text:'C',lane,at:0},
    {id:'c',kind:'symbol',symbol,lane,at:0,end:96}];
  s.pageObjects = [box(lane,0)];
  mergeVoices(s,{lanes:['S',lane],start:0,end:96});
  const loaded = await reopen(s);
  assert.deepEqual(loaded.timeMarks.map(m=>m.lane),['S','S','S']);
  assert.equal(loaded.pageObjects[0].lane,'S');
});

test('inserting measures moves independent part layout and dot position', async () => {
  const s = lastBeat();
  ensurePartAnchors(s);
  const part = {id:'p',lanes:['S','A'],name:'SA'};
  s.linkedParts = [part];
  part.presentation = capturePartPresentation(editablePart(s,part));
  insertBlankMeasure(s,0,false);
  const loaded = await reopen(s);
  assert.equal(loaded.appearance['["rhythm-detail","S",1824,"dot"]'].placement.x,1);
  const view = editablePart(loaded,loaded.linkedParts[0]);
  assert.equal(view.layoutGaps[0].at,1824);
  assert.equal(view.pageObjects[0].at,1824);
  assert.equal(view.pageObjects[1].at,1440);
});

test('splitting a temporary voice remaps later layout to the new lane',async () => {
  const s = lastBeat(), lane = addSideLane(s,'S',768,1536).id;
  s.pageObjects[0].lane=s.timeMarks[0].lane=s.layoutGaps[0].lower=lane;
  splitTemporaryVoices(s,{lane,at:960},1152);
  const loaded=await reopen(s);
  const next=loaded.timeMarks[0].lane;
  assert.notEqual(next,lane);
  assert.equal(loaded.pageObjects[0].lane,next);
  assert.equal(loaded.layoutGaps[0].lower,next);
});

test('MusicXML skips hidden comments and reports nonportable objects', () => {
  const s=lastBeat();
  s.timeMarks.push({id:'h',kind:'comment',text:'private',printable:true,lane:'S',at:0,appearance:{visible:false}},
    {id:'c',kind:'symbol',symbol,lane:'S',at:0,end:96});
  const {xml,warnings}=exportMusicXML(s);
  assert.ok(!xml.includes('private'));
  for(const word of ['文本框','自定义','间距']) assert.ok(warnings.some(w=>w.includes(word)));
});

test('explicitly muted ramps stay silent on paste, overlap suppression is recalculated', () => {
  const s = newScore(), a={id:'a',kind:'rit.',from:0,to:96};
  placeTempoLine(s,a);
  const b={...a,id:'b'};
  placeTempoLine(s,b);
  assert.equal(b.playback,false);
  const c={...b,id:'c',from:96,to:192};
  placeTempoLine(s,c);
  assert.equal(c.playback,true);
  setTempoLinePlayback(s,b,false);
  const d={...b,id:'d',from:192,to:288};
  placeTempoLine(s,d);
  assert.equal(d.playback,false);
});

test('grace articulation and tie playback respect the selected detail', () => {
  const s=newScore();
  s.notes=[note('S')];
  s.notes[0].grace={before:{notes:['a','b'].map(id=>({id,value:48,pitches:[pitch],accent:true,staccato:true})),
    links:[{kind:'tie',id:'t',from:'a',to:'b',fromPitch:0,toPitch:0}]}};
  assert.equal(scoreTones(s).length,2);
  s.appearance={'["grace-line","S","before","t"]':{playback:false},'["grace","S","before","a",0]':{playback:false}};
  const tones=scoreTones(s).sort((a,b)=>a.start-b.start);
  assert.equal(tones.length,3);
  assert.ok(tones[0].level < tones[1].level);
});
