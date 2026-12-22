import {test} from 'node:test';
import assert from 'node:assert/strict';
import {newScore,openScore,QUARTER,setBoundaryStyle} from '../dist/score.js';
import {tutorialScore,playTimes,countMusic,midiLabel,parsePitchName} from '../dist/score-review.js';
import {resolvePinNode} from '../dist/graphic-geometry.js';
import {exportMidi} from '../dist/audio-output.js';
import {exportJPWABC} from '../dist/jpwabc-export.js';
import {importJPWABC} from '../dist/jpwabc.js';
import {engrave} from '../dist/engrave.js';

test('tutorial survives saving with seventeen explicit page breaks and a two-part texture',()=>{
  const s=openScore(JSON.stringify(tutorialScore()));
  assert.equal(Object.values(s.boundaries).filter(b=>b.break==='page').length,17);
  assert.equal(s.lanes.filter(l=>!l.parent).length,2);
  assert.equal(s.notes.filter(n=>n.lane===s.lanes.find(l=>l.parent)?.id).length,3);
  assert.equal(countMusic(s,s.notes).pending,5);
  assert.equal(midiLabel(60),'C4');
  const duration=144*60/88;
  assert.ok(Math.abs(playTimes(s).duration-duration)<1e-5);
  setBoundaryStyle(s,2,'repeat-end');
  assert.ok(playTimes(s).total>duration);
});
test('local barline forms and written range survive validation without changing the other staff',()=>{
  const s=newScore();
  s.boundaries={1:{segments:{S:{style:'dashed',top:6,bottom:3}}}};
  s.lanes[0].pitchRange={low:56,high:70,min:52,max:78,written:true};
  const restored=openScore(JSON.stringify(s));
  assert.equal(restored.boundaries[1].segments.A,undefined);
  const svg=engrave(restored,{at:0,lane:'S'},null,null,false);
  assert.match(svg.pages,/stroke-dasharray="3 2"/);
  s.lanes[0].pitchRange.low=88;
  assert.throws(()=>openScore(JSON.stringify(s)));
});
test('attachment resolves a repeated element on the original staff after reordering',()=>{
  const node=lane=>({closest:()=>({dataset:{lane}})});
  const a=node('A'),s=node('S'),key='bar';
  const map=new Map([[key,a],[key+'#0',a],[key+'#1',s],[key+'@S',s]]);
  assert.equal(resolvePinNode(map,{key,lane:'S',occurrence:0}),s);
  assert.equal(resolvePinNode(map,{key,lane:'hidden',occurrence:0}),undefined);
  assert.equal(resolvePinNode(map,{key,occurrence:1}),s);
});
test('MIDI contains independent stereo pan values at both extremes',async()=>{
  const s=tutorialScore(),mix=new Map(s.lanes.map((l,i)=>[l.id,{volume:.6,pan:i?1:-1,muted:false,solo:false}]));
  const data=Buffer.from(await exportMidi(s,mix).blob.arrayBuffer());
  assert.ok(data.includes(Buffer.from([176,10,0])));
  assert.ok(data.includes(Buffer.from([177,10,127])));
});
test('JPWABC warns on ambiguous slurs and keeps first-line branch lyrics including skips',()=>{
  const input='.Title\nTitle = {合唱}\nKeyAndMeters = {1=C,4/4}\n.Voice\n(1 1) 3 4 |]\n.Attachments\nBranch@1,1(0,0) = True, 4, 4, 0, {1 2 3 4}, {风，/{hello}呀！}, {}, [UD]\n.Page\n';
  const result=importJPWABC(input);
  assert.ok(result.warnings.some(w=>w.text.includes('同音弧线')));
  const score=result.score;score.spans[0].kind='slur';
  const out=exportJPWABC(score);
  assert.ok(out.warnings.some(w=>w.includes('同音高')));
  const again=importJPWABC(out.text).score,part=again.lanes.find(l=>l.parent);
  assert.deepEqual(again.notes.filter(n=>n.lane===part.id).map(n=>n.verses?.[0].text),['风，',undefined,'hello','呀！']);
});

import {builtinSymbols} from '../dist/custom-symbols.js';
test('manually lowered 8vb reserves room above lyrics only while it participates in layout',()=>{
  const s=newScore();s.lanes.length=1;
  s.notes=[{id:'a',lane:'S',at:0,length:QUARTER,pitches:[{degree:1,alter:0,octave:4}],lyric:'啊'}];
  const mark={id:'b',kind:'symbol',symbol:builtinSymbols.get('bassa'),at:0,end:QUARTER,lane:'S',appearance:{placement:{manualY:23}}};
  const baseline=()=>Number(engrave(s,{lane:'S',at:0},null,null,false).pages.match(/y="([\d.]+)" text-anchor="middle" class="lyric">啊/)[1]);
  const original=baseline();
  s.timeMarks=[mark];assert.ok(baseline()>original+20);
  mark.appearance.layout=false;assert.equal(baseline(),original);
});

import {insertBlankMeasure,deleteMeasures} from '../dist/score.js';
import {editablePart,mergePartEdit,ensurePartAnchors} from '../dist/linked-parts.js';
test('insert and delete away from a custom line preserve its original staff and boundary',()=>{
  const s=newScore();
  s.boundaries={2:{segments:{S:{style:'dashed',color:'#1369ab',join:true}}}};
  insertBlankMeasure(s,0,false);
  assert.equal(s.boundaries[3].segments.S.color,'#1369ab');
  deleteMeasures(s,[0]);
  const restored=openScore(JSON.stringify(s));
  assert.equal(restored.boundaries[2].segments.S.join,true);
});
test('a linked part retains its bar segment overrides while sharing range checks with the score',()=>{
  const s=newScore();ensurePartAnchors(s);
  const part={id:'p',name:'S',lanes:['S']};s.linkedParts=[part];
  const view=editablePart(s,part);
  view.boundaries={1:{segments:{S:{style:'double',width:1.5}}}};
  view.lanes[0].pitchRange={min:55,low:60,high:81,max:84,written:true};
  const master=openScore(JSON.stringify(mergePartEdit(s,'p',view)));
  assert.equal(master.lanes[0].pitchRange.high,81);
  assert.equal(master.boundaries?.[1]?.segments,undefined);
  assert.equal(editablePart(master,master.linkedParts[0]).boundaries[1].segments.S.width,1.5);
});

import {exportMusicXML} from '../dist/musicxml-export.js';
import {exchangeSummary} from '../dist/exchange-review.js';
test('exchange reports count omitted artwork, list anchors and distinguish written tempo data',()=>{
  const score=tutorialScore();
  score.pageObjects=[{id:'art-a'},{id:'art-b'}];
  score.tempoLines=[{id:'slow',from:0,to:QUARTER,kind:'rit',factor:.85}];
  assert.match(exchangeSummary(score),/2 个声部/);
  for(const jp of [true,false]){
    const {details,warnings}=jp?exportJPWABC(score):exportMusicXML(score);
    const notice=warnings.find(w=>w.startsWith('2 个页面对象'));
    assert.deepEqual(details.get(notice),[{kind:'page-object',id:'art-a'},{kind:'page-object',id:'art-b'}]);
    assert.ok(warnings.some(w=>w.startsWith(jp?'1 条速度线不写入':'1 条速度线按多个速度点')));
  }
});

test('range inputs accept both accidental placements and round-trip MIDI limits',()=>{
  for(let i=0;i<128;i++)assert.equal(parsePitchName(midiLabel(i)),i);
  for(const [name,n] of [['C#4',61],['Db4',61],['♯B3',60],['♭C5',71],['bB3',58],['B♭3',58],['b3',59]])
    assert.equal(parsePitchName(name),n);
  for(const name of ['60','Db#3','G#9','Cb-1','B','D4.1'])assert.equal(parsePitchName(name),undefined);
});

import {incrementLabel,nextRehearsal} from '../dist/rehearsal.js';
test('rehearsal labels continue the preceding style and ignore later marks',()=>{
  for(const [word,expected,prior] of [['A','B'],['I','J','H'],['Z','AA'],['009','010'],['IV','V'],['Ⅰ','Ⅱ'],['Ⅻ','ⅩⅢ'],['十','十一'],['十九','二十'],['九十九','一百'],['A09','A10'],['(三)','(四)']])
    assert.equal(incrementLabel(word,prior),expected,word);
  const s=tutorialScore(),lane=s.lanes[0].id;
  s.notes=[{at:0,lane,rehearsal:'H'},{at:QUARTER,lane,rehearsal:'I'},{at:3*QUARTER,lane,rehearsal:'Ⅳ'}];
  assert.equal(nextRehearsal(s,0,lane),'A');
  assert.equal(nextRehearsal(s,QUARTER*2,lane),'J');
  assert.equal(nextRehearsal(s,QUARTER*4,lane),'Ⅴ');
});
test('expanded editor comments are private by default while explanations print and export',()=>{
  const s=tutorialScore(),lane=s.lanes[0].id;
  s.timeMarks=[...s.timeMarks??[],{kind:'comment',id:'editor-note',lane,at:0,text:'ReviewHere',collapsed:false},
    {kind:'comment',id:'caption',lane,at:QUARTER,text:'CaptionHere',explanation:true,printable:true}];
  const score=openScore(JSON.stringify(s));
  const draw=editor=>engrave(score,{lane,at:0},null,null,false,
    undefined,undefined,undefined,undefined,undefined,undefined,undefined,editor).pages;
  assert.match(draw(true),/ReviewHere/);
  for(const result of [draw(false),exportMusicXML(score).xml]){
    assert.match(result,/CaptionHere/);
    assert.doesNotMatch(result,/ReviewHere/);
  }
});
