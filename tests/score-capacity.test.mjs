import test from 'node:test';
import assert from 'node:assert/strict';
import { newScore, openScore, writeNote, ensureDuration, checkScoreSize, insertBlankMeasure } from '../dist/score.js';
import { writeProjectFile, openProjectFile } from '../dist/project-file.js';

test('Filling the last bar does not append a blank measure, including a shortened last bar', () => {
  const s = newScore(3, 4);
  s.measures = [{length:96}];
  const pitch = [{degree:1, octave:4, alter:0}];
  writeNote(s, {lane:'S', at:0}, pitch, 96, 0);
  assert.equal(s.measures.length, 1);
  writeNote(s, {lane:'S', at:96}, pitch, 384, 0);
  assert.deepEqual(s.measures.map(m=>m.length), [96,288,288]);
  assert.equal(openScore(JSON.stringify(s)).notes.length, 2);
});

test('Large scores preserve page objects and spacers through project save and reopen', async () => {
  const s = newScore();
  s.measures = Array.from({length:600}, () => ({length:384}));
  insertBlankMeasure(s, 599, true);
  s.pageObjects = Array.from({length:501}, (_,i) => ({id:'box'+i, kind:'text', mode:'beat', at:i*384, lane:'S',
    page:1,x:0,y:0,width:90,height:30,layer:1,layout:false,opacity:100,runs:[{text:'test'}]}));
  s.layoutGaps = Array.from({length:5001}, (_,i)=>({id:'gap'+i,axis:'horizontal',from:{kind:'beat',at:i*24},
    to:{kind:'beat',at:i*24+24},exact:false,value:31}));
  const saved = await openProjectFile(new Blob([await writeProjectFile(s)]));
  assert.equal(saved.measures.length,601);
  assert.equal(saved.pageObjects.length,501);
  assert.equal(saved.layoutGaps.length,5001);
});

test('Large score warning is distinct from protection against extreme allocations', () => {
  assert.equal(checkScoreSize(601,4),false);
  assert.equal(checkScoreSize(1001,4),true);
  assert.equal(checkScoreSize(100,4,30001),true);
  const s = newScore();
  assert.throws(()=>ensureDuration(s,384*500001));
  assert.equal(s.measures.length,4);
  assert.throws(()=>checkScoreSize(Infinity,1));
});
