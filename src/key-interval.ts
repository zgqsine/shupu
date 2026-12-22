import {keyName,keyTonic,noteClass, type KeySignature} from './score.js';

const letters='CDEFGAB',steps=[0,2,4,5,7,9,11,12];
export function qualities(n:number){
  return [1,4,5,8].includes(n)?['纯','增','减']:['大','小','增','减'];
}
function semis(n:number,q:string){
  return steps[n-1]+(q==='增'?1:q==='小'?-1:q==='减'?(qualities(n)[0]==='纯'?-1:-2):0);
}
function tonic(k:KeySignature,center:number){
  const name=keyName(k).split('=')[1],sound=center*12+keyTonic(k);
  const index=letters.indexOf(name[0])-(k.degree===6?5:0);
  return {sound,letter:index+7*Math.round((sound+(k.degree===6?9:0)-noteClass(name))/12)};
}
export function describeInterval(prev:KeySignature,base:number,next:KeySignature,center:number){
  const a=tonic(prev,base),b=tonic(next,center);
  const d=b.letter-a.letter,dir=Math.sign(d||b.sound-a.sound)||1,n=Math.abs(d)+1;
  const q=qualities(n).find(q=>semis(n,q)*dir===b.sound-a.sound);
  return n<=8&&q?{n,dir,q}:undefined;
}
export function byInterval(prev:KeySignature,base:number,dir:number,n:number,q:string,degree:1|6){
  const a=tonic(prev,base),sound=a.sound+dir*semis(n,q),center=Math.floor(sound/12);
  const letter=a.letter+dir*(n-1)+(degree===6?5:0);
  const name=letters[(letter%7+7)%7];
  const alter=sound+(degree===6?9:0)-(Math.floor(letter/7)*12+noteClass(name));
  if(Math.abs(alter)>1||center<0||center>8)return;
  const spelling=name+['♭','','♯'][alter+1];
  const options=Array.from({length:15},(_,i)=>({degree,fifths:i-7})).filter(k=>keyTonic(k)===sound-center*12);
  const key:KeySignature=options.find(k=>keyName(k).endsWith('='+spelling))??{...options[0],spelling};
  return {center,key};
}
