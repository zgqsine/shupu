type Item = [label:string, run:()=>void, disabled?:()=>boolean];
export function splitReset(main:HTMLElement,items:Item[]){
  const wrapper=document.createElement('div');
  wrapper.className='reset-split';
  const arrow=document.createElement('button');
  arrow.type='button';arrow.title='更多恢复选项';arrow.setAttribute('aria-label',arrow.title);
  arrow.innerHTML='<svg width="11" height="8" viewBox="0 0 12 8" aria-hidden="true"><path d="M1 2l5 5 5-5" stroke="currentColor" stroke-width="1.5" fill="none"/></svg>';
  const menu=document.createElement('div');
  menu.popover='auto';menu.className='reset-menu';
  main.before(wrapper);
  wrapper.append(main,arrow,menu);
  arrow.popoverTargetElement=menu;
  menu.addEventListener('beforetoggle',event=>{
    if((event as ToggleEvent).newState==='closed')return;
    menu.replaceChildren(...items.map(([text,run,disabled])=>{
      const b=document.createElement('button');b.type='button';b.textContent=text;
      b.disabled=!!disabled?.();b.onclick=()=>{menu.hidePopover();run();};
      return b;
    }));
    const box=wrapper.getBoundingClientRect();
    menu.style.left=Math.max(5,Math.min(innerWidth-226,box.left))+'px';
    menu.style.bottom=(innerHeight-box.top+4)+'px';
    menu.style.maxHeight=Math.max(52,box.top-10)+'px';
  });
}
