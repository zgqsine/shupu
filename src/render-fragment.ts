// Compact, UI-independent engraving for an incomplete measure or a search pattern.
// Horizontal positions are shared by all voices. No implicit rests or page margins.
import {arcGeometry,connected} from './notation.js';
import {curlyBrace,tupletBridge} from './engraving-primitives.js';
import {tick,QUARTER,TEXT_STYLES,textFontStack,type Meter} from './score.js';
import {parseMusic,type Term} from './fragment-notation.js';
import {doubleSharpPath} from './accidental-outline.js';

export interface FragmentOptions {
  meter?:Meter; offset?:number; font?:string; numeric?:boolean;
}
type Hit={t:Term;at:number;length:number;bars:number;measure:number;beat:number;tuplet?:{id:string};note:{};x:number;roof:number;top:number;bottom:number};
type Row={events:Hit[];top:number;bottom:number;y:number};
type Brace={left:number;right:number;first:number;last:number};
const line=(x:number,y:number,end:number,bottom:number,weight=1.35)=>
  '<path stroke="currentColor" stroke-width="'+weight+'" d="M'+x+' '+y+'L'+end+' '+bottom+'"/>';
const path=(d:string,cls:string)=>'<path class="'+cls+'" fill="none" stroke="currentColor" d="'+d+'"/>';
const escape=(text:string)=>text.replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
const label=(x:number,y:number,s:string,size:number,cls:string)=>
  '<text class="'+cls+'" x="'+x+'" y="'+y+'" font-size="'+size+'" text-anchor="middle">'+escape(s)+'</text>';

export function renderFragment(input:string|Term[][],options:FragmentOptions={}){
  const lines=typeof input==='string'?parseMusic(input,options.numeric):input;
  const meter=options.meter??{numerator:4,denominator:4,groups:[1,1,1,1]};
  const unit=4*QUARTER/meter.denominator,barLength=unit*meter.numerator;
  const rows:Row[]=[],braces:Brace[]=[],columns=new Map<number,{left:number;right:number;x:number;before:number}>();
  const column=(at:number)=>{
    if(!columns.has(at))columns.set(at,{left:0,right:0,x:0,before:0});
    return columns.get(at)!;
  };
  const row=(i:number)=>rows[i]??(rows[i]={events:[],y:0,top:-8,bottom:8});
  let serial=0;
  function place(seq:Term[],lane:number,start:number,origin:number):number{
    let at=start;
    const groups:{id:string;at:number}[]=[];
    for(const t of seq){
      if(t.start)origin=at;
      if(t.branches){
        const first=lane;
        let end=at,last=lane;
        for(const part of t.branches){
          const offset=last;
          end=Math.max(end,place(part,offset,at,origin));
          last=offset+depth(part);
        }
        const left=column(at),right=column(end);
        left.before+=10;right.before+=10;
        braces.push({left:at,right:end,first,last:last-1});
        at=end;continue;
      }
      const col=column(at);
      const sign=t.tones.some(v=>v.sign!==undefined);
      const halfLabel=t.numericLabel?4*t.numericLabel.length:0;
      col.left=Math.max(col.left,halfLabel,11+(sign?12:0)+(t.start?6:0));
      col.right=Math.max(col.right,halfLabel,11+t.dash*16+t.dots*5+(t.wild?8:0)+(t.end?5:0));
      const measure=Math.floor((at-origin)/barLength+1e-9);
      let beat=origin+measure*barLength;
      for(const span of meter.groups){
        if(tick(beat+unit*span)>at)break;
        beat=tick(beat+unit*span);
      }
      for(const _ of t.begin?.match(/;/g)??[])groups.push({at,id:String(++serial)});
      const tuplet=groups.at(-1);
      const end=tick(at+t.length);
      if(!Number.isFinite(end)||end<=at)throw Error('时值超出预览精度。');
      row(lane).events.push({t,at,length:end-at,bars:t.bars,measure,beat:tuplet?.at??beat,tuplet,note:{},x:0,roof:-8,top:-8,bottom:8});
      if(t.finish)groups.splice(-t.finish.length);
      at=end;
    }
    return at;
  }
  function depth(seq:Term[]):number{
    return seq.reduce((v,t)=>Math.max(v,t.branches?.reduce((sum,part)=>sum+depth(part),0)??1),1);
  }
  for(const seq of lines)place(seq,rows.length,0,-(options.offset??0));
  let width=3;
  for(const [,c] of [...columns].sort(([a],[b])=>a-b)){
    c.x=width+c.before+c.left;width=c.x+c.right;
  }
  const anchors:{row:number;at:number;x:number;y:number}[]=[];
  let svg='',height=0;
  for(const [lane,r] of rows.entries()){
    const events=r.events;
    let body='';
    for(const h of events)h.x=column(h.at).x;
    const stack:{first:number;caption:string}[]=[];
    for(const [i,h] of events.entries()){
      const {t,x}=h,prev=events[i-1],next=events[i+1];
      let y=0;
      for(const [j,v] of t.tones.entries()){
        if(j)y-=19+(Math.max(0,t.tones[j-1].oct)+Math.max(0,-v.oct))*4;
        const symbol=v.sign===undefined?'':['𝄫','♭','♮','♯','𝄪'][v.sign+2];
        if(symbol==='𝄪')body+='<path d="'+doubleSharpPath+'" transform="translate('+(x-16)+' '+(y-9)+')"/>';
        else if(symbol)body+=label(x-11,y-1,symbol,12,'accidental');
        body+=label(x,y+5.5,v.d,16,'digit');
        if(t.wild&&!j)body+=label(x+10,y-1,'*',13,'wildcard');
        for(let p=0;p<Math.abs(v.oct);p++){
          const dy=y+(v.oct>0?-10-p*4:11+p*4+(j?0:t.bars*3));
          body+='<circle cx="'+x+'" cy="'+dy+'" r="1.45"/>';
          h.top=Math.min(h.top,dy-2);h.bottom=Math.max(h.bottom,dy+2);
        }
        h.top=Math.min(h.top,y-(symbol?12:8));
      }
      if(t.numericLabel){
        body+=label(x,19,t.numericLabel,10,'numeric-length');
        h.bottom=22;
      }
      if(t.start)body+=line(x-column(h.at).left+4,-11,x-column(h.at).left+4,10,1);
      if(t.end&&!next?.t.start)body+=line(x+column(h.at).right-4,-11,x+column(h.at).right-4,10,1);
      for(let b=1;b<=h.bars;b++){
        const left=prev&&connected(prev,h,b)?(prev.x+x)/2:x-5;
        const right=next&&connected(h,next,b)?(next.x+x)/2:x+5;
        const dy=8+(b-1)*3;
        body+=line(left,dy,right,dy);h.bottom=Math.max(h.bottom,dy+1);
      }
      for(let k=1;k<=t.dash;k++)body+=line(x+16*k-5,0,x+16*k+5,0);
      for(let k=0;k<t.dots;k++)body+='<circle cx="'+(x+10+16*t.dash+5*k)+'" cy="0" r="1.5"/>';
      h.roof=h.top;
      if(t.tie&&prev){
        const base=Math.min(h.top,prev.roof)-2;
        const arc=arcGeometry([prev.x,base],[x,base],true,base-5);
        body+=path(arc.path,'arc tie');h.top=arc.top;
      }
      for(const ratio of t.begin?.split(';').filter(Boolean)??[]){
        const [n,m]=ratio.split(':');
        stack.push({first:i,caption:n===m?ratio:n});
      }
      for(const _ of t.finish??''){
        const {first,caption}=stack.pop()!;
        const x1=events[first].x-2,x2=x+16*t.dash+2;
        let top=h.top;
        for(let j=first;j<i;j++)top=Math.min(top,events[j].top);
        const bridge=tupletBridge(x1,x2,top-3,caption.length*3);
        body+=path(bridge.shape,'arc tuplet-arc')+label(bridge.mid,top-bridge.rise,caption,10,'tuplet-number');
        h.top=top-bridge.rise-10;
      }
      r.top=Math.min(r.top,h.top);r.bottom=Math.max(r.bottom,h.bottom);
    }
    r.y=height+5-r.top;
    height=r.y+r.bottom+5;
    svg+='<g transform="translate(0 '+r.y+')">'+body+'</g>';
    for(const h of events)anchors.push({row:lane,at:h.at,x:h.x,y:r.y});
  }
  for(const b of braces){
    const first=rows[b.first],last=rows[b.last],top=first.y+first.top,bottom=last.y+last.bottom;
    const a=column(b.left),z=column(b.right);
    for(const [x,d] of [[a.x-a.left-5,1],[z.x-z.left-z.before+5,-1]]){
      svg+='<path class="divisi-brace" d="'+curlyBrace(x,top,(top+bottom)/2,bottom,d,1.45)+'"/>';
    }
  }
  width+=3;
  const font=escape(textFontStack(options.font??TEXT_STYLES.digit.font));
  return {width,height,anchors,svg:height?'<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+'" viewBox="0 0 '+width+' '+height+'" fill="currentColor" font-family="'+font+'" font-weight="600">'+svg+'</svg>':''};
}
