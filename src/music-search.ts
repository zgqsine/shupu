import {notation,pitchInMeasure} from './notation.js';
import {measureAt,notationOctaveCenter,tickEnd,tupletScale,QUARTER,type Note,type Score} from './score.js';
import type {ElementSelection} from './elements.js';

import {eventText,type Tone,type Term} from './fragment-notation.js';
export {parseMusic,toneText,defaultRatio,type Tone,type Term} from './fragment-notation.js';
export interface QueryOptions {
  rhythm?:boolean; duration?:boolean; strict?:boolean; approx?:boolean; relative?:boolean;
  ignoreOct?:boolean; ignoreSign?:boolean; inherit?:boolean; printed?:boolean; numeric?:boolean;
  chord?:'rank'|'cross'|'top'|'bottom'; rest?:'different'|'any'|'skip';
  beat?:'any'|'bar'|'on'|'off'|'source'; offset?:number; meter?:string;
}
const close=(a:number,b:number)=>Math.abs(a-b)<1e-5;
const sizes=[0,2,4,5,7,9,11];
const mod=(a:number,n:number)=>(a%n+n)%n;
type Member={visibleSign?:number;n:Note;idx:number;tone:Tone;rank:number;size:number;owner:string;ratio:string;written:number;start:number;next?:Member;prev?:Member};
type Candidate={lane:string;at:number;picks:ElementSelection[];label:string};
export function musicIndex(s:Score,prepared=notation(s)){
  const bars=prepared.measures,lanes=new Map(s.lanes.map(l=>[l.id,l])),roots=s.lanes.filter(l=>!l.parent);
  const source=new Map<string,string>();
  const notes:Note[]=[];
  const members=new Map<string,Member[]>(),starts=new Map<string,Member[]>();
  const groups=new Map<string,NonNullable<Score['tuplets']>>();
  for(const g of s.tuplets??[]){const list=groups.get(g.lane)??[];list.push(g);groups.set(g.lane,list);}
  // Use the same events as engraving, including automatic rests and split notes.
  for(const token of prepared.tokens){
    const n={...token.note,id:token.id,at:token.at,length:token.length,dots:token.dots};
    notes.push(n);
    source.set(n.id,token.note.id);
    const signs=prepared.accidentals.signs.get(token);
    const lane=lanes.get(n.lane)!,parent=lanes.get(lane.parent??''),owner=parent?.id??lane.id;
    const bar=bars[token.measure];
    const center=notationOctaveCenter(lane,parent)+(bar.key.centerShift??0);
    const ts=(groups.get(n.lane)??[]).filter(g=>g.at<=n.at&&tickEnd(g)>n.at).sort((a,b)=>b.length-a.length);
    const scale=tupletScale(ts.at(-1));
    const ratio=ts.map((g,i)=>g.count+':'+Math.round(g.count*tupletScale(g)/tupletScale(ts[i-1]))+';').join('');
    const tones=n.pitches.length?n.pitches.map(p=>pitchInMeasure(s,token,bar.tonic,p,bars)).map(p=>({d:String(p.degree),oct:p.octave-center,sign:p.natural?0:p.alter||undefined})):
      [{d:n.placeholder?'?':n.unpitched?'X':'0',oct:0,sign:undefined}];
    const row:Member[]=tones.map((tone,idx)=>({n,idx,tone,owner,visibleSign:signs?.[idx],rank:0,size:tones.length,ratio,written:n.length/scale,start:bar.start}));
    row.sort((a,b)=>height(a.tone)-height(b.tone));
    row.forEach((m,i)=>m.rank=i);
    const key=owner+':'+n.at;
    starts.set(key,[...starts.get(key)??[],...row]);members.set(n.id,row);
  }
  const order=new Map(s.lanes.map((l,i)=>[l.id,i]));
  for(const list of starts.values())if(list.length>1)list.sort((a,b)=>order.get(a.n.lane)!-order.get(b.n.lane)!);
  for(const t of prepared.links)if(t.kind==='tie'){
    const a=members.get(t.from.id)?.find(x=>x.idx===(t.pitch??0)),b=members.get(t.to.id)?.find(x=>x.idx===(t.targetPitch??0));
    if(a&&b&&close(tickEnd(a.n),b.n.at)){a.next=b;b.prev=a;}
  }
  return {s,bars,roots,lanes,members,starts,notes,groups,source};
}
function height(v:Tone){return v.oct*12+sizes[+v.d-1]+(v.sign??0);}
type Index=ReturnType<typeof musicIndex>;


type State={at:number;last?:Member;delta?:number;factor?:number;ink:ElementSelection[];acc:Map<string,number>;bar?:number};
function normalizeTerms(seq:Term[],o:QueryOptions){
  const result:Term[]=[];
  for(const t of seq){
    const rest=t.tones[0]?.d==='0';
    if(o.rest==='skip'&&rest)continue;
    const prev=result.at(-1);
    if(!o.strict&&prev&&!prev.branches&&!t.branches&&(t.tie||rest&&prev.tones[0]?.d==='0')){
      prev.length+=t.length;prev.end=t.end;prev.next=t.next;prev.wild||=t.wild;
    }else result.push({...t});
  }
  return result;
}
export function matchMusic(index:Index,lines:Term[][],o:QueryOptions,allowed:(n:Note)=>boolean=()=>true){
  const {s,bars,roots,lanes,members,starts}=index;
  const found:Candidate[]=[];
  const exact=o.strict,byTime=o.rhythm||o.duration;
  const carriedRest=new Set<string>();
  if(!exact)for(const n of index.notes){
    const m=members.get(n.id)![0];
    if(m.tone.d!=='0'||!allowed(n))continue;
    const next=starts.get(m.owner+':'+tickEnd(n))?.find(x=>x.n.lane===n.lane&&x.tone.d==='0');
    if(next)carriedRest.add(next.n.id);
  }
  const normalized=new Map<Term[],Term[]>();
  function terms(seq:Term[]){
    let row=normalized.get(seq);
    if(!row){row=normalizeTerms(seq,o);normalized.set(seq,row);}
    return row;
  }
  if(!lines.length||lines.some(line=>!terms(line).length))return [];
  const stopAt=(m:Member)=>tickEnd(m.n);
  const pitch=(p:Tone,m:Member,state:State,bar:number)=>{
    const v=m.tone;
    if(o.rhythm)return o.rest==='any'||(p.d==='0')===(v.d==='0');
    if(p.d==='?')return v.d!=='0';
    if(/[0X?]/.test(p.d+v.d))return p.d===v.d;
    if(state.bar!==bar){state.bar=bar;state.acc.clear();}
    const name=p.d+(s.rules?.carry?'':':'+p.oct);
    if(p.sign!==undefined)state.acc.set(name,p.sign);
    const sign=p.sign??(o.inherit?state.acc.get(name):undefined)??0;
    if(o.printed&&!m.prev&&p.sign!==m.visibleSign)return false;
    if(!o.relative)return v.d===p.d&&(o.ignoreOct||v.oct===p.oct)&&(o.ignoreSign||(v.sign??0)===sign);
    const base=o.ignoreSign?7:12;
    const diff=o.ignoreSign?(v.oct-p.oct)*7+Number(v.d)-Number(p.d):height(v)-height({...p,sign});
    const delta=o.ignoreOct?mod(diff,base):diff;
    state.delta??=delta;return state.delta===delta;
  };
  const canFollow=(prior:Member|undefined,m:Member)=>{
    if(!prior)return true;
    const a=lanes.get(prior.n.lane)!,b=lanes.get(m.n.lane)!;
    if(a!==b){
      if(a.parent&&a.end!==m.n.at||b.parent&&b.start!==m.n.at)return false;
    }
    if(!o.rhythm&&o.chord!=='cross'&&o.chord!=='top'&&o.chord!=='bottom'&&prior.size>1&&m.size>1)
      return prior.rank===m.rank;
    return true;
  };
  function run(seq:Term[],states:State[],root:string,only?:string):State[]{
    for(const t of terms(seq)){
      const unique=new Map<string,State>();
      function push(v:State){
        const key=[v.at,v.last?.n.lane,v.last?.rank,v.delta,v.factor,...v.acc].join('|');
        const prior=unique.get(key);
        if(!prior)unique.set(key,v);
        else {
          // Equal branches can rejoin. Highlight both without enumerating every route.
          const ink=new Set(prior.ink.map(p=>p.kind==='pitch'?p.id+':'+p.index:''));
          for(const p of v.ink)if(p.kind==='pitch'&&!ink.has(p.id+':'+p.index))prior.ink.push(p);
        }
      }
      for(const st of states){
        const list=starts.get(root+':'+st.at)??[];
        if(t.branches){
          const ids=[...new Set(list.map(x=>x.n.lane))];
          if(ids.length!==t.branches.length)continue;
          if(t.start&&st.at!==list[0]?.start)continue;
          let parallel=[st];
          for(const [i,part] of t.branches.entries()){
            parallel=parallel.flatMap(v=>run(part,[{...v,at:st.at,last:undefined,acc:new Map()}],root,ids[i])
              .filter(r=>!i||close(v.at,r.at)));
          }
          for(const v of parallel)if(!t.end||bars.some(b=>close(b.end,v.at)))push({...v,last:undefined});
          continue;
        }
        for(let m of list){
          if(only&&m.n.lane!==only||!allowed(m.n))continue;
          if(o.rest==='skip'){
            if(!st.last&&m.tone.d==='0')continue;
            while(m.tone.d==='0'){
              const following=starts.get(root+':'+stopAt(m))?.find(x=>x.n.lane===m.n.lane);
              if(!following||!allowed(following.n))break;m=following;
            }
            if(m.tone.d==='0'||!allowed(m.n))continue;
          }
          const chord=t.tones.length>1&&!o.rhythm;
          if(chord&&(m.rank||t.tones.length!==m.size))continue;
          if(!chord&&!o.rhythm&&(o.chord==='top'&&m.rank!==m.size-1||o.chord==='bottom'&&m.rank))continue;
          if(!canFollow(st.last,m)||t.start&&m.n.at!==m.start)continue;
          const rest=m.tone.d==='0';
          if(rest&&carriedRest.has(m.n.id))continue;
          if(!exact&&m.prev||exact&&(!!m.prev!==!!t.tie||!!m.next!==!!t.next))continue;
          if(exact&&byTime&&(m.ratio!==(t.ratio??'')||!t.wild&&((m.n.dots??0)!==t.dots)))continue;
          const next={...st,acc:new Map(st.acc),ink:st.ink.slice()};
          const row=members.get(m.n.id)!;
          if(chord?![...t.tones].sort((a,b)=>height(a)-height(b)).every((v,j)=>pitch(v,row[j],next,m.start))
              :!pitch(t.tones[0],m,next,m.start))continue;
          let tail=m;
          const add=(v:Member)=>next.ink.push({kind:'pitch',id:v.n.id,at:v.n.at,index:v.idx});
          if(chord||o.rhythm)row.forEach(add);else add(m);
          if(!exact){
            while(true){
              const other=rest?starts.get(root+':'+stopAt(tail))?.find(x=>x.n.lane===tail.n.lane&&x.tone.d==='0'):tail.next;
              if(!other||!allowed(other.n))break;
              if((chord||o.rhythm)&&tail.size>1&&!members.get(tail.n.id)!.every(x=>x.next?.n===other.n))break;
              tail=other;if(chord||o.rhythm)members.get(tail.n.id)!.forEach(add);else add(tail);
            }
          }
          next.at=stopAt(tail);next.last=tail;
          if(t.end&&next.at!==measureAt(bars,tail.n.at)?.end)continue;
          if(byTime&&!t.wild){
            const factor=(next.at-m.n.at)/t.length;
            if(!close(factor,next.factor??(o.approx?factor:1)))continue;
            next.factor=factor;
          }
          push(next);
        }
      }
      states=[...unique.values()];if(!states.length)return [];
    }
    return states;
  }
  const seen=new Set<string>();
  for(const n of index.notes){
    if(!allowed(n))continue;
    const m=members.get(n.id)![0],bar=measureAt(bars,n.at)!;
    const beat=QUARTER*4/bar.meter.denominator,off=n.at-bar.start;
    if(o.beat==='bar'&&off||o.beat==='on'&&!close(off%beat,0)||o.beat==='off'&&close(off%beat,0)
      ||o.beat==='source'&&!close(off,o.offset??0)||o.meter&&o.meter!==bar.meter.numerator+'/'+bar.meter.denominator)continue;
    const owner=roots.findIndex(l=>l.id===m.owner);
    if(owner<0||owner+lines.length>roots.length)continue;
    const key=owner+':'+n.at;
    if(seen.has(key))continue;seen.add(key);
    let states:State[]=[{at:n.at,ink:[],acc:new Map()}];
    for(let j=0;j<lines.length&&states.length;j++){
      states=run(lines[j],states.map(v=>({...v,at:n.at,last:undefined,acc:new Map()})),roots[owner+j].id);
    }
    for(const v of states){
      const first=v.ink[0];if(first?.kind!=='pitch')continue;
      const head=members.get(first.id)![0];
      const ids=[...new Set(v.ink.map(p=>p.kind==='pitch'?p.id:''))];
      const key=ids.join(' ');
      if(seen.has(key))continue;seen.add(key);
      found.push({lane:head.n.lane,at:head.n.at,picks:v.ink.map(p=>p.kind==='pitch'?{...p,id:index.source.get(p.id)!}:p),label:ids.slice(0,15).map(id=>eventText(members.get(id)!.map(x=>x.tone))).join(' ')+(ids.length>15?' …':'')});
    }
  }
  return found;
}
export function selectedText(index:Index,selection:Map<string,Set<number>>,rhythm=false){
  const {members,lanes,notes,roots,groups}=index;
  const byLane=new Map<string,Note[]>();
  const allByLane=new Map<string,Note[]>();
  for(const n of notes)if(selection.has(n.id)){
    if(!byLane.has(n.lane))byLane.set(n.lane,[]);
    byLane.get(n.lane)!.push(n);
  }
  for(const n of notes){
    if(!allByLane.has(n.lane))allByLane.set(n.lane,[]);
    allByLane.get(n.lane)!.push(n);
  }
  const accepted=new Map(selection);
  const complete=new Map<string,NonNullable<Score['tuplets']>>();
  for(const [lane,seq] of byLane){
    const first=seq[0].at,end=tickEnd(seq.at(-1)!);
    const relevant=(groups.get(lane)??[]).filter(g=>g.at<end&&tickEnd(g)>first);
    if(relevant.some(g=>g.at<first||tickEnd(g)>end))throw Error('请选完整的多连音组，再从选区读取。');
    complete.set(lane,relevant);
  }
  const render=(n:Note)=>{
    const indices=accepted.get(n.id)!;
    const all=members.get(n.id)!;
    const row=all.filter(m=>!indices.size||indices.has(m.idx));
    const m=row[0]??all[0];
    const tones=rhythm?m.tone.d==='0'?'0':'X':eventText((row.length?row:all).map(x=>x.tone));
    const dots=n.dots??0,base=m.written/(2-2**-dots);

    const ticks=base>=96?'-'.repeat(Math.max(0,Math.round(base/96)-1)):'/'.repeat(Math.max(0,Math.round(Math.log2(96/base))));
    const has=(side:'prev'|'next')=>row.length&&row.every(x=>x[side]&&accepted.has(x[side]!.n.id));
    const prev=has('prev'),next=has('next');
    const ts=complete.get(n.lane)??[];
    return ts.filter(t=>t.at===n.at).sort((a,b)=>b.length-a.length).map(g=>{
      const parent=ts.find(t=>t.id===g.parent);
      return '{'+g.count+':'+Math.round(g.count*tupletScale(g)/tupletScale(parent))+';';
    }).join('')+(!prev&&next?'(':'')+tones+ticks+'.'.repeat(dots)+(prev&&!next?')':'')+'}'.repeat(ts.filter(g=>tickEnd(g)===tickEnd(n)).length);
  };
  for(const line of byLane.values())if(line.some((n,i)=>i&&!close(tickEnd(line[i-1]),n.at)))throw Error('请选择时间连续的音符。');
  const result:string[]=[];
  for(const root of roots){
    const children=[...lanes.values()].filter(l=>l.parent===root.id&&byLane.has(l.id));
    let main=byLane.get(root.id);
    if(children.length){
      const start=Math.min(...children.map(l=>byLane.get(l.id)![0].at));
      const end=Math.max(...children.map(l=>tickEnd(byLane.get(l.id)!.at(-1)!)));
      if(!main||main[0].at>start||tickEnd(main.at(-1)!)<end){
        const context=(allByLane.get(root.id)??[]).filter(n=>n.at<end&&tickEnd(n)>start);
        main=[...(new Map([...(main??[]),...context].map(n=>[n.id,n])).values())].sort((a,b)=>a.at-b.at);
      }
      for(const n of main)if(!accepted.has(n.id))accepted.set(n.id,new Set());
    }
    if(!main){for(const child of children)result.push(byLane.get(child.id)!.map(render).join(' '));continue;}
    const tokens:string[]=[];
    for(let i=0;i<main.length;){
      const part=children.filter(l=>byLane.get(l.id)![0].at===main[i].at);
      if(!part.length){tokens.push(render(main[i++]));continue;}
      const end=tickEnd(byLane.get(part[0].id)!.at(-1)!);
      const block:Note[]=[];
      while(i<main.length&&main[i].at<end)block.push(main[i++]);
      tokens.push('<'+[block,...part.map(l=>byLane.get(l.id)!)].map(row=>row.map(render).join(' ')).join(';')+'>');
    }
    result.push(tokens.join(' '));
  }
  return result.join('\n');
}
