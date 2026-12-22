import assert from 'node:assert/strict';
import test from 'node:test';
import {documentSession} from '../dist/document-session.js';
import {changedEntry,pushHistory} from '../dist/edit-history.js';
import {entryPitchTarget,pitchChain} from '../dist/pitch-entry.js';
import {newScore,openScore,insertCopiedNotes,addSideLane} from '../dist/score.js';
import {saveSession,takeWorkspace,preloadRecovery} from '../dist/workspace-store.js';
import {planStep,runSteps} from '../dist/paste-plan.js';

const note=(id,at,length=96,lane='S')=>({id,lane,at,length,pitches:[{degree:1,octave:4,alter:0}]});

test('an unsaved or recovered dirty document always needs the close prompt',async()=>{
  const docs=documentSession(), d=docs.makeDocument(newScore()), saved=docs.makeDocument(newScore(),true);
  assert.ok(docs.dirtyDocument(d));
  assert.ok(!docs.dirtyDocument(saved));
  const map=new Map();
  const storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:storage});
  try {
    await preloadRecovery(); // Node has no IndexedDB, so this exercises the fallback.
    saveSession([saved,d],d.id,'',assert.fail);
    assert.equal(takeWorkspace().items.length,2);
    const restored=docs.restoreDocuments({startup:'restore',recover:true});
    assert.equal(restored.active.id,d.id);
    assert.ok(docs.dirtyDocument(restored.active));
    assert.ok(!docs.dirtyDocument(restored.items[0]));
    assert.equal(docs.restoreDocuments({startup:'blank',recover:true}).items.length,0);
    let failure=0;
    storage.setItem=()=>{throw Error('full')};
    saveSession([d],d.id,'',()=>failure++);
    assert.equal(failure,1);
  } finally { delete globalThis.localStorage; }
});

test('only the latest undo checkpoint holds page markup and every mode transition can be reversed',()=>{
  const undo=[],redo=[1];
  for(let n=0;n<150;n++)pushHistory(undo,{n,pages:[n]},redo);
  assert.equal(undo.length,100);
  assert.equal(undo[0].n,50);
  assert.equal(undo.filter(c=>c.pages).length,1);
  assert.equal(redo.length,0);
  const before={input:true,repitch:true,repitchIndex:0,repitchFinished:false,repitchSegment:false,chord:false};
  assert.equal(changedEntry(before,{...before}),undefined);
  for(const key of Object.keys(before))assert.equal(changedEntry(before,{...before,[key]:key==='repitchIndex'?1:!before[key]}),before);
});

test('batch paste handles separate lanes, preserves unselected holes and validates before writing',()=>{
  const s=newScore();
  s.notes=[note('a',0,384),note('b',0,384,'A')];
  insertCopiedNotes(s,[note('first',0),note('last',288),note('alto',0,96,'A'),note('second',96)]);
  assert.deepEqual(s.notes.filter(n=>n.lane==='S').map(n=>[n.at,n.length]).sort((a,b)=>a[0]-b[0]),[[0,96],[96,96],[192,96],[288,96]]);
  assert.equal(s.notes.find(n=>n.lane==='A'&&n.at===96).length,288);
  const side=addSideLane(s,'S',0,384);
  const original=JSON.stringify(s);
  assert.throws(()=>insertCopiedNotes(s,[note('ok',0),note('past',384,96,side.id)]));
  assert.equal(JSON.stringify(s),original);
  assert.doesNotThrow(()=>openScore(original));
});

test('paste planning isolates mismatches and keeps selection order',()=>{
  const plan={steps:[],issues:[]};
  planStep(plan,'a',()=>()=>({id:'a'}));
  planStep(plan,'b',()=>{throw Error('missing')});
  planStep(plan,'c',()=>()=>({id:'c'}));
  assert.deepEqual(plan.issues,['b：missing']);
  assert.deepEqual(runSteps(plan),[{id:'a'},{id:'c'}]);
});

test('pitch input uses the preceding sounding note at an empty end, and malformed ties terminate',()=>{
  const s=newScore(), a=note('a',0), b=note('b',96);
  s.notes=[a,b];
  const t={note:b,at:96,length:96,tail:[]};
  assert.equal(entryPitchTarget(s,{lane:'S',at:192},[t],undefined,false,0).token,t);
  s.spans=[{kind:'tie',from:'a',to:'b',pitch:0,targetPitch:0}];
  assert.equal(pitchChain(s,a,0,'from').note,b);
  s.spans.push({kind:'tie',from:'b',to:'a',pitch:0,targetPitch:0});
  assert.equal(pitchChain(s,a,0,'from').note,a);
});
