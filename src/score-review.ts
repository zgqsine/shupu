import {measureTable,newScore, QUARTER, setBoundaryBreak, noteVerses, sound, tonicAt, instrumentShift, type Score, type Note} from './score.js';
import {arrangePlayback, repeatIntervals} from './playback.js';
import {tempoClock} from './tempo.js';

export function playTimes(score:Score){
  const written=arrangePlayback(score,[],score.measures.map((_,i)=>i));
  const played=arrangePlayback(score,[],repeatIntervals(score,0,score.measures.length-1));
  const straight=tempoClock(score,written.segments),clock=tempoClock(score,played.segments);
  return {straight,played,clock,total:clock.secondsAt(played.length),duration:straight.secondsAt(written.length)};
}
export function countMusic(score:Score, notes:Note[]){
  const bars=measureTable(score);
  const ids=new Set(notes.map(n=>n.id));
  const joins=score.spans.filter(s=>s.kind==='tie'&&s.appearance?.playback!==false&&ids.has(s.from)&&ids.has(s.to));
  let low=Infinity,high=-Infinity,tones=0,words=0,rests=0,pending=0;
  for(const n of notes){
    if(n.placeholder)pending++;
    else if(!n.pitches.length&&!n.unpitched)rests++;
    tones+=n.unpitched?1:n.pitches.length;
    for(const p of n.pitches){
      const midi=sound(p,tonicAt(score,n.at,bars))+instrumentShift(score,n.lane);
      low=Math.min(low,midi); high=Math.max(high,midi);
    }
    words+=noteVerses(n).reduce((sum,v)=>sum+(v.text?.match(/[\p{L}\p{N}]/gu)?.length??0),0);
  }
  return {low,high,tones,words,rests,pending,attacks:Math.max(0,tones-joins.length)};
}
export function parsePitchName(input:string){
  const parts=/^([#♯b♭]?)([a-gA-G])([#♯b♭]?)(-?\d+)$/.exec(input.replace(/\s/g,''));
  if(!parts||parts[1]&&parts[3])return;
  const acc=parts[1]||parts[3];
  const n=(Number(parts[4])+1)*12+'C D EF G A B'.indexOf(parts[2].toUpperCase())+(acc?/[#♯]/.test(acc)?1:-1:0);
  return n>=0&&n<=127?n:undefined;
}
export function midiLabel(n:number){
  return ['C','C♯','D','E♭','E','F','F♯','G','A♭','A','B♭','B'][(n%12+12)%12]+(Math.floor(n/12)-1);
}
export function tutorialScore(){
  const score=newScore(),q=QUARTER;
  score.title='数谱教程乐谱';
  score.paper={width:210,height:125};
  score.justifyBottom=false;
  score.lanes=score.lanes.slice(0,2);
  score.lanes[0].name='旋律';score.lanes[1].name='伴唱';score.lanes[1].octave=3;
  const pages=[
    ['欢迎使用数谱','12356531','15133451',
      '这份乐谱可以直接编辑。单击数字能听到它的音高，空格开始或暂停播放。',
      '选中音符后，「属性」可以改音高和时值。向下滚动可浏览填词、合唱和排版等谱例。',
      'Ctrl+Z 撤销修改。「帮助」里的「数谱教程乐谱」随时可以打开一份新副本。'],
    ['认识简谱','12345671','15130450',
      '上行是旋律，下行是伴唱。上下对齐的音同时开始，竖线分隔小节。',
      '这里是 1=C、四四拍。每小节有四拍，单个数字在这里占一拍，0 表示休止。',
      '旋律从 1 逐级上行，最后的 1 上方有一个点，比开头的 1 高一个八度。'],
    ['选择与移动','13243565','11324531',
      '单击一个数字，蓝色表示已选中。← 和 → 移到相邻的音，Ctrl+↑、Ctrl+↓ 换声部。',
      '从旋律第一个 1 按 → 会选中 3，此时按 Ctrl+↓ 会转到同一拍的伴唱 1。',
      'Home、End 到达声部两端。按住 Shift 可扩选，按 F 让视野回到选中位置。'],
    ['录入旋律','12355321','13515321',
      '选中第一拍后按 N 进入音符输入。按 R 选择四分音符，再按数字键录入。',
      '依次输入 1、2、3、5，正好写出上方第一小节。每录入一个音，光标向右走一拍。',
      '竖线指向下一音，↑、↓ 可改刚写的蓝色音符。录入会覆盖原音，再按 N 退出。'],
    ['时值与休止','12356050','15131513',
      'Q、W、E、R、T、Y 依次选三十二分、十六分、八分、四分、二分、全音符。',
      '第一拍的两个音下方有一条减时线，各占半拍。第二小节的 6 加一条横线，共两拍。',
      '0 按当前时值输入休止。拍内有空余时，Tab+0 补休止，Tab 加唱名补音符。'],
    ['附点、切分与三连音','13532351','15135321',
      '第一拍的两个音分别占四分之三拍和四分之一拍。重新选时值会清除附点。',
      '接着的三个音按半拍、一拍、半拍排列，中间的音跨过拍头，形成切分。',
      '第二小节开头的弧线与数字 3 表示三连音。这三个音均分一拍，每个占三分之一拍。'],
    ['音级与半音','12341123','15131513',
      '选中数字后，↑ 和 ↓ 升降一个音级，PgUp 和 PgDn 升降一个半音。',
      '以 1 为例，按 ↑ 得到 2，按 PgUp 得到 ♯1。第二小节把 1、♯1、2 放在了一起。',
      '3 和 4 本来就相差半音，从 3 向上调，两种按法都会得到 4。修改音高时会试听。'],
    ['八度与变音号','15151551','15131513',
      '常规编辑中，[ 降低八度，] 提高八度。第一小节后两个音比前两个音高一个八度。',
      '上方工具栏有重降、降、还原、升、重升。♭ 降低半音，♯ 提高半音，♮ 取消变音。',
      '第二小节的 ♭5 和后一个 5 同音。变音默认在同小节、同八度延续，遇到 ♮5 还原。'],
    ['修改已有旋律','11235532','15134531',
      '常规编辑中，选中 2 再按 3，原音会改成 3。Shift+N 进入仅改音高，时值保持不变。',
      '仅改音高时，每输一个数字就移到下个可填写的位置。再按 Shift+N 退出。',
      'Delete 删除选中的音并留出休止。换个位置按 D 可放回刚删除的音，Ctrl+Z 可撤销。'],
    ['选区与复制粘贴','13531353','15131513',
      '单击起点，再按住 Shift 点终点，可选中两个位置之间的音。Shift 加方向键调整边界。',
      '这里旋律的两小节相同。第一小节的四个音可用 Ctrl+C 一起复制。',
      '选中下一小节首音按 Ctrl+V，旋律就从那里覆盖写入。Shift+F 可看全选区。'],
    ['复制节奏与待填音','13561356','15131513',
      'Ctrl+Shift+C 复制节奏，Ctrl+Shift+V 把节奏套到其他音上，保留目标的音高。',
      'Ctrl+Shift+空格把节奏贴成待填音并进入仅改音高。右边的方框就代表尚未填写的音。',
      '待填音保留时值，输入数字后方框变成音符。复制节奏时，同音线连起的音合为一音。'],
    ['歌词与段号','13566531','15134531',
      '选中音符按 L 开始填词。输入汉字后自动前进，英文用空格移到下一个音。',
      '两行歌词共用上方的旋律。填词时按 ↓ 可以换到下一段，在同一音下填写不同的字。',
      '行首的 1. 和 2. 是歌词前缀，双击可改成「领唱」等文字，首字仍与音符对齐。'],
    ['同音线与连音线','11233561','15314351',
      '开头两个 1 用同音线连接，只起音一次，延续两拍。后面的音节线让一个字唱多个音。',
      '第二小节的连音线表示连奏，音高各自保留。线的用途和歌词导航都可以在属性中修改。',
      '在属性中改成虚线或点线，只改变线的外观，音符时值和歌词配位不变。'],
    ['叠音与临时声部','13245321','15131513',
      '上下叠写的数字是叠音，各音同时开始，时值相同。点一个数字只试听这个音。',
      '第二小节的伴唱分成两个临时声部。花括号之间的两行可以分别安排节奏。',
      '「乐谱 → 声部设置」管理常设声部。新建时选 SATB＋钢琴可同时建立四部合唱和钢琴。'],
    ['力度与演奏','12356531','15133451',
      '旋律由 p 开始渐强，伴唱由 mp 开始渐弱。线越长，力度变化持续的时间越长。',
      '第一小节末的重音突出这个音。选中音符后，符号面板可以添加重音、断音和换气等记号。',
      '选中记号可在属性中调整「影响播放」。关闭后，记号仍显示在谱面上。'],
    ['播放、循环与查找','12351235','15131513',
      '「播放 → 混音台」可以单独听一个声部。选中一段再开启循环，播放到末端就回到开头。',
      'Ctrl+F 打开查找。选择旋律并输入 1235，这一页的两小节都会高亮。Enter 到下一处。',
      'Ctrl+Enter 换行，再输入 1513，就会同时查找上方的旋律和下方的伴唱。'],
    ['排版与图文','15316531','15134531',
      '选中记号，用 Alt 加方向键微调。G 显示锚点与对齐关系。换行、换页在「格式」中。',
      '双击椭圆可编辑内部文字。形状、文本框和图片都可以固定在页面、跟随拍位或附着于元素。',
      '例如附着于音符的图形会随音符换行，固定在页面上的图形则留在原处。'],
    ['保存、校对与导出','13566521','15134511',
      'Ctrl+S 保存可继续编辑的 .shupu 工程。「视图 → 导航与校对」可以定位第 11 页的待填音。',
      '右上角「导出…」可生成 PDF、图片和音频。选区可单独导出练习音频，F8 进入演示视图。',
      '另一个标签页的《四季流转》是一份完整合唱谱，包含多声部、渐强渐弱和渐慢。']
  ] as const;
  score.measures=pages.flatMap(()=>[{length:q*4},{length:q*4}]);
  for(const [page,[label,upper,lower,...tips]] of pages.entries()){
    const no=page+1,start=page*8*q;
    if(page)setBoundaryBreak(score,page*2,'page');
    const panel={kind:'text' as const,mode:'page' as const,page:no,at:start,layer:1,layout:false,opacity:100,x:56,width:682,height:40};
    const objects=score.pageObjects??=[];
    tips.forEach((text,i)=>objects.push({...panel,id:'tip-'+no+'-'+i,y:296+i*40,runs:[{text,size:15}]}));
    if(no===17)objects.push({...panel,id:'demo-oval',x:310,y:205,width:170,height:46,shape:'oval',ink:'#265a83',weight:1.4,align:'center',runs:[{text:'双击编辑',size:14}]});
    for(const [part,lane] of score.lanes.entries()){
      let at=start;
      const line:Note[]=[];
      const add=(degree:number,length=q)=>{
        const n:Note={id:'demo-'+no+'-'+part+'-'+line.length,lane:lane.id,at,length,
          pitches:degree?[{degree,octave:lane.octave,alter:0}]:[]};
        line.push(n);score.notes.push(n);at+=length;
        return n;
      };
      if(part)for(const digit of lower)add(+digit);
      if(no===15){
        (score.timeMarks??=[]).push({id:'dyn-'+part,at:start,kind:'dynamic',lane:lane.id,text:part?'mp':'p'});
      }
      if(part){
        if(no===15)score.spans.push({kind:'diminuendo',from:line[1].id,to:line[6].id});
        continue;
      }
      if(no===5){
        add(1,48);add(2,48);add(3);add(5);add(3);add(6,192);add(5);add(0);
      }else if(no===6){
        Object.assign(add(1,72),{value:48,dots:1});add(2,24);add(3,48);add(5);add(3,48);add(2);
        (score.tuplets??=[]).push({id:'triplet',lane:lane.id,at,length:q,count:3,unit:48});
        for(const degree of [1,2,3])add(degree,32).value=48;
        add(5);add(3);add(1);
      }else if(no===11){
        for(const pending of [false,true])for(const [i,d] of [1,2,3,5,6].entries()){
          const n=add(pending?0:d,i<2?48:96);
          if(pending)n.placeholder=true;
        }
      }else for(const digit of upper)add(+digit);
      line[0].rehearsal=no+' · '+label;
      if(no===2)line[7].pitches[0].octave++;
      if(no===7)line[5].pitches[0].alter=1;
      if(no===8){
        line[2].pitches[0].octave++;line[3].pitches[0].octave++;
        for(const i of [4,5])line[i].pitches[0]={degree:5,octave:4,alter:-1};
        line[6].pitches[0].natural=true;
      }
      if(no===12)line.forEach((n,i)=>n.verses=['春风轻轻吹过山岗','秋月静静照在窗前'].map((v,r)=>({number:r+1,text:v[i],prefix:i?undefined:(r+1)+'.'})));
      if(no===13){
        score.spans.push({kind:'tie',from:line[0].id,to:line[1].id,pitch:0,targetPitch:0},
          {kind:'slur',use:'syllable',from:line[2].id,to:line[3].id},
          {kind:'slur',use:'legato',from:line[4].id,to:line[7].id});
        for(const [i,text] of ['风','','吹','','过','小','山','岗'].entries())if(text)line[i].verses=[{number:1,text}];
      }
      if(no===14)for(const n of line.slice(0,4))n.pitches.push({...n.pitches[0],degree:n.pitches[0].degree+2});
      if(no===15){
        line[3].accent=true;
        score.spans.push({kind:'crescendo',from:line[1].id,to:line[6].id});
      }
    }
  }
  const extra={id:'demo-extra',name:'伴唱 2',parent:score.lanes[1].id,start:108*q,end:112*q,octave:3};
  score.lanes.push(extra);
  [1,4,5].forEach((degree,i)=>score.notes.push({id:'extra-'+i,lane:extra.id,at:extra.start+[0,2,3][i]*q,
    length:i?q:2*q,pitches:[{degree,octave:3,alter:0}]}));
  score.notes.sort((a,b)=>a.at-b.at);
  return score;
}
