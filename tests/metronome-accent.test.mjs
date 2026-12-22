import { test } from 'node:test';
import assert from 'node:assert/strict';
import { metronome, preCount, clickSamples } from '../dist/playback.js';
import { newScore } from '../dist/score.js';

test('bar accents agree in count-in and playback, including subdivisions',()=>{
  for (const [n,d,sub,expected] of [
    [4,4,false,[2,0,1,0]], [3,4,false,[2,0,0]], [2,4,true,[2,0]],
    [6,8,false,[2,1]], [6,8,true,[2,0,0,1,0,0]], [5,8,true,[2,0,1,0,0]],
    [3,8,true,[2,0,0]]
  ]) {
    const score=newScore(n,d),end=384*n/d;
    assert.deepEqual(metronome(score,[{start:0,end,at:0}],sub).map(c=>c.weight),expected);
    assert.deepEqual(preCount(score,2,90,sub).clicks.map(c=>c.weight),[...expected,...expected]);
  }
});
test('pickup and mid-bar entry preserve the correct metric position',()=>{
  const s=newScore(4,4,192);
  assert.deepEqual(metronome(s,[{start:0,end:288,at:0},{start:288,end:576,at:288}],false).map(c=>c.weight),[1,0,2,0,1,0]);
});
test('three unpitched attacks are distinct over common playback rates',()=>{
  for(const rate of [22050,44100,48000,96000]){
    const sounds=[0,1,2].map(w=>clickSamples(rate,w));
    const rms=a=>Math.sqrt(a.reduce((s,x)=>s+x*x,0)/a.length);
    const brightness=a=>rms(a.map((x,i)=>x-(a[i-1]??0)))/rms(a);
    for(let i=1;i<3;i++){
      assert.ok(rms(sounds[i])>1.5*rms(sounds[i-1]));
      assert.ok(brightness(sounds[i])>brightness(sounds[i-1]));
    }
  }
});
