import assert from 'node:assert/strict';
import test from 'node:test';
import {newScore,openScore,writeNote} from '../dist/score.js';
import {engrave} from '../dist/engrave.js';
import {appearanceKey} from '../dist/elements.js';
import {drawPageObject,validPageObject} from '../dist/page-objects.js';

const here={lane:'S',at:0};
const render=s=>engrave(openScore(JSON.stringify(s)),here,null,null,false).pages;
const box={id:'text1',kind:'text',mode:'page',page:1,at:0,x:24,y:160,width:200,height:40,
  opacity:100,layer:1,layout:false,textBackground:'#abc123',runs:[{text:'排练',background:'#fff0af',color:'#234567'}]};
test('Rich text ink and box backgrounds survive a project round trip',()=>{
  const score=newScore();score.title='练习';
  score.pageObjects=[box];
  score.appearance={'["header","title"]':{text:{runs:[{from:0,to:1,face:{color:'#1e355a',background:'#abcdee'}}]}}};
  const pages=render(score);
  assert.match(pages,/<tspan color="#1e355a" data-highlight="#abcdee">练<\/tspan>习/);
  for(const value of ['#abc123','#fff0af','#234567'])assert.ok(pages.includes(value));
  assert.ok(!drawPageObject({...box, textBackground:undefined,runs:[]},0,0,120,48,null,false).includes('text-paper'));
});
test('Note ink is inherited by rhythm detail but accepts an independent override',()=>{
  const s=newScore();
  writeNote(s,here,[{degree:2,alter:1,octave:5}],48,1);
  const n=s.notes.find(n=>n.lane==='S'&&n.at===0);
  const key=(kind,extra)=>appearanceKey({kind,id:n.id,at:0,...extra});
  s.appearance={[key('pitch',{index:0})]:{color:'#9b1222'}};
  const inherited=render(s);
  assert.ok((inherited.match(/data-ink="#9b1222"/g)??[]).length>=4);
  s.appearance[key('rhythm-detail',{field:'beam'})]={color:'#18451d'};
  assert.match(render(s),/data-ink="#18451d"/);
});
test('Only six digit RGB values may enter the SVG',()=>{
  for(const color of ['red','#aabbcc"','#444','url(#abc)',12]){
    const s=newScore();
    s.appearance={'["header","title"]':{color}};
    assert.throws(()=>render(s));
    s.appearance={'["header","title"]':{text:{background:color}}};
    assert.throws(()=>render(s));
    assert.equal(validPageObject({...box,textBackground:color}),false);
    assert.equal(validPageObject({...box,runs:[{text:'a',color}]}),false);
  }
});