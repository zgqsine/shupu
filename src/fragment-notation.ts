import {QUARTER} from './score.js';
export interface Tone {d:string; oct:number; sign?:number}
export interface Term {
  tones:Tone[]; length:number; bars:number;dots:number;dash:number;wild?:boolean;
  start?:boolean;end?:boolean; tie?:boolean; next?:boolean; ratio?:string; begin?:string;finish?:string;
  branches?:Term[][]; unit?:number; numericLabel?:string;
}
export const defaultRatio=(n:number)=>n===2?3:Number.isInteger(Math.log2(n))?n*3/4:2**Math.floor(Math.log2(n));
const duration=(t:Term)=>QUARTER*(1+t.dash)*2**-t.bars*(2-2**-t.dots);
// Count written units in this group. A child contributes its scaled span,
// never its number of leaves. A dotted or mixed rhythm can refine the unit.
function inferredCount(group:Term[]){
  let unit=0,total=0;
  for(const t of group){
    total+=t.length;
    let span=t.unit??t.length;
    // Greatest common written duration, including dots and augmentation lines.
    while(span>1e-7)[unit,span]=[span,unit%span];
  }
  const count=total/unit;
  return Math.abs(count-Math.round(count))<1e-6?Math.round(count):NaN;
}

function numericTerm(value:string):Term{
  const n=Number(value),length=n*QUARTER;
  if(!(length>=1e-8&&Number.isFinite(length*1e8)))throw Error('请用空格分隔正数时长。');
  const t:Term={tones:[{d:'X',oct:0}],length,bars:0,dots:0,dash:0};
  for(let dots=0;dots<=3;dots++){
    const base=n/(2-2**-dots);
    if(Number.isInteger(base)&&base<=4)return {...t,dash:base-1,dots};
    const bars=-Math.log2(base);
    if(Number.isInteger(bars)&&bars>=1&&bars<=4)return {...t,bars,dots};
  }
  // A decimal duration need not have a single conventional written value.
  return {...t,numericLabel:String(n)};
}
export function parseMusic(text:string,numeric=false):Term[][]{
  const lines=text.normalize('NFKC').replace(/[’‘′]/g,"'").replace(/[♯＃]/g,'#').replace(/♭/g,'b')
    .replace(/𝄪/gu,'x').replace(/𝄫/gu,'bb').replace(/[♮N]/g,'n').replace(/[—−–]/g,'-').split(/\r?\n/).filter(l=>l.trim());
  return lines.map((line,row)=>{
    const empty=():Term=>({tones:[],length:QUARTER,bars:0,dots:0,dash:0});
    if(numeric)return line.trim().split(/\s+/).map(numericTerm);
    const s=line.replace(/\s/g,'');let i=0;
    function fail(message:string):never{throw Error('第 '+(row+1)+' 行第 '+(i+1)+' 位 · '+message);}
    function tone():Tone{
      const sign=/^(##|bb|#|b|x|n)/.exec(s.slice(i))?.[0];
      if(sign)i+=sign.length;
      const d=s[i];if(!d||!/[1-7X?0]/.test(d))fail('需要音符、休止符或 ?');
      if(sign&&/[0X?]/.test(d))fail('变音号应写在数字 1 至 7 前。');
      i++;
      return {d,oct:0,sign:sign?({x:2,'##':2,'#':1,b:-1,bb:-2,n:0} as Record<string,number>)[sign]:undefined};
    }
    function octave(t:Tone){
      if(t.d==='0'||t.d==='X')fail('休止符和 X 没有八度。');
      const n=s[i++]==="'"?1:-1;
      if(n*t.oct<0||Math.abs(t.oct)>=8)fail('八度标记有误。');
      t.oct+=n;
    }
    function seq(stops:string,depth=0):Term[]{
      if(depth>32)fail('括号嵌套过深。');
      const out:Term[]=[];let bar=false,tie=-1;
      while(i<s.length&&!stops.includes(s[i])){
        if(s[i]==='|'){if(out.length)out.at(-1)!.end=true;bar=true;i++;continue;}
        if(s[i]==='{'){
          i++;
          const header=/^(\d+)(?::(\d+))?;/.exec(s.slice(i));
          if(header)i+=header[0].length;
          const group=seq('}',depth+1);
          if(s[i++]!=='}')fail('缺少 }，比例写作 {5:4;12345}。');
          const n=header?+header[1]:inferredCount(group),m=header?.[2]?+header[2]:defaultRatio(n);
          if(!Number.isInteger(n)||n<2||n>999||m<1||m>999||group.some(g=>g.branches))fail('请确认连音数和比例，如 {3;123}。');
          if(bar)group[0].start=true;bar=false;
          group[0].begin=n+':'+m+';'+(group[0].begin??'');group.at(-1)!.finish=(group.at(-1)!.finish??'')+'}';
          const unit=group.reduce((sum,t)=>sum+t.length,0)/n;
          for(const t of group){t.unit=unit;t.length*=m/n;t.ratio=n+':'+m+';'+(t.ratio??'');out.push(t);}
          continue;
        }
        const t=empty();t.start=bar;bar=false;
        if(s[i]==='<'){
          const branches:Term[][]=[];
          do{i++;branches.push(seq(';>',depth+1));}while(s[i]===';');
          if(s[i++]!=='>'||branches.length<2)fail('临时声部写作 <12;34>。');
          t.branches=branches;t.length=branches[0].reduce((n,g)=>n+g.length,0);out.push(t);continue;
        }
        // Brackets delimit the digits; a sign may precede the opening bracket.
        const before=/^(##|bb|#|b|x|n)\(/.exec(s.slice(i));
        if(s[i]==='('||before){
          if(tie!==-1)fail('同音链只用一对括号。');
          tie=out.length;
          if(before)i+=before[1].length;
          i++;
        }
        if(s[i]==='['){
          i++;while(i<s.length&&s[i]!==']'){
            const v=tone();if(!/[1-7]/.test(v.d))fail('叠音内请填写音高。');
            while(/[' ,]/.test(s[i]??''))octave(v);
            t.tones.push(v);
          }
          if(s[i++]!==']'||t.tones.length<2)fail('叠音至少包含两个音，如 [135]。');
        }else t.tones.push(tone());
        if(before)t.tones[0].sign=({x:2,'##':2,'#':1,b:-1,bb:-2,n:0} as Record<string,number>)[before[1]];
        let closing=false;
        while(i<s.length&&"/-.,'*)".includes(s[i])){
          const c=s[i];
          if(c==="'"||c===','){octave(t.tones[0]);continue;}
          if(c===')'){if(tie<0||closing||out.length===tie)fail('同音链须包含至少两个音。');closing=true;}
          if(c==='/')t.bars++;if(c==='-')t.dash++;if(c==='.')t.dots++;if(c==='*')t.wild=true;
          i++;
        }
        if(t.bars&&t.dash||t.bars>4||t.dots>3||t.wild&&(t.bars+t.dots+t.dash))fail('时值符号冲突，增减时线可用同音线分开。');
        if(tie>=0){
          if(out.length>tie){
            t.tie=true;out.at(-1)!.next=true;
            const first=out[tie].tones;
            if(t.tones.length!==first.length)fail('同音链的音高数量不一致。');
            t.tones.forEach((v,j)=>{
              const f=first[j];
              if(v.d!==f.d||v.d==='0'||v.sign!==undefined&&v.sign!==(f.sign??0)||v.oct&&v.oct!==f.oct)fail('同音链内的音高必须相同。');
              v.sign=f.sign;v.oct=f.oct;
            });
          }
          if(closing)tie=-1;
        }
        t.length=duration(t);out.push(t);
      }
      if(tie>=0)fail('缺少同音线右括号。');
      if(!out.length)fail('没有可查找的音符。');
      return out;
    }
    return seq('');
  });
}
export function toneText(v:Tone){
  return (v.sign===undefined?'':['bb','b','n','#','x'][v.sign+2])+v.d+(v.oct<0?',':"'").repeat(Math.abs(v.oct));
}
export function eventText(v:Tone[]){
  return v.length>1?'['+v.map(toneText).join('')+']':toneText(v[0]);
}
