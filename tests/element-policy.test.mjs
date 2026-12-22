import test from 'node:test';
import assert from 'node:assert/strict';
import { elementPolicy, policyFor, canDeleteElement, canCutElement } from '../dist/element-policy.js';
import { appearanceKey } from '../dist/elements.js';
import { mapAppearanceKey } from '../dist/element-keys.js';

const note = { id: 'n', at: 96 }, voice = { lane: 'S', at: 96 };
const samples = {
  pitch: {...note, index:0}, extension:note, 'rhythm-detail': {...note, field:'dot'},
  tuplet:{id:'group'}, grace:{id:'n',note:'a',side:'before',index:1},
  'grace-line':{id:'n',link:'l',side:'before'}, 'grace-attach':{id:'n',side:'after'},
  'lyric-hyphen':{id:'n',verse:1}, span:{index:0}, 'generated-tie':{...note,pitch:0},
  mark:{id:'n',field:'accent'}, 'time-mark':{id:'timed'}, 'custom-symbol':{note:'n',id:'mark'},
  'chord-symbol':{id:'am'}, 'tempo-mark':{id:'speed'}, 'tempo-line':{id:'slower'},
  route:{id:'fine',index:0}, barline:{index:2}, 'bar-fermata':{index:2}, break:{index:1},
  ending:{index:0}, 'layout-gap':{id:'gap'}, 'page-object':{id:'image'}, folio:{index:1},
  'measure-number':{index:2}, 'lane-name':{...voice,field:'shortName'},
  'divisi-brace':{...voice,side:'start'}, 'staff-bracket':{id:'bracket',first:1,last:2},
  'staff-guide':{index:1}, signature:{index:0,field:'key',header:true}, header:{field:'title'}
};
test('every registered element has an example and an unambiguous key across part round trips',()=>{
  assert.deepEqual(Object.keys(elementPolicy).sort(), Object.keys(samples).sort());
  const keys=new Set();
  for(const [kind,details] of Object.entries(samples)){
    const pick={kind,...details};
    const policy=policyFor(pick);
    assert.ok(policy.label && policy.anchor && policy.playback && policy.position && policy.deletion,kind);
    assert.equal(typeof policy.layout,'boolean');
    assert.ok(!canCutElement(pick) || (canDeleteElement(pick,()=>false) && policy.copy==='content'),kind);
    const key=appearanceKey(pick);
    assert.ok(!keys.has(key),kind);
    keys.add(key);
    const saved=mapAppearanceKey(key,t=>'t'+t,n=>'b'+n);
    assert.equal(mapAppearanceKey(saved,t=>Number(t.slice(1)),n=>Number(n.slice(1))),key);
  }
});
test('protected objects and rhythm subtypes have distinct edit semantics',()=>{
  const dot={kind:'rhythm-detail',...samples['rhythm-detail']}, beam={...dot,field:'beam'};
  assert.ok(canCutElement(dot));
  assert.ok(!canCutElement(beam));
  assert.equal(policyFor(beam).position,'vertical');
  assert.ok(canDeleteElement({kind:'generated-tie',...samples['generated-tie']},()=>false));
  for (const kind of ['header','signature'])
    assert.equal(canDeleteElement({kind,...samples[kind]},()=>false),false);
  assert.equal(canDeleteElement({kind:'signature',index:1,field:'key'},()=>true),true);
  for(const kind of ['folio','staff-guide','lane-name','divisi-brace','grace-attach']){
    assert.equal(elementPolicy[kind].copy,'appearance');
    assert.equal(elementPolicy[kind].deletion,'hide');
  }
});
test('unsupported keys and deleted anchors never map to a new first bar',()=>{
  assert.equal(mapAppearanceKey('["staff-guide",4]',n=>n,()=>-1),undefined);
  assert.equal(mapAppearanceKey('["pitch","n",96,0]',()=>undefined,n=>n),undefined);
  assert.equal(mapAppearanceKey('[bad',n=>n,n=>n),undefined);
});
