import {test} from 'node:test';
import assert from 'node:assert/strict';
import {newScore,addSideLane,writeNote} from '../dist/score.js';
import {audioSummary,midiChannels,exportMidi} from '../dist/audio-output.js';
import {writePastedPageObjects} from '../dist/page-paste.js';

test('MIDI preview counts sounding melodic tracks, including temporary parts, in the chosen interval',()=>{
  const s=newScore();
  s.lanes=Array.from({length:16},(_,i)=>({...s.lanes[0],id:'v'+i}));
  const side=addSideLane(s,'v0',384,768);
  for(const lane of s.lanes.filter(l=>l.id!=='v15')){
    writeNote(s,{lane:lane.id,at:384},[{degree:1,octave:4,alter:0}],96,0);
  }
  const mix=new Map(s.lanes.map(l=>[l.id,{volume:.8,solo:false,muted:false,sound:'piano'}]));
  const area={start:384,end:768,repeats:false};
  const tracks=audioSummary(s,area).melodic;
  assert.equal(midiChannels(tracks,mix),16);
  assert.equal(midiChannels(audioSummary(s,{start:0,end:384,repeats:false}).melodic,mix),0);
  assert.throws(()=>exportMidi(s,mix,false,area),/15/);
  for(const change of [{muted:true},{volume:0},{sound:'drums'}]){
    const preset=mix.get(side.id);
    mix.set(side.id,{...preset,...change});
    assert.equal(midiChannels(tracks,mix),15);
    assert.doesNotThrow(()=>exportMidi(s,mix,false,area));
    mix.set(side.id,preset);
  }
});

test('copying a shape with notes maps both anchors, copying just the shape falls back to the beat',()=>{
  const s=newScore(),cursor={at:384,lane:'A'};
  const pin={mode:'attach',at:0,lane:'S',page:1,key:'["pitch","a",0,0]',own:4,ref:4};
  const art={id:'link',kind:'text',mode:'beat',lane:'S',page:1,at:0,x:30,y:20,width:40,height:20,layer:1,
    layout:false,opacity:100,shape:'arrow',pin,endPin:{...pin,lane:'B',at:96,key:'["pitch","b",96,0]',x:60,y:60}};
  const lanes=new Map([['S','A'],['B','T']]);
  const [copy]=writePastedPageObjects(s,cursor,[art],1,cursor,0,lanes,new Map([['a','x'],['b','y']]));
  assert.deepEqual(JSON.parse(copy.pin.key),['pitch','x',384,0]);
  assert.deepEqual(JSON.parse(copy.endPin.key),['pitch','y',480,0]);
  assert.equal(copy.endPin.lane,'T');
  assert.equal(copy.endPin.at,480);
  const [loose]=writePastedPageObjects(s,cursor,[art],1,cursor,0,lanes);
  assert.equal(loose.pin.mode,'beat');
  assert.equal(loose.pin.key,undefined);
  assert.equal(art.pin.at,0);
});


import {scoreTones} from '../dist/playback.js';

test('four temporary rows keep their shares through rests, with independent chord scaling',()=>{
  const s=newScore(),pitch=degree=>({degree,octave:4,alter:0});
  const rows=Array.from({length:3},()=>addSideLane(s,'S',384,768));
  for(const at of [0,384,768])writeNote(s,{lane:'S',at},[pitch(1)],384,0);
  writeNote(s,{lane:rows[0].id,at:384},[pitch(3)],96,0);
  writeNote(s,{lane:'A',at:384},[pitch(2)],384,0);
  const tones=scoreTones(s),main=tones.find(t=>t.lane==='S'&&t.start===384);
  const base=tones.find(t=>t.start===0).level;
  const power=at=>tones.filter(t=>t.lane!=='A'&&t.start<=at&&at<t.end)
    .reduce((sum,t)=>sum+((t.levels?.filter(p=>p.at<=at).at(-1)?.level??t.level)/base)**2,0);
  assert.deepEqual([0,384,480,576,672,768].map(power),[1,.5,.25,.25,.25,1]);
  assert.equal(tones.find(t=>t.lane==='A').level,base);
  assert.equal(main.level,base/2);
  s.notes.find(n=>n.lane==='S'&&n.at===384).pitches.push(pitch(5));
  assert.ok(Math.abs(scoreTones(s).find(t=>t.lane==='S'&&t.start===384).level-base/Math.sqrt(8))<1e-8);
  s.lanes.find(l=>l.id==='S').fullNoteVolume=true;
  assert.equal(scoreTones(s).find(t=>t.lane==='S'&&t.start===384).level,base);
});
