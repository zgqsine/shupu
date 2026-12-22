import { measureAt, measureTable, checkScoreSize, defaultGroups, keyTonic, MAX_LANES, MAX_LYRIC_VERSE, meterLength, newScore, openScore, QUARTER, sound, tick, tickEnd, VALUES } from './score.js';
import type { KeySignature, Meter, Note, Pitch, Score, Verse } from './score.js';
import type { ImportResult } from './musicxml.js';

// JPW-ABC is a text interchange format. Never interpret font escapes, page
// resources, embedded playback commands or paths as executable content.
const limit = 10_000_000;
export async function readJPWABC(file:File) {
  if (file.size > limit) throw Error('JPWABC 文件过大，请分段导入。');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const enc = bytes[0] === 254 && bytes[1] === 255 || bytes[0] === 0 ? 'utf-16be'
    : bytes[0] === 255 && bytes[1] === 254 || bytes[1] === 0 ? 'utf-16le' : 'utf-8';
  try { return new TextDecoder(enc,{fatal:true}).decode(bytes); }
  catch {
    if (enc === 'utf-8') return new TextDecoder('gb18030',{fatal:true}).decode(bytes);
    throw Error('JPWABC 编码不完整。');
  }
}
type Warn = (message:string)=>void;
type Item = { absolute:number; note:Note; opens:number; closes:number; tuplet?:number };
type Bar = { measure?:number; spaced?:boolean; serial:number; index:number; absolute:number; items:Item[]; meter?:Meter; key?:KeySignature;
  repeat?:boolean; end?:boolean; ending?:number[]; duration:number };
type Attachment = { kind:string; address:string; data:string };
const clean = (text:string) => text.replace(/[{}]/g,'').trim().slice(0,300);
function readMeter(raw:string):Meter|undefined {
  const m = raw.match(/(\d+)\/(\d+)/);
  if (!m) return;
  const numerator=+m[1], denominator=+m[2];
  if (numerator>=1 && numerator<=16 && [2,4,8,16].includes(denominator))
    return { numerator, denominator, groups:defaultGroups(numerator,denominator) };
}
function readKey(raw:string):KeySignature|undefined {
  const k=raw.match(/([16])\s*=\s*([#b♯♭]?)([A-G])([#b♯♭]?)/);
  if (!k) return;
  const sign=k[2] || k[4], degree=k[1]==='6'?6:1;
  let fifths='FCGDAEB'.indexOf(k[3])-1;
  if(degree===6) fifths=[-3,-1,1,-4,-2,0,2]['CDEFGAB'.indexOf(k[3])];
  fifths+=/[#♯]/.test(sign)?7:/[b♭]/.test(sign)?-7:0;
  if(Math.abs(fifths)<=7) return {fifths,degree};
}
function pitches(text:string, warn:Warn):Pitch[] {
  const result:Pitch[]=[];
  for (const [,sign,digit,oct] of text.matchAll(/(#b|b#|#{1,2}|b{1,2}|n)?([1-7])([gd',]*)/g)) {
    const octave=4+oct.replace(/[d,]/g,'').length-oct.replace(/[g']/g,'').length;
    const natural=sign==='n'||sign==='#b'||sign==='b#';
    if(octave<0||octave>8) warn('超出可用八度的音已移至边界。');
    result.push({degree:+digit, octave:Math.min(8,Math.max(0,octave)), alter:natural||!sign?0:sign.startsWith('#')?sign.length:-sign.length, ...(natural?{natural:true}:{})});
  }
  return result;
}
const symbolNames = {DunYin:'staccato', ZhongYin:'accent', YanYin:'fermata', BaoChiYin:'tenuto', HuanQi:'breath'} as const;
function mark(note:Partial<Note>, name:string) {
  if(Object.hasOwn(symbolNames,name)) note[symbolNames[name as keyof typeof symbolNames]]=true;
  else if(name==='BoYin'||name==='ChanYin') (note.ornaments??={})[name==='BoYin'?'upper-mordent':'trill']={};
  else if(/^Force-[a-z]{1,6}$/i.test(name)) note.dynamic=name.slice(6);
  else return false;
  return true;
}

// Keep printed order until all addresses (including lyrics) have been resolved.
// @bar,n counts note groups, whereas the older @@ form counts layout tokens.
function parseVoice(raw:string, warn:Warn, id:()=>string) {
  const rows:Bar[][]=[], items:Item[]=[], bars:Bar[]=[];
  let row:Bar[]=[], absolute=1;
  const next=():Bar=>({serial:bars.length+1,index:items.length,items:[],absolute,duration:0});
  let bar=next(), pending:Partial<Note>={}, opens=0, tuple=0, tupleEnd=-1;
  const stack:('arc'|'tuplet'|'paren')[]=[];
  function finish() {
    if(!bar.items.length) return;
    row.push(bar); bars.push(bar); bar=next();
  }
  function line() { if(row.length) rows.push(row); row=[]; }
  const source=raw.replace(/\+A[+-]\d+(?:\.\d+)?/g,'').replace(/X\\x[0-9a-f]{4}/gi,()=>{warn('专用打击乐字形按 X 转入。');return 'X';}).replace(/\{C:[^}]*\}/gi,'').replace(/"[^"]*"/g,()=>{warn('独立文字行和页面说明未转入。');return '';});
  const explicitRows=source.includes('$');
  const tokens=/\$\([^)]*\)|\$|\{[^{}]*\}|:\|:|:\||\|:|\|\]|\|\||::|\||\[(?:\d+\.)+|\d{1,3}\/\d{1,3}|(?:\[[#bn1-7gd',\s]+\]|[#bn]{0,2}[0-7][gd',]*|[Xx][\u4e00-\u9fff]?)_*\.*-*|[()]|\n|[^\s]/g;
  for(const match of source.matchAll(tokens)) {
    const t=match[0];
    if(t==='\n'||t.startsWith('$')) {
      if(t==='\n'&&explicitRows) continue;
      if(t.startsWith('$')) absolute++;
      if(!bar.items.length) {
        if(t.includes(',')&&row.length) row[0].spaced=true;
        line();bar.absolute=absolute;
      }
      continue;
    }
    if(t==='|'||t==='|]'||t==='||'||t===':|'||t==='|:'||t===':|:'||t==='::') {
      if(t.startsWith(':')) bar.end=true;
      absolute++; finish(); bar.absolute=absolute;
      if(t.endsWith(':')) bar.repeat=true;
      continue;
    }
    if(/^\[\d+\./.test(t)) {bar.ending=t.slice(1,-1).split('.').map(Number).filter(n=>n>=1&&n<=8);continue;}
    if(/^\d+\//.test(t)) { absolute++; bar.meter=readMeter(t); if(!bar.meter) warn('不支持的拍号沿用前一小节。');continue; }
    if(t.startsWith('{')) {
      const value=t.slice(1,-1);
      if(/^\(\d+$/.test(value)) { tuple=+value.slice(1); tupleEnd=items.length+tuple; stack.push('tuplet'); }
      else if(readKey(value)) {bar.key=readKey(value);bar.meter=readMeter(value)??bar.meter;}
      else if(/^[1-7gdb#',]+$/.test(value)) {
        const notes=pitches(value,warn).slice(0,64).map(p=>({id:id(),pitches:[p],value:24}));
        if(notes.length) pending.grace={before:{notes}};
      } else if(value.startsWith('(')) {opens++;stack.push('arc');}
      else if(!mark(pending,value)) warn('部分内嵌记号或格式指令未转入。');
      continue;
    }
    if(t==='(') {
      if(/\s/.test(source[match.index!+1]??'')) {stack.push('paren');absolute++;}
      else { opens++;stack.push('arc'); }
      continue;
    }
    if(t===')') {
      // An arc may start on the very last member of a tuplet.
      if(items.length===tupleEnd){
        const idx=stack.lastIndexOf('tuplet');
        tupleEnd=-1;
        if(idx!==-1){stack.splice(idx,1);continue;}
      }
      const role=stack.pop();
      if(role==='arc'&&items.length) items.at(-1)!.closes++;
      if(role==='paren') absolute++;
      continue;
    }
    if(!/^[#bn0-7Xx\[]/.test(t)||t==='[') {warn('部分旋律字符未识别，请核对节奏。');continue;}
    const chord=pitches(t,warn);
    if(chord.length>8) warn('叠音仅保留前八个音。');
    const depth=t.match(/_/g)?.length??0,dots=Math.min(3,t.match(/\./g)?.length??0), dashes=t.match(/-/g)?.length??0;
    const value=QUARTER/2**Math.min(depth,5);
    const length=value*(2-2**-dots)+QUARTER*dashes;
    if(depth>5||length>3072) throw Error('存在超出支持范围的音符时值。');
    if(opens>128||stack.length>512) throw Error('弧线嵌套过深，请检查括号是否闭合。');
    const note:Note={...pending,id:id(),lane:'',at:0,length,pitches:chord.slice(0,8)};
    if(!dashes) {note.value=value; if(dots) note.dots=dots;}
    if(/^[Xx]/.test(t)) {note.unpitched=true; if(/[\u4e00-\u9fff]/.test(t)) note.text=t[1];}
    if(!chord.length&&!note.unpitched) delete note.grace;
    const item={absolute,note,opens,closes:0,tuplet:tuple||undefined};
    bar.items.push(item);items.push(item);absolute++;
    pending={};opens=0;tuple=0;
  }
  finish();line();
  for(const b of bars) {
    for(let i=0;i<b.items.length;i++){
      const group=b.items[i].tuplet;
      if(!group) continue;
      const members=b.items.slice(i,i+group);
      if(group<2||group>99||members.length!==group||members.some((m,j)=>j&&m.tuplet)){
        delete b.items[i].tuplet;warn('不完整或嵌套连音组按普通时值转入。');continue;
      }
      const normal=group===2?3:2**Math.floor(Math.log2(group-1));
      for(const m of members) m.note.length*=normal/group;
    }
    b.duration=tick(b.items.reduce((n,item)=>n+item.note.length,0));
  }
  return {rows,items,bars};
}

function lyricTokens(line:string) {
  const result:(Omit<Verse,'number'>|null)[]=[];
  let prefix='';
  for(const m of line.matchAll(/\{[^{}]*\}|[A-Za-zÀ-ÿ]+(?:['’][A-Za-zÀ-ÿ]+)*|[^\s]/gu)){
    const t=m[0], previous=result.at(-1);
    if(t==='/') result.push(null);
    else if(t==='-'&&previous) previous.syllabicNext=true;
    else if(/^[，。！？、,.!?;:；：”’）》…]$/.test(t)&&previous) previous.text=clean(previous.text+t);
    else if(/^[“‘（《]$/.test(t)) prefix+=t;
    else {
      const parts=t.match(/^\{(.*?)\[(.*?)\]\}$/);
      const text=clean(prefix+(parts?.[2]??t).replace(/_+\.?/g,''));
      if(text) result.push({text,...(parts?{prefix:clean(parts[1])}:{})});
      prefix='';
    }
  }
  return result;
}
function applyWords(raw:string,bars:Bar[],items:Item[],warn:Warn) {
  const entries=[...raw.matchAll(/^W(\d+)(?:-(\d+))?(?:\([^)\n]*\))?@(\d+),(\d+)(?:\([^)\n]*\))?\s*:/gmi)];
  if(raw&&!entries.length) warn('歌词段落格式未识别。');
  entries.forEach((m,i)=>{
    const start=bars[+m[3]-1]?.index+Number(m[4])-1, verse=+m[1];
    if(!Number.isInteger(start)||start<0||!verse||verse>MAX_LYRIC_VERSE) {warn('部分歌词起点或段号超出范围。');return;}
    const text=raw.slice(m.index!+m[0].length,entries[i+1]?.index);
    if(/_/.test(text)) warn('歌词内的节奏下划线按普通文字转入。');
    lyricTokens(text).forEach((v,j)=>{
      if(!v) return;
      const note=items[start+j]?.note;
      if(!note) {warn('部分歌词超出旋律长度。');return;}
      const list=note.verses??=[];
      if(list.some(x=>x.number===verse)) {warn('同一位置有重复歌词，仅保留第一份。');return;}
      list.push({number:verse,...v,...(m[2]&&+m[2]>verse?{rows:Math.min(12,+m[2]-verse+1)}:{})});
    });
  });
}

function systems(rows:Bar[][],attachments:Attachment[],warn:Warn) {
  const braces=new Map<string,number>(), names=new Map<string,string>();
  for(const a of attachments){
    const fields=a.data.split(',').map(x=>x.trim());
    if(a.kind==='Brace'&&fields[0]==='ZhiKuoHao'&&fields[1]==='Right'){
      const n=Number(fields.at(-1));
      braces.set(a.address,n>=2&&Number.isInteger(n)?n:+fields[2]>=50?4:+fields[2]>=34?3:2);
      if(!n) warn('旧版谱的声部数按括号高度与小节数推断，请核对分组。');
    }
    if(a.kind==='Text'&&fields[0]==='PartName') names.set(a.address,clean(fields[1]??''));
  }
  const legacy=new Map<number,number>();
  const rowAt=new Map(rows.map((row,i)=>[row[0].absolute,i]));
  for(const [address,voices] of braces){
    if(!address.startsWith('@')) continue;
    const pos=+address.slice(1);
    // Absolute layout indices can differ by a few invisible controls in old files.
    for(const d of [0,1,-1,2,-2,3,-3]){
      const r=rowAt.get(pos+d);
      if(r===undefined||rows[r+1]?.length!==rows[r].length) continue;
      legacy.set(r,voices);break;
    }
  }
  const groups:Bar[][][]=[], labels:string[]=[];
  let lastCount=2;
  for(let r=0;r<rows.length;){
    const first=rows[r][0];
    const paired=first.spaced&&rows[r+1]?.[0].spaced&&legacy.size;
    const n=braces.get(first.serial+',1')??legacy.get(r)??(paired?lastCount:1);
    if(n>1) lastCount=n;
    let count=1;
    while(count<n&&rows[r+count]?.length===rows[r].length) count++;
    if(count!==n) warn('部分声部行小节数不一致，未强行合并。');
    const group=rows.slice(r,r+count);
    group.forEach((row,l)=>{ const label=names.get(row[0].serial+',1')??names.get('@'+row[0].absolute); if(label&&!labels[l]) labels[l]=label; });
    groups.push(group);r+=count;
  }
  return {groups,labels};
}

export function importJPWABC(text:string, filename=''):ImportResult {
  if(text.length>limit||text.includes('\0')) throw Error('文件过大或不是 JPWABC 文本谱。');
  const sections=new Map<string,string>();
  const chunks=text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').split(/^[ \t]*\.(\w+)[ \t]*$/gm);
  for(let i=1;i<chunks.length;i+=2) {
    const name=chunks[i].toLowerCase();
    if(!sections.has(name)||!sections.get(name)) sections.set(name,chunks[i+1].trim());
  }
  const section=(key:string)=>sections.get(key)??'';
  if(!section('voice')||(!sections.has('title')&&!/JPW-ABC/i.test(chunks[0]))) throw Error('未找到 JPWABC 的标题或旋律段，请在 JP-Word 中另存为 .jpwabc。');
  const messages=new Set<string>(), warn:Warn=s=>messages.add(s);
  let serial=0;
  const id=()=>{if(++serial>500000) throw Error('乐谱过大，请分段导入。'); return 'jp'+serial;};
  const fields=new Map(section('title').split('\n').map(l=>[l.split('=')[0].trim(),l.slice(l.indexOf('=')+1).trim()]));
  const field=(name:string)=>fields.get(name)??'';
  const {rows,items,bars}=parseVoice(section('voice'),warn,id);
  if(!items.length) throw Error('旋律段没有可识别的音符。');
  const attachments:Attachment[]=[];
  for(const m of section('attachments').matchAll(/^(\w+)@(@\d+|\d+,\d+|\d+[LR])\([^)\n]*\)\s*=\s*(.*)$/gm))
    attachments.push({kind:m[1],address:m[2],data:m[3]});
  if(attachments.some(a=>a.address.startsWith('@'))) warn('旧版绝对编号的附件按谱面顺序匹配，请核对位置。');
  const {groups,labels}=systems(rows,attachments,warn);
  const voices=groups.reduce((n,g)=>Math.max(n,g.length),1);
  checkScoreSize(groups.reduce((n,g)=>n+g[0].length,0),voices,items.length);
  const time=field('KeyAndMeters');
  let meter=readMeter(time)??bars[0].meter??readMeter('4/4')!;
  const score=newScore(meter.numerator,meter.denominator);
  score.key=readKey(time)??bars[0].key??{degree:1,fifths:0};
  score.tonic=keyTonic(score.key);
  if(section('voice').includes('0/4')) warn('散板按实际时长转入。');
  if(!readMeter(time)&&!bars[0].meter) warn('没有识别到起始拍号，按 4/4 处理。');
  if(!readKey(time)&&!bars[0].key) warn('没有识别到起始调号，按 1=C 处理。');
  score.title=clean(field('Title'))||clean(filename.replace(/\.jpwabc$/i,''))||'未命名乐谱';
  score.subtitle=clean([field('SubTitle'),field('SubTitle2')].filter(Boolean).join(' '));
  const credit=field('WordsByAndMusicBy');
  if(credit.startsWith('{')&&credit.includes(',')){
    const a=credit.slice(1,-1).split(',').map(clean);
    [score.lyricist,score.composer,score.arranger]=a;
    if(a.length>3) score.credit=clean(a.slice(3).join(' '));
  } else score.credit=clean(credit);
  const tempo=field('Expression').match(/J\s*=\s*(\d+)/i);
  if(tempo) score.tempo=Math.min(300,Math.max(20,+tempo[1]));
  score.lanes=Array.from({length:voices},(_,l)=>({id:'v'+(l+1),name:labels[l]||(voices===1?'旋律':'声部 '+(l+1)),octave:4}));
  score.measures=[];
  applyWords(section('words'),bars,items,warn);
  let start=0, tonic=score.tonic;
  let inferredTies=0;
  const arcs=new Map<string,{note:Note;tonic:number}[]>();
  function place(b:Bar,lane:string,at:number) {
    const stack=arcs.get(lane)??[];
    arcs.set(lane,stack);
    let elapsed=0;
    for(const [i,item] of b.items.entries()){
      const {note,opens,closes,tuplet}=item;
      note.lane=lane;note.at=tick(at+elapsed);elapsed+=note.length;
      note.length=tick(tick(at+elapsed)-note.at);
      score.notes.push(note);
      if(tuplet){
        const members=b.items.slice(i,i+tuplet), length=tick(members.reduce((sum,m)=>sum+m.note.length,0));
        const unit=VALUES.find(v=>v===note.value)??48;
        (score.tuplets??=[]).push({lane,id:id(),at:note.at,length,count:tuplet,unit,written:members.reduce((sum,m)=>sum+(m.note.value??unit)*(2-2**-(m.note.dots??0)),0)});
      }
      // In (1 (1) 1) the middle event ends one arc and starts another.
      // Close the incoming arcs before stacking outgoing ones.
      for(let n=0;n<closes;n++){
        const first=stack.pop(), prev=first?.note;
        if(!prev||prev===note||!(prev.pitches.length||prev.unpitched)||!(note.pitches.length||note.unpitched)){
          warn('部分弧线端点不在音符上，未转入。');continue;
        }
        const tie=prev.pitches.length===1&&note.pitches.length===1&&tickEnd(prev)===note.at&&sound(prev.pitches[0],first.tonic)===sound(note.pitches[0],tonic);
        if(tie)inferredTies++;
        score.spans.push({id:id(),from:prev.id,to:note.id,...(tie?{kind:'tie',pitch:0,targetPitch:0}:{kind:'slur'})});
      }
      for(let n=0;n<opens;n++) stack.push({note,tonic});
    }
  }
  for(const group of groups) {
    for(let i=0;i<group[0].length;i++){
      const parallel=group.map(r=>r[i]), first=parallel[0];
      const change=parallel.find(b=>b.meter)?.meter, key=parallel.find(b=>b.key)?.key;
      if(change) meter=change;
      if(key) tonic=keyTonic(key);
      const length=parallel.reduce((max,b)=>Math.max(max,b.duration),0);
      if(length>3072) throw Error('小节过长，请检查第 '+first.serial+' 个小节附近的小节线。');
      if(parallel.some(b=>b.duration!==length)) warn('部分声部时长不一，短声部末尾补休止。');
      const index=score.measures.length;
      for(const b of parallel) b.measure=index;
      if(first.ending?.length) (score.endings??=[]).push({id:id(),start:index,end:index,passes:first.ending});
      if(first.end&&score.endings?.at(-1)?.passes.includes(1)) score.endings.at(-1)!.end=index;
      score.measures.push({length,...(change?{meter}:{}),...(key?{key,tonic}:{}),...(index===0&&length<meterLength(meter)?{pickup:true}:{}),
        ...(first.repeat?{repeatStart:true}:{}),...(first.end?{repeatEnd:2}:{})});
      parallel.forEach((b,l)=>place(b,score.lanes[l].id,start));
      start=tick(start+length);
    }
  }
  const table=measureTable(score);
  const absoluteNotes=new Map(items.map(m=>[m.absolute,m.note]));
  for(const a of attachments){
    const [barNo,offset]=a.address.split(',').map(Number);
    const note=a.address.startsWith('@')?absoluteNotes.get(+a.address.slice(1)):items[bars[barNo-1]?.index+offset-1]?.note;
    const [name,arg]=a.data.split(',').map(s=>s.trim());
    if(a.kind==='Brace'||name==='PartName') continue;
    if(a.kind==='Often'&&name.startsWith('Repeat-')){
      const kind=({ 'Repeat-DS':'ds','Repeat-DC':'dc','Repeat-Segno':'segno','Repeat-Coda':'coda' } as const)[name as 'Repeat-DS'|'Repeat-DC'|'Repeat-Segno'|'Repeat-Coda'];
      const edge=a.address.match(/^(\d+)([LR])$/);
      const startMark=kind==='segno'||kind==='coda';
      let pos=note?measureAt(table,note.at)?.index:undefined;
      if(edge){
        const base=bars[+edge[1]-1]?.measure;
        if(base!==undefined) pos=base+(edge[2]==='R'?1:0)-(startMark?0:1);
      }
      if(kind&&pos!==undefined&&score.measures[pos]){
        const routes=score.measures[pos].route??=[];
        if(!routes.some(m=>m.kind===kind)) routes.push({id:id(),kind,target:'1'});
        warn('跳转按普通目标匹配，请核对反复、尾声和结束位置。');
        continue;
      }
    }
    if(a.kind==='Often'&&note&&mark(note,name)) continue;
    if(a.kind==='Text'&&note&&name==='Default'&&arg&&!arg.includes('{')) {note.text=clean(arg);continue;}
    if(a.kind==='Branch'&&note&&score.lanes.length<MAX_LANES){
      const branch=a.data.replace(/\{C:[^}]*\}/gi,'').match(/^[^{]*\{((?:[^{}]|\{[^{}]*\})*)\}(?:,\s*\{((?:[^{}]|\{[^{}]*\})*)\})?/);
      const body=branch?.[1];
      if(body) {
        const sub=parseVoice(body,warn,id);
        const end=tick(note.at+sub.bars.reduce((sum,b)=>sum+b.duration,0));
        if(sub.items.length&&end<=start){
          if(branch?.[2])lyricTokens(branch[2]).forEach((v,i)=>{
            if(!v)return;
            const target=sub.items[i]?.note;
            if(target)target.verses=[{number:1,...v}];
            else warn('临时声部部分歌词超出旋律长度。');
          });
          const lane={id:id(),name:'临时声部',octave:4,parent:note.lane,start:note.at,end};
          score.lanes.push(lane);
          let pos=note.at;
          for(const b of sub.bars){
            const mainBar=measureAt(table,pos);
            if(mainBar) tonic=mainBar.tonic;
            if(!mainBar||tick(pos+b.duration)>mainBar.end){
              for(const m of b.items) if(m.tuplet){
                delete m.tuplet;
                warn('临时声部跨小节连音组仅保留实际时值。');
              }
            }
            place(b,lane.id,pos);
            pos=tick(pos+b.duration);
          }
          warn('临时声部按附加旋律转入，请核对起止拍与歌词。');continue;
        }
      }
    }
    if(a.kind==='Branch') warn('部分附加旋律缺少明确的音符锚点或超出范围，未转入。');
    else warn('部分图形、文字、自由线条或专用记号未转入。');
  }
  if([...arcs.values()].some(stack=>stack.length)) warn('未闭合的弧线已略过。');
  if(section('page')||section('options')) warn('使用数谱重新排版，原页设置、字体及手动位置不保留。');
  if(inferredTies)warn('有 '+inferredTies+' 处相邻同音弧线按同音连线处理，请核对是否需要重新发音。');
  const warnings=Array.from(messages,text=>({text}));
  score.importNotices=warnings;
  return {score:openScore(JSON.stringify(score)),warnings};
}
