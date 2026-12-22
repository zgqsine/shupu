// Controls keep their original nodes and event handlers when a section is folded.
const titles:Record<string,string>={
 'pitch-inspector':'音高','duration-inspector':'时值','offset-inspector':'位置',
 'selection-common':'全部已选','selection-types':'按类型调整','notation-local':'记谱方式',
 'layout-gap-properties':'间距与约束','rhythm-detail-properties':'节奏细节','folio-properties':'页码',
 'custom-symbol-properties':'符号','appearance-properties':'外观与排版','staff-bracket-properties':'声部组合',
 'note-properties':'歌词与记号','span-edit':'起止与连接','ornament-properties':'装饰音与震音',
 'measure-properties':'小节与反复','boundary-properties':'小节线与边界','word-draft-panel':'歌词编辑',
 'text-properties':'文字与格式','breath-properties':'换气','title-properties':'标题与署名',
 'signature-properties':'调号与拍号','mark-play-values':'播放','dynamic-properties':'力度',
 'route-properties':'跳转与尾声','chord-properties':'和弦代号','time-mark-properties':'拍位与内容',
 'tempo-mark-properties':'速度','tempo-line-properties':'速度变化','page-object-properties':'图文与附着'
};
export function prepareInspector(host:HTMLElement){
  const folded=new Set<string>();
  const intro=host.querySelector('.panel-intro')!;
  intro.append(host.querySelector('#custom-symbol-favorite')!);
  for(const section of host.querySelectorAll<HTMLElement>(':scope > section')){
    if(!titles[section.id])continue;
    const toggle=document.createElement('button');
    toggle.className='section-toggle';toggle.type='button';
    toggle.textContent=titles[section.id];toggle.setAttribute('aria-controls',section.id);
    toggle.onclick=()=>{
      if(folded.has(section.id))folded.delete(section.id);else folded.add(section.id);
      section.classList.toggle('folded',folded.has(section.id));
      toggle.setAttribute('aria-expanded',String(!folded.has(section.id)));
    };
    toggle.setAttribute('aria-expanded','true');
    section.before(toggle);
  }
  host.addEventListener('wheel',event=>{
    if(event.ctrlKey||event.shiftKey||event.deltaX||!host.closest('[data-dock=bottom]'))return;
    const section=(event.target as Element).closest('section');
    if(section&&section.scrollHeight>section.clientHeight+1&&
       (event.deltaY<0?section.scrollTop>0:section.scrollTop+section.clientHeight<section.scrollHeight-1))return;
    if(host.scrollWidth>host.clientWidth){event.preventDefault();host.scrollLeft+=event.deltaY*(event.deltaMode===1?18:1)}
  },{passive:false});
  host.addEventListener('pointerdown',event=>{
    const target=event.target;
    if(!(target instanceof HTMLElement)||event.button||target.closest('button,input,select,textarea'))return;
    const label=target.closest('label');
    const input=label?.querySelector<HTMLInputElement>('input[type=number]:not(:disabled):not([readonly])');
    if(!label||!input||!Number.isFinite(input.valueAsNumber))return;
    const from=input.value,step=Number(input.step)||1;
    let moved=false;
    label.setPointerCapture(event.pointerId);
    const move=(e:PointerEvent)=>{
      const delta=e.clientX-event.clientX;
      if(!moved&&Math.abs(delta)<5)return;
      moved=true;input.value=from;
      const ticks=Math.round(delta/(e.shiftKey?14:4));
      if(input.step==='any')input.value=String(Number(from)+ticks);
      else if(ticks)input.stepUp(ticks);
    };
    const end=(e:PointerEvent)=>{
      label.removeEventListener('pointermove',move);
      label.removeEventListener('pointerup',end);
      label.removeEventListener('pointercancel',end);
      if(e.type==='pointercancel')input.value=from;
      if(input.value!==from){input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}))}
    };
    label.addEventListener('pointermove',move);label.addEventListener('pointerup',end);label.addEventListener('pointercancel',end);
  });
  host.addEventListener('pointerover',event=>{
    const field=event.target;
    if(field instanceof HTMLSelectElement&&field.selectedOptions.length&&!field.hasAttribute('data-help')){
      if(field.title&&!field.hasAttribute('data-value-title'))field.dataset.help=field.title;
      else {field.title=field.selectedOptions[0].text;field.dataset.valueTitle='true'}
    }
  });
}
