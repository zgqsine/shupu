import {type QueryOptions,type Term} from './music-search.js';
import {renderFragment,type FragmentOptions} from './render-fragment.js';
type Source={offset?:number;meter?:string;bar?:{length?:number;meter:import('./score.js').Meter;actualMeter?:import('./score.js').Meter;pickup?:boolean}};
const history:({text:string;kind:number;settings:Record<string,string>}&Source)[]=[];
const saved:Record<string,string>={};
export function mountFindOptions(form:HTMLFormElement,kind:HTMLSelectElement,query:HTMLTextAreaElement,read:()=>string,run:()=>void,error:HTMLOutputElement){
  const root=document.createElement('div');root.className='query-options';
  const flag=(id:string,text:string,on=false,scope='music')=>'<label data-for="'+scope+'"><input type="checkbox" name="'+id+'" '+(on?'checked':'')+'>'+text+'</label>';
  const menu=(name:string,title:string,items:string[][],scope='music')=>'<label data-for="'+scope+'">'+title+'<select name="'+name+'">'+items.map(([value,text])=>'<option value="'+value+'">'+text+'</option>').join('')+'</select></label>';
  root.innerHTML='<div class="query-actions"><button type="button" title="从当前选区生成查询">从选区读取</button><details><summary>历史</summary><div class="query-history"></div></details></div>'+
    '<details data-for="music" open><summary>简谱预览</summary><div class="query-preview"></div></details>'+
    '<details open><summary>匹配选项</summary><div class="query-grid">'+
    flag('punct','忽略标点',false,'text')+flag('blank','忽略空白',false,'text')+
    flag('ignoreOct','忽略八度',true,'pitch')+flag('ignoreSign','忽略升降号',true,'pitch')+
    flag('relative','允许旋律移调',false,'pitch')+flag('duration','匹配节奏',false,'pitch')+
    flag('single','变音号仅对当前音生效',true,'pitch')+
    flag('approx','允许整体时值缩放',false,'time')+flag('strict','严格匹配时值写法',false,'time')+
    menu('chord','叠音匹配',[['rank','保持相对声部'],['cross','允许交叉匹配'],['top','仅最上音'],['bottom','仅最下音']],'pitch')+
    menu('rest','休止符',[['different','区分音符与休止符'],['any','不区分音符与休止符'],['skip','忽略休止符']],'rhythm')+
    menu('format','输入方式',[['notation','简谱记法'],['numeric','四分音符时长']],'rhythm')+'</div></details>'+
    '<details data-for="music"><summary>高级选项</summary><div class="query-grid">'+
    flag('printed','匹配实际显示的变音号',false,'pitch')+flag('meter','匹配来源拍号',false,'time')+
    menu('beat','起始位置',[['any','不限'],['bar','小节开头'],['on','正拍'],['off','非正拍'],['source','与来源拍位相同']],'time')+
    '</div></details><details data-for="music"><summary>输入规则</summary><div class="query-rules">'+
    'Enter 下一处，Shift+Enter 上一处，Ctrl+Enter 换行。每行一个声部，同时开始。空格可分组。<br>'+
    '1–7 音高，0 休止。旋律中 X 为节奏音符，? 可匹配任意非休止音，包括待填音。节奏中 X 或数字表示任意非休止音，数字时长模式用空格分隔正数。<br>'+
    '数字前 #、b、x、bb、n 表示升、降、重升、重降、还原，也可用 ♯ ♭ 𝄪 𝄫 ♮、## 或 N。关闭单音生效后，变音延续到小节末。<br>'+
    '数字后加撇号升八度，逗号降八度。- 增时线，/ 减时线，. 附点，均可重复，顺序不限。* 不限时值，如 1/. 2// 3* 5-。<br>'+
    '(11) 同音链继承首音，括号只看所含数字，如 #(1/1//).。严格匹配时区分写法。| 指定小节线。<br>'+
    '[135] 叠音，&lt;12;34&gt; 临时声部。{123} 自动多连音，{3;123} 指定数量，{5:3;12345} 指定比例。嵌套按内组占用的时值计数，如 {34{123}} 外层为 4。<br>'+
    '允许移调按音程匹配，整体时值缩放按比例匹配。各声部共用相同移调量和比例。</div></details>';
  form.after(root);
  const controls=[...root.querySelectorAll<HTMLInputElement|HTMLSelectElement>('[name]')];
  const control=(name:string)=>controls.find(c=>c.name===name)!;
  const on=(id:string)=>(control(id) as HTMLInputElement).checked;
  const set=(id:string,v:boolean)=>(control(id) as HTMLInputElement).checked=v;
  const snapshot=()=>Object.fromEntries(controls.map(c=>[c.name,c.type==='checkbox'?String(on(c.name)):c.value]));
  function restore(values:Record<string,string>){
    for(const c of controls)if(values[c.name]!==undefined){
      if(c.type==='checkbox')set(c.name,values[c.name]==='true');else c.value=values[c.name];
    }
  }
  restore(saved);
  const manual=new Set<string>(Object.keys(saved));
  const source:Source={};
  query.addEventListener('input',()=>{
    if(query.value.trim())return;
    delete source.offset;delete source.meter;delete source.bar;
    if(control('beat').value==='source')control('beat').value='any';
    set('meter',false);
  });
  const pane=root.querySelector<HTMLElement>('.query-preview')!;
  const list=root.querySelector<HTMLElement>('.query-history')!;
  const actions=root.querySelectorAll('details');
  function fit(){
    query.rows=1;query.style.height='auto';
    query.style.height=Math.min(134,Math.max(31,query.scrollHeight+2))+'px';
    const k=kind.selectedIndex,music=k===4||k===5;
    const show:Record<string,boolean>={music,pitch:k===4,rhythm:k===5,time:k===5||k===4&&on('duration'),text:[0,1,2,7,8].includes(k)};
    root.querySelectorAll<HTMLElement>('[data-for]').forEach(n=>n.hidden=!show[n.dataset.for!]);
    const english=k===0&&/\p{Script=Latin}/u.test(query.value);
    const blank=control('blank') as HTMLInputElement;
    blank.disabled=english;
    blank.closest('label')!.title=english?'英文歌词始终忽略空白':'';
    blank.indeterminate=english&&!blank.checked;
    actions[2].hidden=!music&&!show.text;
    (control('meter') as HTMLInputElement).disabled=!source.meter;
    (control('beat') as HTMLSelectElement).options[4].disabled=source.offset===undefined;
  }
  function auto(){
    if(!query.value){manual.clear();restore({ignoreOct:'true',ignoreSign:'true',duration:'false',strict:'false',...saved});return;}
    if(kind.selectedIndex!==4)return;
    for(const [id,re,v] of [['ignoreOct',/['’′,，]/,false],['ignoreSign',/[#＃♭♯𝄪𝄫♮bnNx]/u,false],['duration',/[(){}./*\-]/,true],['strict',/[()]/,true]] as const){
      if(!manual.has(id))set(id,re.test(query.value)?v:!v);
    }
  }
  function options():QueryOptions{
    const rhythm=kind.selectedIndex===5,time=rhythm||on('duration'),numeric=rhythm&&control('format').value==='numeric';
    return {rhythm,duration:time,strict:time&&on('strict')&&!numeric,approx:time&&on('approx'),numeric,
      relative:on('relative'),ignoreOct:on('ignoreOct'),ignoreSign:on('ignoreSign'),inherit:!on('single'),printed:on('printed'),
      rest:rhythm?(numeric?'any':control('rest').value as QueryOptions['rest']):'different',
      chord:control('chord').value as QueryOptions['chord'],beat:time&&!(control('beat').value==='source'&&source.offset===undefined)?control('beat').value as QueryOptions['beat']:'any',
      offset:source.offset,meter:time&&on('meter')?source.meter:undefined};
  }
  function remember(){
    if(!query.value.trim())return;
    const entry={kind:kind.selectedIndex,text:query.value,settings:snapshot(),...source};
    const i=history.findIndex(h=>JSON.stringify(h)===JSON.stringify(entry));
    if(i>=0)history.splice(i,1);
    history.unshift(entry);history.splice(20);
  }
  function load(){
    try{const text=read();if(!text)throw Error('请先选择对应的谱面内容。');
      query.value=text;control('format').value='notation';if(kind.selectedIndex===4)set('duration',true);run();query.focus();
    }catch(e){error.textContent=(e as Error).message;}
  }
  root.querySelector('button')!.onclick=load;
  function button(label:string,f:()=>void){
    const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=f;return b;
  }
  actions[0].ontoggle=()=>{
    if(!actions[0].open)return;
    list.replaceChildren(...history.map(h=>button(kind.options[h.kind].text+' · '+h.text,()=>{
      kind.selectedIndex=h.kind;query.value=h.text;source.bar=h.bar;source.meter=h.meter;source.offset=h.offset;
      restore(h.settings);manual.clear();Object.keys(h.settings).forEach(k=>manual.add(k));actions[0].open=false;kind.dispatchEvent(new Event('change'));
    })),button('清空历史',()=>{history.length=0;actions[0].open=false;}));
  };
  root.onchange=e=>{
    const id=(e.target as HTMLInputElement).name;
    manual.add(id);saved[id]=snapshot()[id];run();
  };
  const clean=(v:string)=>v.replace(/\p{P}/gu,c=>on('punct')?'':c).replace(/\s/g,c=>on('blank')?'':c);
  return {fit,load,source,auto,options,remember,clean,
    preview:(lines:Term[][],layout?:FragmentOptions)=>{
      pane.innerHTML=lines.length?renderFragment(lines,layout).svg:'';
    }};
}
