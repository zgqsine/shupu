import {test} from 'node:test';
import assert from 'node:assert/strict';
import { importJPWABC, readJPWABC } from '../dist/jpwabc.js';
import { exportJPWABC, encodeJPWABC } from '../dist/jpwabc-export.js';
import { measureTable, newScore, openScore } from '../dist/score.js';
import { engrave } from '../dist/engrave.js';

// Synthetic notation only. No user scores or third-party fixtures.
function file(music,words='',marks='') {
  return '.Title\nTitle = {试唱}\nKeyAndMeters = {1=bE,4/4}\nExpression = {J=96}\n.Voice\n'+music+'\n.Words\n'+words+'\n.Attachments\n'+marks+'\n.Page\n';
}
function round(score){
  const {text}=exportJPWABC(score);
  return importJPWABC(text).score;
}
test('JPWABC reads UTF-16 LE/BE and UTF-8, writes BOM and Windows lines',async()=>{
  const sample=file('1 2 3 4 |]');
  const bytes=encodeJPWABC(sample);
  assert.deepEqual([...bytes.slice(0,2)],[255,254]);
  for(const data of [bytes, Buffer.from(bytes).swap16(),new TextEncoder().encode(sample)])
    assert.equal(await readJPWABC(new Blob([data])),sample);
  const {text}=exportJPWABC(importJPWABC(sample).score);
  assert.match(text,/\.Voice\r\n/);
  assert.doesNotMatch(text,/(?<!\r)\n/);
});
test('JPWABC reads pickup, quarter extensions, chords, tuplets, graces and repeat endings',()=>{
  const src=file("5_ |: {(3}1_2_3_) {DunYin}{32}#4_.5__ [1g3g]- |[1. 0 0 0 X :|[2. {1=G} 3/4 6d-- |]");
  const s=importJPWABC(src).score;
  for(const score of [s,round(s)]){
    assert.deepEqual(score.measures.map(m=>m.length),[48,384,384,288]);
    assert.equal(score.measures[0].pickup,true);
    assert.equal(score.tonic,3);
    assert.equal(score.tempo,96);
    assert.equal(score.measures[1].repeatStart,true);
    assert.equal(score.measures[2].repeatEnd,2);
    assert.deepEqual(score.endings.map(e=>e.passes),[[1],[2]]);
    assert.equal(measureTable(score).at(-1).tonic,7);
    assert.equal(score.tuplets[0].length,96);
    assert.equal(score.notes[4].staccato,true);
    assert.equal(score.notes[4].grace.before.notes.length,2);
    assert.equal(score.notes[4].pitches[0].alter,1);
    assert.equal(score.notes[6].pitches.length,2);
    assert.equal(score.notes.at(-2).unpitched,true);
    assert.equal(score.notes.at(-1).pitches[0].octave,3);
  }
});
test('JPWABC addresses count serial printed bars before assembling simultaneous lanes',()=>{
  const s=importJPWABC(file("1 2 | \n3 4 | $(True,10)\n0 3 | 5 6 | $(True,10)",
   "W1@3,2:\n歌/声。\nW2@1,6:\n{(女)[春]}",
   "Brace@1,1(0,0) = ZhiKuoHao, Right, 20.0, [], 0, $FF000000, True, 2\nText@3,1(0,0) = PartName, 乙\nOften@4,2(0,0) = Force-mf, {}, []")).score;
  for(const score of [s,round(s)]){
    assert.equal(score.lanes.length,2);
    assert.equal(score.lanes[1].name,'乙');
    assert.equal(score.measures.length,2);
    const b=score.notes.filter(n=>n.lane===score.lanes[1].id);
    assert.deepEqual(b.map(n=>n.at),[0,96,192,288]);
    assert.equal(b[1].verses[0].text,'歌');
    assert.equal(b[1].verses[1].prefix,'(女)');
    assert.equal(b[3].verses[0].text,'声。');
    assert.equal(b[3].dynamic,'mf');
    assert.doesNotThrow(()=>engrave(score,{lane:score.lanes[0].id,at:0},null));
  }
});
test('JPWABC handles temporary voices, slurs and ties sharing a boundary',()=>{
  const s=importJPWABC(file('(1 (1) 1) 2 | (3 4) 0 0 |]', '', 'Branch@1,1(0,0) = True, 4, 4, 0, {{(3}1_2_3_) 0 0 0}, {}, {}')).score;
  for(const score of [s,round(s)]){
    assert.equal(score.spans.filter(l=>l.kind==='tie').length,2);
    assert.equal(score.spans.filter(l=>l.kind==='slur').length,1);
    assert.equal(score.lanes[1].parent,score.lanes[0].id);
    assert.equal(score.tuplets[0].lane,score.lanes[1].id);
    assert.doesNotThrow(()=>openScore(JSON.stringify(score)));
  }
});
test('JPWABC export fills empty score measures, keeps source untouched and escapes section delimiters',()=>{
  const s=newScore();
  s.title='名字\n.Voice\n4 5 6';
  const before=JSON.stringify(s);
  const result=exportJPWABC(s);
  assert.equal(JSON.stringify(s),before);
  assert.equal(result.text.match(/^\.Voice/gm).length,1);
  const back=importJPWABC(result.text).score;
  assert.equal(back.measures.length,4);
  assert.equal(back.lanes.length,4);
  assert.ok(back.notes.every(n=>!n.pitches.length));
});
test('JPWABC rejects empty and non-score documents, ignores page instructions and trailing empty sections',()=>{
  assert.throws(()=>importJPWABC('MZ\0\0.Voice\n123'));
  assert.throws(()=>importJPWABC(file('$')));
  const {score}=importJPWABC(file('1{C:0.00} 2 3 4 |]')+'Image@1 = https://example.invalid\n.Voice\n$\n');
  assert.equal(score.notes.length,4);
  assert.equal(score.pageObjects,undefined);
});

test('a tie starting at the end of a triplet survives JPWABC export',()=>{
  const s=importJPWABC(file('{(3}1_ 2_ (3_) 3) 4 5 |]')).score;
  for(const score of [s,round(s)]){
    assert.equal(score.spans[0].kind,'tie');
    assert.equal(score.spans[0].from,score.notes[2].id);
    assert.equal(score.spans[0].to,score.notes[3].id);
  }
});

test('JPWABC maps Segno and DS on the correct sides of a barline',()=>{
  const s=importJPWABC(file('1--- | 2--- | 3--- |]', '', 'Often@1R(0,-2) = Repeat-Segno, {}, []\nOften@3R(0,2) = Repeat-DS, {}, []')).score;
  for(const score of [s,round(s)]){
    assert.equal(score.measures[1].route[0].kind,'segno');
    assert.equal(score.measures[2].route[0].kind,'ds');
  }
});
