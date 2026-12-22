import test from 'node:test';
import assert from 'node:assert/strict';
import { newScore, openScore, measureTable, measureAt, tonicAt } from '../dist/score.js';
import { engrave, appearanceKey, rhythmDetailPick } from '../dist/engrave.js';
import { notation, connected } from '../dist/notation.js';
import { focusScroll } from '../dist/viewport-focus.js';
test('prepared bar lookup retains exact boundary and end behavior',()=>{
 const s=newScore();s.measures=[{length:384},{length:384,key:{degree:1,fifths:2}}];
 const bars=measureTable(s);
 assert.equal(measureAt(bars,383).index,0);
 assert.equal(measureAt(bars,384).index,1);
 assert.equal(tonicAt(s,384,bars),2);
 assert.equal(measureAt(bars,768),undefined);
});
test('focus scroll keeps visible objects stable and maximizes visible objects before movement',()=>{
 const view={x:20,y:100,width:100,height:100,maxX:500,maxY:500};
 assert.deepEqual(focusScroll([{left:40,right:60,top:120,bottom:140}],view),{x:20,y:100});
 assert.deepEqual(focusScroll([{left:90,right:130,top:205,bottom:225}],view),{x:30,y:125});
 const boxes=[{left:40,right:60,top:20,bottom:30},{left:40,right:60,top:280,bottom:290},{left:42,right:62,top:310,bottom:320}];
 assert.deepEqual(focusScroll(boxes,view),{x:20,y:220});
});
test('derived rhythm marks, lyric hyphen, grace attachment and folio have stable editable identities',()=>{
 const s=newScore();s.lanes=s.lanes.slice(0,1);s.measures=[{length:384}];
 const pitch={degree:3,octave:4,alter:0};
 s.notes=[
  {id:'a',lane:'S',at:0,length:72,value:48,dots:1,pitches:[pitch],verses:[{number:1,text:'he',syllabicNext:true}],grace:{before:{notes:[{id:'g1',value:24,dots:1,pitches:[pitch]},{id:'g2',value:24,pitches:[pitch]}]}}},
  {id:'b',lane:'S',at:72,length:24,value:24,pitches:[pitch],verses:[{number:1,text:'llo'}]},
  {id:'c',lane:'S',at:96,length:24,value:24,pitches:[pitch]},
 ];
 s.pageLayouts={1:{folioLabel:'A'}};
 const t=notation(s).tokens.find(x=>x.note.id==='a');
 const dp=rhythmDetailPick(t,'dot'), bp=rhythmDetailPick(t,'beam');
 s.appearance={[appearanceKey(dp)]:{placement:{x:3,y:2}},[appearanceKey(bp)]:{placement:{y:4}}};
 const restored=openScore(JSON.stringify(s));
 const svg=engrave(restored,{lane:'S',at:0},null).pages;
 for(const type of ['rhythm-detail','lyric-hyphen','grace-attach','folio'])assert.ok(svg.includes('&quot;'+type+'&quot;'),type);
 assert.match(svg,/data-beam-shift="4"/);
 assert.match(svg,/class="folio"[^>]*>A<\/text>/);
 const [a,b]=notation(restored).byLane.get('S');
 assert.ok(connected(a,b,1));
});
