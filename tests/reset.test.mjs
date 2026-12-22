import test from 'node:test';
import assert from 'node:assert/strict';
import {allIds, preferredIds, specs, localChanges, restoreLocal, applyLocal, profileKeys} from '../dist/settings-registry.js';
import {historyOnly} from '../dist/workspace-store.js';
import {recoveryChanges} from '../dist/settings-data.js';

function memory(values) {
  const entries = new Map(Object.entries(values));
  return {
    get length(){return entries.size;},
    key:i=>[...entries.keys()][i],
    getItem:k=>entries.get(k)??null,
    setItem:(k,v)=>entries.set(k,v),
    removeItem:k=>entries.delete(k)
  };
}
test('reset registry backs up positions, colors, placements and keeps private work out of profiles',()=>{
  assert.equal(new Set(allIds).size,allIds.length);
  const keys=profileKeys(new Set(['personal','settings']),['力度记号']);
  for(const key of ['shupu.more.力度记号','draw-box','draw-mode','draw-floating','shupu-nav-columns','shupu-recent-colors'])assert.ok(keys.includes(key));
  assert.equal(keys.length,new Set(keys).size);
  assert.ok(!keys.some(k=>/documents|autorecovery|recovery/.test(k)));
  for(const s of specs)if(s.warning)assert.ok(!preferredIds.includes(s.id));
  for(const id of ['prefs','shortcuts','stars','fonts','colors'])assert.ok(!preferredIds.includes(id));
});
test('independent reset and undo of toolbar and palette sections',()=>{
  const t='shupu-toolbar-layout-v1', p='shupu-palette-symbol-order';
  const store=memory({[t]:'{"notation":[1],"playback":[2]}',[p]:'{"收藏":[3],"custom:a":[4]}','shupu.more.形状':'[]','shupu.more.custom:a':'[]'});
  const ids=new Set(['notation','order']);
  const before=applyLocal(store,localChanges(ids,store,'prefix:'));
  assert.deepEqual(JSON.parse(store.getItem(t)),{playback:[2]});
  assert.deepEqual(JSON.parse(store.getItem(p)),{'custom:a':[4]});
  assert.equal(store.getItem('shupu.more.形状'),null);
  assert.equal(store.getItem('shupu.more.custom:a'),'[]');
  store.setItem(t,'{"playback":[5]}');
  applyLocal(store,restoreLocal(before,ids,store));
  assert.deepEqual(JSON.parse(store.getItem(t)),{notation:[1],playback:[5]});
  assert.deepEqual(JSON.parse(store.getItem(p)),{'收藏':[3],'custom:a':[4]});
});
test('factory scope is limited to known settings, legacy keys and this workspace',()=>{
  const store=memory({'shupu-other':'x','other:data:1':'y','here:data:1':'mine','shupu-documents-v2':'z','draw-mode':'beat','shupu.more.形状':'[]'});
  applyLocal(store,localChanges(new Set(allIds),store,'here:'));
  assert.equal(store.length,2);
  assert.equal(store.getItem('shupu-other'),'x');
  assert.equal(store.getItem('other:data:1'),'y');
});
test('a quota error does not leave half-applied settings',()=>{
  const store=memory({a:'old',b:'old'});
  const set=store.setItem;
  store.setItem=(k,v)=>{if(v==='overflow')throw Error('quota');set(k,v);};
  assert.throws(()=>applyLocal(store,new Map([['a',null],['b','overflow']])),/quota/);
  assert.equal(store.getItem('a'),'old');
  assert.equal(store.getItem('b'),'old');
});
test('deleting sessions or history preserves the bodies still used by the other',()=>{
  const items=(...names)=>names.map(n=>({key:'body:'+n}));
  const rows=new Map([['index:s',{items:items('shared','latest'),past:[{items:items('shared','past')}]}],
    ['body:shared','1'],['body:past','2'],['body:latest','3'],['index',{items:[{id:'legacy'}]}],['score:legacy','4']]);
  const history=recoveryChanges(rows,false,true);
  assert.deepEqual(history.get('index:s').past,[]);
  assert.ok(!history.has('body:shared')&&!history.has('body:latest'));
  assert.ok(history.has('body:past')&&history.has('score:legacy'));
  const latest=recoveryChanges(rows,true,false);
  assert.deepEqual(latest.get('index:s').items,[]);
  assert.ok(historyOnly(latest.get('index:s')));
  const removePast=recoveryChanges(new Map([['index:s',latest.get('index:s')]]),false,true);
  assert.ok(removePast.has('index:s') && removePast.get('index:s')===undefined);
  assert.ok(latest.has('body:latest')&&!latest.has('body:shared')&&!latest.has('body:past')&&!latest.has('score:legacy'));
  const all=recoveryChanges(rows,true,true);
  assert.equal(all.size,rows.size);
  assert.ok([...all.values()].every(v=>v===undefined));
});
