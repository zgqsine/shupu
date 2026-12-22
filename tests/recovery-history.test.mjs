import test from 'node:test';
import assert from 'node:assert/strict';
import { newScore, tiedPitchEditor } from '../dist/score.js';
import { readWorkspace, saveWorkspace, workspaceStore } from '../dist/recovery.js';
import { PitchHistory } from '../dist/pitch-history.js';

function storage() {
  const data = new Map();
  const writes = [];
  return {data,writes,
    getItem:key=>data.get(key) ?? null,
    setItem(key,value){ if (this.fail === key) throw Error('quota'); writes.push(key); data.set(key,value); },
    removeItem:key=>data.delete(key)};
}
const doc = id => ({id, master:newScore(),partOrder:[],revision:0});

test('Recovery loads legacy sessions, updates just one score and keeps tab metadata',()=>{
  const s = storage();
  const a = doc('a'), b = doc('b');
  s.setItem('shupu-documents-v1',JSON.stringify({items:[a],active:a.id}));
  assert.deepEqual(readWorkspace(s).items[0].master,a.master);
  a.baseline = JSON.stringify(a.master);
  saveWorkspace(s,[a,b],a.id,'');
  assert.equal(readWorkspace(s).items[0].dirty,false);
  s.writes.length = 0;
  b.master.title = '变更';
  b.revision++;
  saveWorkspace(s,[a,b],a.id,'');
  assert.equal(s.writes.length,1);
  assert.deepEqual(readWorkspace(s).items[1].master,b.master);
  s.writes.length = 0;
  b.partOrder.push('alto');
  saveWorkspace(s,[b,a],b.id,'alto');
  assert.deepEqual(s.writes,[workspaceStore]);
  assert.deepEqual(readWorkspace(s).items[0].partOrder,['alto']);
  s.fail = workspaceStore;
  const keys = [...s.data.keys()];
  assert.throws(()=>saveWorkspace(s,[a,b,doc('c')],a.id,''), /quota/);
  assert.deepEqual([...s.data.keys()],keys);
  assert.equal(readWorkspace(s).active,b.id);
  s.fail = undefined;
  saveWorkspace(s,[a],a.id,'');
  assert.equal(s.data.size,keys.length-1);
});

test('Pitch history records a chord only once and restores both ends of a tie plus grace notes',()=>{
  const s = newScore();
  s.notes = [0,1,2].map(i=>({id:String(i),lane:'S',at:i*96,length:96,pitches:[{degree:1,octave:4,alter:0},{degree:3,octave:4,alter:0}]}));
  s.notes[0].grace={before:{notes:[{pitches:[{degree:1,octave:5,alter:0}]}]}};
  s.spans=[{kind:'tie',from:'0',to:'1',pitch:0,targetPitch:0}];
  const original = structuredClone(s);
  const history = new PitchHistory();
  const apply = tiedPitchEditor(s,new Set(),n=>history.capture(n));
  apply(s.notes[0],0,p=>p.degree++);
  apply(s.notes[0],1,p=>p.degree++);
  s.notes[0].grace.before.notes[0].pitches[0].degree++;
  const edited = structuredClone(s);
  assert.equal(history.notes.size,2);
  const redo = history.restore(s);
  assert.deepEqual(s,original);
  redo.restore(s);
  assert.deepEqual(s,edited);
});
