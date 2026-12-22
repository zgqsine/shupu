import assert from 'node:assert/strict';
import test from 'node:test';
import {newScore, notationDefaults, openScore, writeNote, insertBlankMeasure, deleteMeasures} from '../dist/score.js';
import {artwork, linear, refPoint, sector, shapes} from '../dist/shapes.js';
import {validPageObject} from '../dist/page-objects.js';
import {engrave} from '../dist/engrave.js';

const read = s=>openScore(JSON.stringify(s));
const render = s=>engrave(s,{at:0,lane:'S'},null).pages;
const doc = ()=>({...newScore(), rules:{...notationDefaults}});
const pin = {mode:'page',page:1,at:0,own:0,ref:4};
const obj = {id:'outline',kind:'text',mode:'page',at:0,page:1,x:60,y:90,width:80,height:50,
  layer:1,layout:false,runs:[],opacity:75,pin,shape:'arrow',endPin:{...pin,x:140,y:140}};
test('shape ports follow the outline and narrow sectors stay reachable',()=>{
  const corner=refPoint(80,40,0,'oval');
  assert.ok(Math.abs(((corner.x-40)/40)**2+((corner.y-20)/20)**2-1)<1e-7);
  assert.deepEqual(refPoint(80,40,4,'oval',135),{x:40,y:20});
  assert.equal(sector(3,3,5,5),4);
  assert.equal(sector(220,22,40,11),8);
  assert.equal(sector(220,22,40,0),5);
  assert.equal(sector(80,80,50,21,5),5);
  assert.equal(sector(80,80,50,21,8),8);
});
test('graphical objects and independent endpoints round trip without altering musical data',()=>{
  const s=doc();
  s.pageObjects=[obj,{...obj,id:'oval',shape:'oval',endPin:undefined,pin:{...pin,key:'outline',mode:'attach',path:.5}}];
  const loaded=read(s);
  assert.deepEqual(loaded.pageObjects,JSON.parse(JSON.stringify(s.pageObjects)));
  assert.match(render(loaded),/class="graphic"/);
  assert.equal(validPageObject({...obj,endPin:{...obj.endPin,x:NaN}}),false);
  assert.equal(validPageObject({...obj,shape:'unknown'}),false);
  for(const key of Object.keys(shapes).filter(k=>!['text','image'].includes(k))){
    const svg=artwork({shape:key,points:[{x:0,y:1},{x:1,y:0}]},80,linear(key)?-16:44);
    assert.match(svg,/<(path|rect|ellipse) /);
    assert.doesNotMatch(svg,/NaN|undefined|Infinity/);
  }
});
test('manual multirest uses the configured minimum, hides no sounding part and expands locally',()=>{
  const s=doc();
  s.measures[0].foldSettings={enabled:true};
  assert.doesNotMatch(render(s),/class="multi-rest"/);
  s.rules.minRests=1;
  assert.match(render(read(s)),/1 小节休止/);
  s.rules.minRests=2;
  s.measures[1].foldSettings={enabled:true};
  assert.match(render(read(s)),/2 小节休止/);
  writeNote(s,{lane:'A',at:384},[{degree:2,octave:4,alter:0}],96,0);
  assert.doesNotMatch(render(s),/2 小节休止/);
  s.lanes[1].display='hide';
  assert.match(render(s),/2 小节休止/);
  s.measures[0].foldSettings.enabled=false;
  assert.doesNotMatch(render(s),/2 小节休止/);
});
test('prefix, left and right lyric braces are separately addressable',()=>{
  const s=doc();
  writeNote(s,{lane:'S',at:0},[{degree:2,octave:4,alter:0}],96,0);
  s.notes[0].verses=[{number:1,text:'春',prefix:'（１）',brace:'both',rows:2},{number:2,text:'秋'}];
  const svg=render(read(s)).replaceAll('&quot;','"');
  for(const part of ['prefix','open','close']) assert.ok(svg.includes('"part":"'+part+'"'),part);
  assert.match(svg,/（１）/);
});
test('the end of a line follows a beat through measure insertions independently of its free start',()=>{
  const s=doc();
  const endPin={...pin,mode:'attach',key:JSON.stringify(['pitch','p',384,0]),at:384,lane:'S',x:8,y:6};
  s.pageObjects=[structuredClone({...obj,endPin})];
  insertBlankMeasure(s,0,false);
  const line=read(s).pageObjects[0];
  assert.equal(line.x,obj.x);
  assert.equal(line.endPin.at,768);
  assert.equal(JSON.parse(line.endPin.key)[2],768);
  deleteMeasures(s,[0]);
  assert.equal(read(s).pageObjects[0].endPin.at,384);
  deleteMeasures(s,[1]);
  assert.equal(read(s).pageObjects[0].endPin.mode,'page');
});

import {vertices,resolveNodes,nodePath} from '../dist/path-shapes.js';
import {builtinSymbols} from '../dist/custom-symbols.js';
import {scoreTones} from '../dist/playback.js';

test('lyric prefixes use a shared right edge outside the opening brace, including lower rows',()=>{
  const s=doc();
  writeNote(s,{lane:'S',at:0},[{degree:2,octave:4,alter:0}],96,0);
  s.notes[0].verses=[{number:1,text:'春',prefix:'1.',brace:'open',rows:3},
    {number:2,text:'吹过',prefix:'（男）'},{number:3,text:'秋',prefix:'3.'}];
  const svg=render(read(s));
  const positions=[...svg.matchAll(/<text x="([^"]+)"[^>]*text-anchor="end" class="lyric">/g)].map(m=>+m[1]);
  assert.equal(positions.length,3);
  assert.equal(new Set(positions).size,1);
});
test('grace marcato stays on the grace note and respects its own playback switch',()=>{
  const s=doc();
  writeNote(s,{lane:'S',at:0},[{degree:2,octave:4,alter:0}],96,0);
  const n=s.notes[0];
  n.grace={before:{notes:[{id:'g',value:24,pitches:[{degree:4,octave:4,alter:0}],
    customMarks:[{...builtinSymbols.get('marcato'),id:'grace-attack'}]}]}};
  assert.match(render(read(s)),/grace-attack/);
  const a=scoreTones(s);
  s.appearance={[JSON.stringify(['custom-symbol',n.id,'grace-attack'])]:{playback:false}};
  const b=scoreTones(read(s));
  assert.ok(a[0].level>b[0].level);
  assert.equal(a[1].level,b[1].level);
  n.grace.before.notes[0].customMarks[0].size=-2;
  assert.throws(()=>read(s));
});
test('node paths follow the two endpoints or use a separate beat and survive project loading',()=>{
  const s=doc(),k={...pin,x:5,y:-11,mode:'beat',lane:'S',at:384};
  const list=vertices([{x:10,y:20},{x:40,y:10,pin:k},{x:90,y:70}]);
  s.pageObjects=[{...obj,vertices:list,shape:'smooth'}];
  insertBlankMeasure(s,0,false);
  const line=read(s).pageObjects[0];
  assert.equal(line.vertices[1].pin.at,768);
  const pts=resolveNodes(line.vertices,100,50);
  assert.deepEqual([pts[1].x,pts[1].y],[40,-10]);
  assert.equal(resolveNodes(list,100,50,p=>p)[1].x,5);
  assert.match(artwork(line,100,50),/C[^"]+40 -10C/);
  assert.equal(nodePath({shape:'arc'},[{x:0,y:0},{x:40,y:-22},{x:80,y:0}]),'M0 0Q40 -44 80 0');
  assert.match(nodePath({shape:'closed'},pts),/Z$/);
  list[1].incoming={x:NaN,y:4};
  assert.equal(validPageObject({...obj,vertices:list}),false);
});
test('smooth, cubic and closed paths remain finite for coincident or vertical nodes',()=>{
  for (const shape of ['smooth','curve','bend','leader','closed','arch']){
    const list=vertices([{x:5,y:3},{x:5,y:3,incoming:{x:1,y:-2}},{x:5,y:100}]);
    const svg=artwork({shape,vertices:list,endArrow:true},0,97);
    assert.doesNotMatch(svg,/NaN|undefined|Infinity/);
  }
});

import {insertPathNode} from '../dist/path-shapes.js';

test('inserting a node follows the curve and preserves its two halves',()=>{
  const nodes=[{x:0,y:0,outgoing:{x:0,y:100}}, {x:100,y:0,incoming:{x:0,y:100}}, {x:50,y:65}];
  const {at,points}=insertPathNode({shape:'curve'},nodes,{x:50,y:75});
  assert.equal(at,1);
  assert.deepEqual([points[1].x,points[1].y],[50,75]);
  assert.deepEqual(points[1].incoming,{x:-25,y:0});
  assert.deepEqual(points[1].outgoing,{x:25,y:0});
  assert.equal(points[0].outgoing.y,50);
  assert.equal(nodes[0].outgoing.y,100);
  const closed=insertPathNode({shape:'closed'},[{x:0,y:0},{x:100,y:0},{x:100,y:100}],{x:50,y:50});
  assert.equal(closed.at,3);
});

test('changing vertex count retains follow-start and follow-end on existing nodes',()=>{
  const old=vertices([{x:0,y:0},{x:20,y:0,t:0},{x:80,y:0,t:1},{x:100,y:0}]);
  const nodes=resolveNodes(old,100,0);
  const {points}=insertPathNode({shape:'bend'},nodes,{x:50,y:0});
  assert.deepEqual(resolveNodes(vertices(points),200,0).map(p=>p.x),[0,20,100,180,200]);
});

test('removing a middle pin measure uses the relative path instead of treating offsets as page coordinates',()=>{
  const s=doc(), middle={...pin,x:5,y:-11,mode:'beat',lane:'S',at:384};
  s.pageObjects=[{...obj,shape:'smooth',vertices:vertices([{x:0,y:0},{x:40,y:25,pin:middle},{x:80,y:50}])}];
  deleteMeasures(s,[1]);
  const restored=read(s).pageObjects[0];
  assert.equal(restored.vertices[1].pin,undefined);
  assert.equal(resolveNodes(restored.vertices,80,50)[1].x,40);
});
