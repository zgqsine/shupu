import test from 'node:test';
import assert from 'node:assert/strict';
import {musicIndex,parseMusic,matchMusic,selectedText} from '../dist/music-search.js';
import {newScore,openScore,setKeySignature,keyCaption,notationDefaults} from '../dist/score.js';
import {editablePart,mergePartEdit,ensurePartAnchors} from '../dist/linked-parts.js';
import {describeInterval,byInterval} from '../dist/key-interval.js';
import {tutorialScore} from '../dist/score-review.js';
import {engrave} from '../dist/engrave.js';
import {exportMusicXML} from '../dist/musicxml-export.js';
import {normalizeSearch,keyName} from '../dist/shortcuts.js';
const read=s=>openScore(JSON.stringify(s));
const score=()=>({...newScore(),rules:{...notationDefaults}});
const add=(s,d,at=0,lane='S',length=96,alter=0,octave=4)=>{
  const n={id:'n'+s.notes.length,lane,at,length,pitches:d>0?[{degree:d,octave,alter}]:[],placeholder:d==='?'||undefined,unpitched:d==='X'||undefined};
  s.notes.push(n);return n;
};
const find=(s,text,opt={})=>matchMusic(musicIndex(s),parseMusic(text),opt).filter(r=>r.lane==='S');
const render=s=>engrave(s,{lane:'S',at:0},null).pages;
test('query syntax: chained ties, freely ordered suffixes and signs',()=>{
 const [a,b,c]=parseMusic('#(1/1//). 𝄫2,')[0];
 assert.deepEqual([a.next,a.length,b.tie,b.tones[0].sign,b.length,c.tones[0].sign,c.tones[0].oct],[true,48,true,1,36,-2,-1]);
 assert.equal(parseMusic('♮2𝄪3bb4x5b6N7')[0].length,6);
 for(const v of ['{1/2/3/}','{3;1/2/3/}','{3:2;1/2/3/}'])assert.equal(parseMusic(v)[0][0].length,32);
 for(const v of ['(12)','1-/','(11','{3;}','X....','[1]','<12>'])assert.throws(()=>parseMusic(v));
});
test('ties and rests are logical events with optional written matching',()=>{
 const s=score();const a=add(s,1),b=add(s,1,96);add(s,2,384);
 s.spans.push({kind:'tie',from:a.id,to:b.id,pitch:0,targetPitch:0});
 assert.equal(find(s,'1-0-2',{duration:true})[0].picks.length,5);
 assert.equal(find(s,'112').length,0);
 assert.equal(find(s,'(11)002',{duration:true,strict:true}).length,1);
 assert.equal(find(s,'0').length,2);
 assert.equal(find(s,'0',{strict:true}).length,13);
 assert.equal(find(s,'X-X',{rhythm:true,rest:'skip'}).length,1);
});
test('generated ties and exact durations round-trip through reading a passage',()=>{
 const s=score();add(s,3,0,'S',288);add(s,4,288,'S',192);
 const idx=musicIndex(s),sel=new Map(idx.notes.filter(n=>n.lane==='S'&&n.pitches.length).map(n=>[n.id,new Set([0])]));
 const text=selectedText(idx,sel);
 assert.equal(text,'3-- (4 4)');
 assert.equal(find(s,text,{duration:true,strict:true}).length,1);
 assert.equal(find(s,'34').length,1);
});
test('pending notes require a wildcard in melody and count as notes in rhythm',()=>{
 const s=score();add(s,'?');add(s,'X',96);add(s,3,192);
 assert.equal(find(s,'?X3').length,1);
 assert.equal(find(s,'XX3').length,0);
 assert.equal(find(s,'XXX',{rhythm:true}).length,1);
});
test('relative pitches, accidental carry and actual signs',()=>{
 const s=score();add(s,3,0,'S',96,1);add(s,3,96,'S',96,1);add(s,4,192,'S',96,0,5);
 assert.equal(find(s,'#33',{inherit:true,printed:true}).length,1);
 assert.equal(find(s,'#33').length,0);
 assert.equal(find(s,'112',{relative:true,ignoreSign:true,ignoreOct:true}).length,1);
 assert.equal(find(s,'112',{relative:true,ignoreSign:true}).length,0);
 assert.equal(find(s,"334'",{ignoreSign:true}).length,1);
});
test('chord ranks, optional cross-matching and explicit chords',()=>{
 const s=score();
 for(const d of [1,2])add(s,d,(d-1)*96).pitches.push({degree:d+2,octave:4,alter:0});
 add(s,5,192);
 for(const p of ['125','345','[13][24]5'])assert.equal(find(s,p).length,1);
 for(const p of ['145','325']){
   assert.equal(find(s,p).length,0);assert.equal(find(s,p,{chord:'cross'}).length,1);
 }
});
test('temporary branches allow entering and leaving but no inner hopping',()=>{
 const s=score();s.lanes.push({id:'sub',parent:'S',start:96,end:288,name:'sub',octave:4});
 [1,2,3,4].forEach((d,i)=>add(s,d,i*96));add(s,5,96,'sub');add(s,6,192,'sub');
 for(const p of ['1234','1564','1<23;56>4'])assert.equal(find(s,p).length,1);
 assert.equal(find(s,'1264').length,0);
 const idx=musicIndex(s);
 assert.equal(selectedText(idx,new Map(idx.notes.filter(n=>n.pitches.length).map(n=>[n.id,new Set()]))),'1 <2 3;5 6> 4');
});
test('simultaneous voices share both transposition and time scale',()=>{
 const s=score();add(s,2);add(s,3,96);add(s,4,0,'A');add(s,5,96,'A');
 const opt={relative:true,ignoreSign:true,duration:true,approx:true};
 assert.equal(find(s,'1/2/\n3/4/',opt).length,1);
 assert.equal(find(s,'1/2/\n4/5/',opt).length,0);
 assert.equal(find(s,'1/2/\n34',opt).length,0);
});
test('change of key in a passage keeps the other measures and part registers',()=>{
 const s=score();s.rules.keyFormat='all';
 add(s,1);add(s,1,384);add(s,1,768);
 const first={degree:1,fifths:0};
 for(const [dir,n,q] of [[1,3,'大'],[-1,5,'纯'],[1,4,'增'],[-1,2,'小'],[1,8,'纯']]){
   const v=byInterval(first,4,dir,n,q,1);assert.deepEqual(describeInterval(first,4,v.key,v.center),{dir,n,q});
 }
 setKeySignature(s,1,{degree:1,fifths:1,centerShift:-1},true,true);
 const v=read(s);
 assert.deepEqual(v.notes.map(n=>n.pitches[0].octave),[4,3,4]);
 assert.equal(keyCaption(v,v.measures[1].key),'1=G3/G2');
});
test('part-local folds survive editing, hidden dynamics no longer block',()=>{
 const s=score();ensurePartAnchors(s);add(s,1,0,'A');
 s.timeMarks=[{kind:'dynamic',text:'mp',at:384,lane:'A',id:'a'}];
 s.linkedParts=[{id:'one',name:'Part',lanes:['S']}];
 const v=editablePart(s,s.linkedParts[0]);for(const m of v.measures)m.foldSettings={enabled:true};
 const master=read(mergePartEdit(s,'one',v));
 assert.match(render(editablePart(master,master.linkedParts[0])),/4 小节休止/);
 assert.doesNotMatch(render(master),/4 小节休止/);
 s.lanes[1].display='hide';s.rules.collapsible=true;
 assert.match(render(read(s)),/4 小节休止/);
});
test('line appearance persists in score and MusicXML',()=>{
 const s=tutorialScore();s.spans[0].appearance={arcLine:'dotted'};s.spans[1].appearance={arcLine:'dashed'};
 const v=read(s);const xml=exportMusicXML(v).xml;
 assert.match(xml,/<tied[^>]+line-type="dotted"/);assert.match(xml,/<slur[^>]+line-type="dashed"/);
 assert.match(render(v),/stroke-dasharray/);
});
test('arrow shortcut aliases',()=>{
 assert.equal(keyName('Ctrl+ArrowUp'),'Ctrl+↑');
 assert.equal(normalizeSearch('arrowup'),normalizeSearch('up'));
});

test('a real triplet reads back with the written ratio and melody',()=>{
 const s=score();
 for(let i=0;i<3;i++)add(s,i+1,i*32,'S',32);
 s.tuplets=[{id:'triple',lane:'S',at:0,length:96,count:3,unit:48}];
 const idx=musicIndex(s);
 const sel=new Map(idx.notes.filter(n=>n.pitches.length).map(n=>[n.id,new Set()]));
 assert.equal(selectedText(idx,sel),'{3:2;1/ 2/ 3/}');
 assert.equal(find(s,'{3;1/2/3/}',{duration:true,strict:true}).length,1);
 sel.delete([...sel.keys()][0]);
 assert.throws(()=>selectedText(idx,sel),/完整/);
});
test('rejoining identical temporary melodies retains highlights in both lanes',()=>{
 const s=score();s.lanes.push({id:'sub',parent:'S',start:96,end:288,name:'sub',octave:4});
 [1,2,3,4].forEach((d,i)=>add(s,d,i*96));add(s,2,96,'sub');add(s,3,192,'sub');
 const rows=find(s,'1234');
 assert.equal(rows.length,1);assert.equal(new Set(rows[0].picks.map(p=>p.id)).size,6);
});
test('keeping concert pitch changes local written octaves, no changes outside the passage',()=>{
 const s=score();add(s,1,0);add(s,1,384);add(s,1,768);
 setKeySignature(s,1,{degree:1,fifths:0,centerShift:1},true,false);
 assert.equal(find(read(s),'1,').length,1);
 assert.equal(find(s,'1').length,2);
});
