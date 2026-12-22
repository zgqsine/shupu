import type {Score} from './score.js';
import type {ElementSelection} from './elements.js';

export function exchangeSummary(score:Score){
  const main=score.lanes.filter(l=>!l.parent).length;
  const extra=score.lanes.length-main;
  const tones=score.notes.reduce((n,note)=>n+(note.placeholder?0:note.unpitched?1:note.pitches.length),0);
  return score.measures.length+' 小节 · '+main+' 个声部'+(extra?' · '+extra+' 条临时声部':'')+' · '+tones+' 个记谱音';
}

// Keep the original warning strings available to file-only callers.
export function exchangeDetails(score:Score,jp:boolean){
  const details=new Map<string,ElementSelection[]>();
  const add=(label:string, items:ElementSelection[])=>{
    if(items.length)details.set(items.length+label,items);
  };
  add(' 个页面对象（形状、图片、文本框及页面装饰）不写入。保留版式请另导出 PDF。',
    (score.pageObjects??[]).map(o=>({kind:'page-object',id:o.id})));
  add(' 个局部间距约束不写入。',(score.layoutGaps??[]).map(o=>({kind:'layout-gap',id:o.id})));
  add(jp?' 条速度线不写入。':' 条速度线按多个速度点写入，数谱重新导入时恢复连续渐变。',
    (score.tempoLines??[]).map(o=>({kind:'tempo-line',id:o.id})));
  if(jp)add(' 个和弦代号不写入。',(score.chordSymbols??[]).map(o=>({kind:'chord-symbol',id:o.id})));
  return details;
}

// Associate each report entry with the exact object that caused it.
export function reportTargets(result:Map<string,ElementSelection[]>){
  return (notice:string,pick:ElementSelection)=>{
    const rows=result.get(notice)??[];
    rows.push(pick);result.set(notice,rows);
  };
}
