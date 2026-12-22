import {measureAt, measureTable, type Score} from './score.js';
export function foldBlocks(s:Score,bars:ReturnType<typeof measureTable>){
  const result=new Map<number,{lane?:string;reason:string}[]>();
  const block=(at:number,reason:string,lane?:string,end=at)=>{
    const i=measureAt(bars,at)?.index;
    if(i===undefined)return;
    for(let j=i;j<bars.length&&(j===i||bars[j].start<end);j++){
      if(!result.has(j))result.set(j,[]);
      result.get(j)!.push({lane,reason});
    }
  };
  for(const m of s.timeMarks??[]){
    if(m.appearance?.visible===false||m.kind==='comment'&&!m.printable)continue;
    block(m.at,'可见拍位记号',m.kind==='comment'&&m.scope==='score'?undefined:m.lane,m.kind==='symbol'?m.end:undefined);
  }
  for(const m of s.chordSymbols??[])block(m.at,'和弦代号',m.lane);
  for(const m of s.tempoMarks??[])if(m.at>0)block(m.at,'速度变化');
  for(const m of s.tempoLines??[])block(m.from,'速度线',m.lane,m.to);
  for(const m of s.pageObjects??[])if(m.mode!=='page')block(m.at,'拍位图文',m.lane);
  for(const m of s.tuplets??[])block(m.at,'多连音',m.lane,m.at+m.length);
  for(const m of s.endings??[])if(bars[m.start])block(bars[m.start].start,'反复房子',undefined,bars[m.end]?.start??bars.at(-1)!.end);
  return (i:number,shown:Set<string>)=>{
    const m=s.measures[i],b=bars[i];
    if(m.pickup||m.length!==384*b.meter.numerator/b.meter.denominator)return '不完整小节';
    if(m.route?.length)return '跳转记号';
    if(m.numberLabel||m.number&&m.number!==String(i+1)||m.numberStep||m.numberAppearance||m.numberDisplay==='show')return '指定的小节编号';
    if(m.highlights&&Object.keys(m.highlights).some(id=>shown.has(id)))return '小节高亮';
    return result.get(i)?.find(x=>!x.lane||shown.has(x.lane))?.reason;
  };
}
