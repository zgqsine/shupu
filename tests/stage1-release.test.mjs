import {test} from 'node:test';
import assert from 'node:assert/strict';
import {newScore,writeNote,openScore,setBoundaryStyle} from '../dist/score.js';
import {audioDuration,encodeWav,exportMidi,frameBudget} from '../dist/audio-output.js';
import {exportJPWABC} from '../dist/jpwabc-export.js';
import {editablePart,ensurePartAnchors,mergePartEdit} from '../dist/linked-parts.js';
import {documentSession} from '../dist/document-session.js';
import {decode,recoveryIssues} from '../dist/workspace-store.js';
import {openProjectFile,writeProjectFile} from '../dist/project-file.js';

test('a damaged recovery row keeps its raw data and does not hide another tab',()=>{
  const raw='{bad';
  const before=recoveryIssues.length;
  const saved=decode({index:{items:[{id:'1'},{id:'2'}]},rows:new Map([['1',raw],['2',JSON.stringify(newScore())]])});
  assert.deepEqual(saved.items.map(r=>r.id),['2']);
  assert.equal(recoveryIssues[before].raw,raw);
  recoveryIssues.splice(before);
});

test('gain, pan, mute and solo survive part editing, saving and session creation',async()=>{
  const s=newScore(),p={id:'p',lanes:['S'],name:'S'};
  ensurePartAnchors(s);s.linkedParts=[p];
  s.lanes[1].mix={volume:1.5,muted:true,solo:false,pan:-.5};
  const v=editablePart(s,p);
  v.lanes[0].mix={volume:.224,muted:false,solo:true,pan:.58};
  v.output={volume:.91,muted:true};
  const saved=await writeProjectFile(mergePartEdit(s,p.id,v));
  const loaded=await openProjectFile(new Blob([saved]));
  const doc=documentSession().makeDocument(loaded,true);
  assert.deepEqual(doc.mix.get('S'),v.lanes[0].mix);
  assert.deepEqual(doc.mix.get('A'),s.lanes[1].mix);
  assert.deepEqual(loaded.output,v.output);
  doc.mix.get('S').pan=0;
  assert.equal(loaded.lanes[0].mix.pan,.58);
  loaded.lanes[0].mix.pan=5;
  assert.throws(()=>openScore(JSON.stringify(loaded)));
});

test('a hairpin anchored twice on a long note is counted and located in JP-Word report',()=>{
  const s=newScore();writeNote(s,{lane:'S',at:0},[{degree:1,octave:4,alter:0}],384,0);
  const id=s.notes[0].id;
  s.spans=[{kind:'crescendo',from:id,to:id,fromAt:0,toAt:192}];
  const result=exportJPWABC(s);
  const notice=result.warnings.find(w=>w.includes('渐强渐弱'));
  assert.match(notice,/^1 条/);
  assert.deepEqual(result.details.get(notice),[{kind:'span',index:0}]);
});
test('partial music range clips held notes, honours tempo and optional repeats',async()=>{
  const s=newScore();s.tempo=120;
  writeNote(s,{lane:'S',at:0},[{degree:1,octave:4,alter:0}],384,0);
  setBoundaryStyle(s,1,'repeat-end');
  const area={start:96,end:288,repeats:false};
  assert.equal(audioDuration(s,area),1);
  assert.equal(audioDuration(s,{...area,repeats:true}),2);
  const data=Buffer.from(await exportMidi(s,new Map(),false,area).blob.arrayBuffer());
  assert.ok(data.includes(Buffer.from([0x90])));
  assert.throws(()=>audioDuration(s,{...area,end:0}));
  assert.equal(Math.floor(frameBudget/44100-.12),544);
});

test('PCM24 and floating point keep low-level detail, mono averages stereo and pads odd data',async()=>{
  const mock={length:1,sampleRate:48000,numberOfChannels:2,getChannelData:c=>Float32Array.of(c?0:2**-18)};
  const bytes=async(bits,ch)=>Buffer.from(await encodeWav(mock,bits,ch).arrayBuffer());
  const pcm=await bytes(24,1);
  assert.equal(pcm.readUInt32LE(24),48000);
  assert.equal(pcm.readUInt32LE(40),3);
  assert.equal(pcm.readIntLE(44,3),16);
  assert.equal(pcm.length,48);
  const float=await bytes(32,2);
  assert.equal(float.readUInt16LE(20),3);
  assert.equal(float.readFloatLE(56),2**-18);
  assert.equal(float.readFloatLE(60),0);
});
