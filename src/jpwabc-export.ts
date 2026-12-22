import type {ElementSelection} from './elements.js';
import {exchangeDetails,reportTargets} from './exchange-review.js';
import { notation, pitchInMeasure } from './notation.js';
import type { Token } from './notation.js';
import { boundaryAt, defaultGroups, endsRepeat, keyName, noteVerses, startsRepeat, tickEnd, tupletScale } from './score.js';
import type { Score, Meter, KeySignature, Pitch } from './score.js';

export function encodeJPWABC(text:string) {
  const data=new Uint8Array(2+text.length*2);
  data.set([255,254]);
  const view=new DataView(data.buffer);
  for(let i=0;i<text.length;i++) view.setUint16(2+i*2,text.charCodeAt(i),true);
  return data;
}
const keyText=(k:KeySignature)=>keyName(k).replace(/([A-G])♭/,'b$1').replace(/([A-G])♯/,'#$1');
const meterText=(m:Meter)=>m.numerator+'/'+m.denominator;
function pitchText(p:Pitch) {
  const sign=p.natural&&!p.alter?'#b':(p.alter>0?'#':'b').repeat(Math.abs(p.alter));
  return sign+p.degree+(p.octave<4?'d':'g').repeat(Math.abs(p.octave-4));
}

// Serialize printed rhythm, including automatically filled rests. A JPW row
// numbers its bars after the preceding row even when the two sound together.
export function exportJPWABC(score:Score) {
  const warnings=new Set<string>();
  const details=exchangeDetails(score,true),warnAt=reportTargets(details);
  const omittedSpans:ElementSelection[]=[],unwrittenLyrics:ElementSelection[]=[];
  function plain(value='') {
    const result=value.replace(/[\x00-\x1f{}\\$[\]"]/g,' ').replace(/,/g,'，').trim();
    if(result!==value.trim()) warnings.add('部分文字中的保留字符已替换。');
    return result;
  }
  const {measures,byLane,links}=notation(score);
  // The editor may divide a held note at beat boundaries. JPW accepts
  // extension strokes even off the beat. Keep one event where possible.
  const splitPoints=new Set(score.lanes.filter(l=>l.parent).map(l=>l.parent+'/'+l.start));
  for(const m of score.timeMarks??[]) splitPoints.add(m.lane+'/'+m.at);
  const owner=new Map<Token,Token>();
  for(const [lane,tokens] of byLane){
    const compact:Token[]=[];
    for(let i=0;i<tokens.length;){
      const first=tokens[i];
      let j=i+1;
      while(j<tokens.length&&tokens[j].note===first.note&&tokens[j].measure===first.measure&&
        !splitPoints.has(lane+'/'+tokens[j].at)) j++;
      const length=tickEnd(tokens[j-1])-first.at;
      const written=first.note.value, dots=first.note.dots??0;
      const short=written&&written<=96&&written*(2-2**-dots)===length;
      if(j>i+1&&!first.tuplet&&(short||length%96===0)&&(first.note.pitches.length||first.note.unpitched)){
        const whole={...first,length,bars:short?Math.log2(96/written!):0,dots:short?dots:0,tail:short?[]:Array.from({length:length/96-1},(_,k)=>first.at+(k+1)*96)};
        for(let k=i;k<j;k++) owner.set(tokens[k],whole);
        compact.push(whole);
      } else for(let k=i;k<j;k++) compact.push(tokens[k]);
      i=j;
    }
    byLane.set(lane,compact);
  }
  const opens=new Map<Token,number>(), closes=new Map<Token,number>();
  const linked=new Set<string>();
  for(const link of links) {
    const from=owner.get(link.from)??link.from, to=owner.get(link.to)??link.to, kind=link.kind;
    if(from===to&&(kind==='tie'||kind==='slur'||(link.fromAt??link.from.at)===(link.toAt??link.to.at))) continue;
    const pick:ElementSelection=link.source!==undefined?{kind:'span',index:link.source}:{kind:'pitch',id:from.note.id,at:from.at,index:0};
    if(kind!=='tie'&&kind!=='slur') {omittedSpans.push(pick);continue;}
    if(kind==='slur'&&from.note.pitches.some(p=>to.note.pitches.some(q=>p.degree===q.degree&&p.octave===q.octave&&p.alter===q.alter)))
      warnAt('同音高之间的连音线在 JP-Word 交换中可能读作同音连线，请核对发音与歌词配位。',pick);
    const pair=from.id+' '+to.id;
    if(linked.has(pair)) continue;
    if(kind==='tie'&&(from.note.pitches.length>1||to.note.pitches.length>1||from.note.unpitched))
      warnAt('叠音或 X 音符的延续关系以弧线表示，请核对播放。',pick);
    linked.add(pair);
    opens.set(from,(opens.get(from)??0)+1);closes.set(to,(closes.get(to)??0)+1);
  }
  function wordText(id:string,v:ReturnType<typeof noteVerses>[number]){
    const lyric=plain(v.text).replace(/\//g,'／');
    const body=v.prefix?plain(v.prefix)+'['+lyric+']':lyric;
    if(v.rhythm||v.rows||v.brace||v.extend)warnAt('歌词保留文字与段号，共用、节奏和延长线请重新检查。',{kind:'mark',field:'lyric',id,verse:v.number});
    return (/^[\u3400-\u9fff][。！？，、；]*$/.test(body)?body:'{'+body+'}')+(v.syllabicNext?'-':'');
  }
  const rows:string[]=[], words:string[]=[], attachments:string[]=[];
  const lanes=score.lanes.filter(l=>!l.parent);
  const index=new Map<string,Map<number,Token[]>>();
  for(const [lane,tokens] of byLane){
    const bars=new Map<number,Token[]>();
    for(const token of tokens){
      if(!bars.has(token.measure)) bars.set(token.measure,[]);
      bars.get(token.measure)!.push(token);
    }
    index.set(lane,bars);
  }
  const dynamics=new Map((score.timeMarks??[]).filter(m=>m.kind==='dynamic').map(m=>[m.lane+'/'+m.at,m.text]));
  const anchors=new Map<string,string>();
  function render(token:Token) {
    const {note,tuplet}=token;
    const bar=measures[token.measure];
    let text='('.repeat(opens.get(token)??0);
    if(tuplet){
      const expected=(tuplet.count===2?3:2**Math.floor(Math.log2(tuplet.count-1)))/tuplet.count;
      if(tuplet.parent||Math.abs(tupletScale(tuplet)-expected)>1e-6) warnAt('嵌套或特殊比例的连音组可能改变时值。',{kind:'tuplet',id:tuplet.id});
      if(tuplet.at===token.at) text+='{('+tuplet.count+'}';
    }
    if(!token.continuation){
      if(note.accent) text+='{ZhongYin}';
      if(note.staccato) text+='{DunYin}';
      if(note.tenuto) text+='{BaoChiYin}';
      if(note.fermata) text+='{YanYin}';
      if(note.ornaments?.trill) text+='{ChanYin}';
      if(note.ornaments?.['upper-mordent']) text+='{BoYin}';
      if(note.grace?.before) text+='{'+note.grace.before.notes.map(g=>pitchText(g.pitches[0])).join('')+'}';
      if(note.grace?.after||note.customMarks?.length||note.rehearsal||note.interNoteText||
        Object.keys(note.ornaments??{}).some(k=>!['trill','upper-mordent'].includes(k)))
        warnAt('部分演奏、后倚音、自定义记号或文字未写入。',{kind:'pitch',id:note.id,at:token.at,index:0});
    }
    const digits=note.pitches.map(p=>pitchText(pitchInMeasure(score,token,bar.tonic,p,measures)));
    text+=note.unpitched?'X':digits.length>1?'['+digits.join('')+']':digits[0]??'0';
    text+='_'.repeat(token.bars)+'.'.repeat(token.dots)+'-'.repeat(token.tail.length);
    if(tuplet&&Math.abs(tickEnd(token)-tickEnd(tuplet))<1e-6) text+=')';
    return text+')'.repeat(closes.get(token)??0);
  }
  const endings=new Map(score.endings?.map(e=>[e.start,e.passes.join('.')]));
  let serial=0;
  for(let first=0;first<measures.length;){
    let end=first+1;
    while(end<measures.length&&end-first<4&&!measures[end-1].system) end++;
    if(lanes.length>1) attachments.push('Brace@'+(serial+1)+',1(-2.20,-2.18) = ZhiKuoHao, Right, '+(20*(lanes.length-1)).toFixed(1)+', [], 0.00, $FF000000, True, '+lanes.length);
    for(const lane of lanes){
      if(lane.name) attachments.push('Text@'+(serial+1)+',1(-4.25,-0.50) = PartName, '+plain(lane.name));
      const row:string[]=[];
      for(let i=first;i<end;i++){
        const bar=measures[i], prev=measures[i-1], tokens=index.get(lane.id)!.get(i)??[];
        serial++;
        if(lane===lanes[0]) for(const mark of bar.route??[]){
          const tag=mark.kind==='segno'?'Segno':mark.kind==='coda'?'Coda':mark.kind==='dc'?'DC':mark.kind==='ds'?'DS':'';
          if(!tag||mark.until||mark.repeat||mark.target!=='1') warnAt('部分跳转目标和结束条件无法完整表达，请在 JP-Word 中核对。',{kind:'route',id:mark.id,index:i});
          if(tag){
            const pos=mark.kind==='segno'||mark.kind==='coda'?',1(0.00,-2.00)':'R(0.00,1.80)';
            attachments.push('Often@'+serial+pos+' = Repeat-'+tag+', {}, []');
          }
        }
        if(i===0&&startsRepeat(boundaryAt(score,0).style)) row.push('|:');
        if(endings.has(i)) row.push('['+endings.get(i)+'.');
        if(prev&&keyText(bar.key)!==keyText(prev.key)) row.push('{'+keyText(bar.key)+'}');
        if(prev&&meterText(bar.meter)!==meterText(prev.meter)) row.push(meterText(bar.meter));
        const verses=new Map<number,Map<number,string>>();
        tokens.forEach((token,j)=>{
          const {note}=token, address=serial+','+(j+1);
          const point=lane.id+'/'+token.at;
          anchors.set(point,address);
          const dynamic=dynamics.get(point)??(!token.continuation?note.dynamic:undefined);
          if(dynamic) {
            dynamics.delete(point);
            if(/^[a-z]{1,6}$/i.test(dynamic)) attachments.push('Often@'+address+'(0.00,-2.00) = Force-'+dynamic+', {}, [UD]');
            else warnAt('部分力度文字不受支持。',{kind:'pitch',id:note.id,at:token.at,index:0});
          }
          if(!token.continuation){
            if(note.breath) attachments.push('Often@'+address+'(1.90,-1.00) = HuanQi, {}, []');
            if(note.text) attachments.push('Text@'+address+'(0.00,-2.60) = Default, '+plain(note.text));
            for(const v of noteVerses(note)){
              if(!v.text) continue;
              if(!verses.has(v.number)) verses.set(v.number,new Map());
              verses.get(v.number)!.set(j,wordText(note.id,v));
            }
          }
          row.push(render(token));
        });
        for(const [number,entries] of verses){
          const keys=[...entries.keys()], begin=keys[0], last=keys.at(-1)!;
          const body=Array.from({length:last-begin+1},(_,k)=>entries.get(begin+k)??'/').join('');
          words.push('W'+number+'@'+serial+','+(begin+1)+':\r\n'+body);
        }
        const next=measures[i+1];
        const closing=boundaryAt(score,i+1);
        const repeats=endsRepeat(closing.style), startsNext=startsRepeat(closing.style);
        row.push(repeats?(startsNext?':|:':':|'):startsNext?'|:':next?'|':'|]');
        if(repeats&&(closing.repeats??1)>1) warnAt('反复次数按常规反复写入。',{kind:'barline',index:i+1});
      }
      rows.push(row.join(' ')+(lanes.length>1?' $(True,12.00)':' $(True)'));
    }
    first=end;
  }
  for(const lane of score.lanes.filter(l=>l.parent)){
    const tokens=byLane.get(lane.id)!, address=anchors.get(lane.parent+'/'+lane.start);
    if(!address||!tokens.length) {warnAt('没有对应主声部起点的临时声部未写入。',{kind:'divisi-brace',lane:lane.id,at:lane.start!,side:'start'});continue;}
    const m=measures[tokens[0].measure].meter;
    const body=tokens.map((token,i)=>(i&&tokens[i-1].measure!==token.measure?'| ':'')+render(token)).join(' ');
    const branchWords=tokens.map(t=>{
      if(t.continuation)return '/';
      const verses=noteVerses(t.note);
      for(const v of verses)if(v.number!==1&&v.text)unwrittenLyrics.push({kind:'mark',field:'lyric',id:t.note.id,verse:v.number});
      const first=verses.find(v=>v.number===1);
      return first?.text?wordText(t.note.id,first):'/';
    }).join('').replace(/\/+$/,'');
    attachments.push('Branch@'+address+'(0.00,4.00) = True, '+m.numerator+', '+m.denominator+', 0, {'+body+'}, {'+branchWords+'}, {}, [UD], False, SubStyleNormal, Lyric, $FF000000, True, PlayModeAuto, -1, False');
    warnAt('临时声部按附加旋律写入，请核对歌词配位，独立附件不保留。',{kind:'divisi-brace',lane:lane.id,at:lane.start!,side:'start'});
  }
  for(const m of score.timeMarks??[])if(m.kind!=='dynamic'||dynamics.has(m.lane+'/'+m.at))
    warnAt('部分独立拍位记号没有对应的音符位置，未写入。',{kind:'time-mark',id:m.id});
  score.endings?.forEach((e,index)=>{
    if(e.fromAt!==undefined||e.toAt!==undefined||e.start!==e.end)warnAt('反复房子按首小节写入，请核对覆盖范围。',{kind:'ending',index});
  });
  for(const mark of score.tempoMarks??[])
    warnAt('中途速度或演奏速度变化不写入 JP-Word 交换文本。',{kind:'tempo-mark',id:mark.id});
  if(measures.some(bar=>bar.meter.groups.join(',')!==defaultGroups(bar.meter.numerator,bar.meter.denominator).join(',')))
    warnings.add('自定义拍组不写入 JP-Word 交换文本，请核对符梁分组。');
  if(score.lanes.some(l=>l.transpose||l.octave!==4||l.displayOctave&&l.displayOctave!==4)) warnings.add('按记谱音高写入，声部移调和无点八度设置不保留。');
  if(omittedSpans.length)details.set(omittedSpans.length+' 条渐强渐弱等线条不写入交换文件。',omittedSpans);
  if(unwrittenLyrics.length)details.set('临时声部仅写入第一段歌词，另有 '+unwrittenLyrics.length+' 个歌词位未写入。',unwrittenLyrics);
  for(const text of details.keys())warnings.add(text);
  const authors=[score.lyricist,score.composer,score.arranger].map(s=>plain(s));
  if(!authors[2]) authors.pop();
  if(authors.some(Boolean)&&score.credit) warnings.add('已有作词、作曲或改编署名，其他署名未写入。');
  const credit=authors.some(Boolean)?'{'+authors.join(',')+'}':plain(score.credit);
  const text=['// ************** JPW-ABC File Ver 1.0 (for JP-Word v7.30) **************','','.Options','Arc = 1','','.Fonts','Default = Arial, 3.500','Title = 微软雅黑, 6.000','Lyric = 宋体, 3.500','',
    '.Title','Intro = ','Title = {'+plain(score.title)+'}','SubTitle = '+plain(score.subtitle),'SubTitle2 = ',
    'KeyAndMeters = {'+keyText(measures[0].key)+','+meterText(measures[0].meter)+'}',
    'WordsByAndMusicBy = '+credit,'Expression = {J='+score.tempo+'}','LinePos = 0, 0, 16, 20, 16, 16, 20',
    '', '.Voice',...rows,'','.Words',...words,'','.Attachments',...attachments,'','.Page',''].join('\r\n');
  return {text,warnings:[...warnings],details};
}
