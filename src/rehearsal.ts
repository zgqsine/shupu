import type {Score} from './score.js';

const romans = ['','I','II','III','IV','V','VI','VII','VIII','IX'];
function roman(n:number){
  const digits=(v:number,a:string,b:string,c:string)=>romans[v].replace(/[IVX]/g,k=>k==='I'?a:k==='V'?b:c);
  return 'M'.repeat(Math.floor(n/1000))+digits(Math.floor(n/100)%10,'C','D','M')+
    digits(Math.floor(n/10)%10,'X','L','C')+romans[n%10];
}
function romanValue(text:string){
  const word=text.normalize('NFKC').toUpperCase();
  if(!/^[IVXLCDM]+$/.test(word))return 0;
  const values=Array.from(word,k=>[1,5,10,50,100,500,1000]['IVXLCDM'.indexOf(k)]);
  const n=values.reduce((sum,v,i)=>sum+(v<values[i+1]?-v:v),0);
  return n>0&&n<=3999&&roman(n)===word?n:0;
}
const digits='零一二三四五六七八九';
function chinese(n:number){
  let text='',zero=false;
  for(let place=3;place>=0;place--){
    const d=Math.floor(n/10**place)%10;
    if(!d){if(text)zero=true;continue;}
    if(zero)text+='零';
    if(text||place!==1||d!==1)text+=digits[d];
    text+=['','十','百','千'][place];zero=false;
  }
  return text||'零';
}
function chineseValue(word:string){
  let n=0,p=0;
  for(const c of word){
    const power=' 十百千'.indexOf(c);
    if(power>0){n+=(p||1)*10**power;p=0;}else p=digits.indexOf(c);
  }
  return n+p;
}
function nextLetter(word:string){
  const s=word.toUpperCase().split('');
  for(let i=s.length-1;i>=0;i--){
    if(s[i]!=='Z'){s[i]=String.fromCharCode(s[i].charCodeAt(0)+1);return s.join('');}
    s[i]='A';
  }
  return 'A'+s.join('');
}
// Only increment a recognizable label. Avoid interpreting prose as a base-26 number.
export function incrementLabel(label:string,previous=''){
  const match=/^(.*?)([0-9]+|[零一二三四五六七八九十百千]+|[A-Za-z]+|[Ⅰ-ⅿ]+)([.、:：)）\]】\s]*)$/.exec(label.trim());
  if(!match)return;
  const [,prefix,word,suffix]=match;
  if(prefix&&/[a-zA-Z]$/.test(prefix)&&/^[a-zA-Z]/.test(word))return;
  if(/^\d+$/.test(word))return prefix+(BigInt(word)+1n).toString().padStart(word.length,'0')+suffix;
  if(digits.includes(word[0])||word[0]==='十'){
    const n=chineseValue(word);
    if(n<9999&&chinese(n)===word)return prefix+chinese(n+1)+suffix;
    return;
  }
  const upper=word.toUpperCase(),lower=word!==upper;
  const number=romanValue(word);
  const old=previous.slice(prefix.length,suffix? -suffix.length:undefined).toUpperCase();
  const alphabetic=old&&nextLetter(old)===upper;
  const unicode=/[Ⅰ-ⅿ]/.test(word);
  let next:string;
  if(number&&number<3999&&(unicode||!alphabetic&&(word.length>1||upper==='I'||romanValue(old)===number-1))){
    next=roman(number+1);
    if(unicode){
      const unit=(number+1)%10;
      next=number<12?String.fromCharCode(0x2160+number):
        roman(number+1-unit).replace(/[XLCDM]/g,c=>'ⅩⅬⅭⅮⅯ'['XLCDM'.indexOf(c)])+
        (unit?String.fromCharCode(0x215f+unit):'');
    }
  }else if(word.length<=2&&/^[A-Z]+$/.test(upper)&&(!lower||word===word.toLowerCase()))next=nextLetter(word);
  else return;
  return prefix+(lower?next.toLowerCase():next)+suffix;
}
export function nextRehearsal(score:Score,at:number,lane:string){
  const marks=score.notes.flatMap(n=>[{at:n.at,text:n.rehearsal,lane:n.lane},
    ...Object.entries(n.extensionText??{}).map(([tick,v])=>({at:n.at+Number(tick),text:v.rehearsal,lane:n.lane}))])
    .filter(m=>m.at<at&&m.text).sort((a,b)=>b.at-a.at||Number(b.lane===lane)-Number(a.lane===lane));
  for(let i=0;i<marks.length;){
    const mark=marks[i++];
    while(marks[i]?.at===mark.at)i++;
    const next=incrementLabel(mark.text!,marks[i]?.text);
    if(next&&next.length<=300)return next;
  }
  return 'A';
}
