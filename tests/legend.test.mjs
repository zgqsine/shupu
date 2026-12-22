import test from 'node:test';
import assert from 'node:assert/strict';
import { newScore, createTuplet, openScore, writeNote, defaultGroups, detachTie, tickEnd, dotted } from '../dist/score.js';
import { nearestOctave, beatFill } from '../dist/pitch-entry.js';
import { notation } from '../dist/notation.js';
import { tempoClock } from '../dist/tempo.js';
import { scoreTones } from '../dist/playback.js';

const p = (degree=1,octave=4) => ({ degree, octave, alter:0 });
const here = (at=0,lane='S') => ({lane,at});
const span = (start=0,end=384,at=0) => ({start,end,at});
const size = plan=>plan.reduce((sum,n)=>sum+dotted(n.value,n.dots),0);

test('nearest octave uses diatonic distance, also for altered pitches',()=>{
  for(let a=1;a<=7;a++)for(let b=1;b<=7;b++){
    const oct=nearestOctave({...p(a),alter:-2},b);
    assert.ok(Math.abs((oct-4)*7+b-a)<=3);
  }
  assert.equal(nearestOctave(p(1,0),7),0);
  assert.equal(nearestOctave(p(7,8),1),8);
});

test('beat fill respects groups, aligned starts, pickup, rests and occupied onsets',()=>{
  assert.deepEqual(defaultGroups(3,8),[3]);
  assert.deepEqual(defaultGroups(6,8),[3,3]);
  for(const [num,den,group] of [[4,4,96],[3,8,144],[6,8,144],[5,8,96]]){
    const s=newScore(num,den);
    for(let t=0;t<group;t+=6)assert.equal(size(beatFill(s,here(t))),group-t);
  }
  const s=newScore(6,8);
  assert.deepEqual(beatFill(s,here(24)).map(n=>n.value),[24,96]);
  assert.equal(size(beatFill(s,here(144))),144);
  assert.equal(size(beatFill(newScore(4,4,48),here())),48);
  writeNote(s,here(72),[p()],24,0);
  assert.equal(size(beatFill(s,here())),72);
  assert.throws(()=>beatFill(s,here(72)),/已有音符/);
});

test('deleting an automatic tie preserves chord siblings, lyrics and duration',()=>{
  const s=newScore();
  writeNote(s,here(336),[p(),p(3)],96,0);
  const note=s.notes[0];
  note.verses=[{number:1,text:'云'}];
  const links=notation(s).links.filter(l=>l.from.note.id===note.id);
  assert.equal(links.length,2);
  detachTie(s,'S',384,0);
  assert.equal(s.notes.length,2);
  assert.equal(tickEnd(s.notes[1]),432);
  assert.equal(s.notes[0].verses[0].text,'云');
  assert.deepEqual(s.spans.map(t=>t.pitch),[1]);
  assert.equal(scoreTones(s).length,3);
  detachTie(s,'S',384,1);
  assert.equal(s.spans.length,0);
  assert.equal(scoreTones(s).length,4);
});

test('fermata stretches the shared clock once including repeats, disabled marks and barlines',()=>{
  const s=newScore();
  for(const lane of ['S','A']){
    writeNote(s,here(0,lane),[p()],96,0);
    s.notes.find(n=>n.lane===lane).fermata=true;
  }
  const plan=[span(),span(0,384,384)];
  const c=tempoClock(s,plan);
  const beat=60/s.tempo;
  assert.ok(Math.abs(c.secondsAt(768)-9*beat)<1e-7);
  for(const tick of [0,48,96,384,477,725,768])assert.ok(Math.abs(c.tickAt(c.secondsAt(tick))-tick)<1e-6);
  s.appearance=Object.fromEntries(s.notes.map(n=>[JSON.stringify(['mark',n.id,'fermata',null,null]),{playback:false}]));
  assert.ok(Math.abs(tempoClock(s,plan).secondsAt(768)-8*beat)<1e-7);
  s.boundaries={1:{fermata:true}};
  assert.ok(Math.abs(tempoClock(s,plan).secondsAt(768)-9*beat)<1e-7);
});

test('breath shortens only its voice and never interrupts a tied continuation',()=>{
  const s=newScore();
  for(const lane of ['S','A'])writeNote(s,here(0,lane),[p()],96,0);
  const n=s.notes.find(n=>n.lane==='S');
  n.breath=true;
  const tones=scoreTones(s);
  assert.ok(tones.find(t=>t.lane==='S').end<96);
  assert.equal(tones.find(t=>t.lane==='A').end,96);
  writeNote(s,here(96),[p()],96,0);
  s.spans.push({kind:'tie',from:n.id,to:s.notes.find(a=>a.at===96).id,pitch:0,targetPitch:0});
  assert.equal(scoreTones(s).find(t=>t.lane==='S').end,192);
});

test('forte, stronger levels and accents retain separate gains',()=>{
  const s=newScore();
  writeNote(s,here(),[p()],96,0);
  const n=s.notes[0];
  let prior=0;
  for(const mark of 'pppp ppp pp p mp mf f ff fff ffff'.split(' ')){
    n.dynamic=mark;
    const gain=scoreTones(s)[0].level;
    assert.ok(gain>prior);
    prior=gain;
  }
  n.accent=true;
  assert.ok(scoreTones(s)[0].level>prior);
});

test('fill uses the written length inside a tuplet and stops at the next nested group',()=>{
  const s=newScore();
  createTuplet(s,here(),96,0,3);
  const plan=beatFill(s,here(32));
  assert.equal(size(plan),96);
  let end=32;
  for(const n of plan)end=writeNote(s,here(end),[p()],n.value,n.dots);
  assert.equal(end,96);
  assert.doesNotThrow(()=>openScore(JSON.stringify(s)));
  const other=newScore();
  createTuplet(other,here(48),48,0,3);
  assert.equal(size(beatFill(other,here())),48);
});

test('split continuation for X remains independent when reopened',()=>{
  const s=newScore();
  writeNote(s,here(336),[],96,0,true);
  detachTie(s,'S',384,0);
  const restored=openScore(JSON.stringify(s));
  assert.equal(restored.notes.length,2);
  assert.ok(restored.notes.every(n=>n.unpitched&&!n.unpitchedContinuation));
  assert.equal(notation(restored).links.length,0);
});
