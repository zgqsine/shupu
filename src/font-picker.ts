import { onSettingsReload } from './settings-registry.js';
import {fontCatalog, fontHistoryKey, fontStarsKey, fontKey, validFont} from './font-catalog.js';

type FontHost = Window & {
  desktopScore?: { listFonts?: () => Promise<string[]> };
  queryLocalFonts?: () => Promise<{family:string}[]>;
};
const host = window as FontHost;
const canRead = !!(host.desktopScore?.listFonts || host.queryLocalFonts);
const readList = (key: string): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '[]');
    if (Array.isArray(v)) return v.filter(validFont);
  } catch { /* A private window can still use in-memory lists. */ }
  return [];
};
function saveList(key:string, list:string[]) {
  try { localStorage.setItem(key,JSON.stringify(list)); } catch { /* session only */ }
}
onSettingsReload(ids=>{
  if(ids.has('fonts'))stars=readList(fontStarsKey);
  if(ids.has('recentFonts'))recent=readList(fontHistoryKey).slice(0,6);
});
let stars = readList(fontStarsKey), recent = readList(fontHistoryKey).slice(0,6);
let installed:string[] = [];
let state:'idle'|'loading'|'ready'|'failed'='idle';
let status = canRead ? '✓ 表示本机已列出' : '无法列出本机字体，可输入名称';
let current: ((preserve?:boolean)=>void) | undefined;
let serial=0;

export function localFontKeys(){return state==='ready'?new Set(installed.map(fontKey)):undefined;}
export async function readFonts() {
  if (!canRead || state==='loading') return;
  state='loading';
  status='正在读取本机字体…';
  current?.(true);
  try {
    let list:string[]=[];
    if (host.desktopScore?.listFonts) {
      try { list=await host.desktopScore.listFonts(); } catch { /* use browser path if available */ }
    }
    if(!list.length && host.queryLocalFonts)
      list=(await host.queryLocalFonts()).map(item=>item.family);
    const names = [...new Set(list.filter(validFont))].sort((a,b)=>a.localeCompare(b));
    if (!names.length) throw Error();
    installed=names;
    status='✓ 本机已列出 · 其余为候选';
    state='ready';
  } catch (e) {
    installed=[];
    state='failed';
    status=e instanceof Error && e.name==='NotAllowedError' ? '未获授权，仍可输入字体名' : '未读取到字体，可手动输入';
  }
  current?.(true);
}
export function fontPicker(input:HTMLInputElement) {
  const container=document.createElement('span');
  container.className='font-picker';
  const toggle=document.createElement('button');
  toggle.type='button';toggle.tabIndex=-1;toggle.textContent='▾';
  toggle.setAttribute('aria-label','选择字体');
  const panel=document.createElement('span');
  panel.className='font-options';
  panel.hidden=true;
  if (typeof panel.showPopover==='function') panel.popover='manual';
  const head=document.createElement('span');
  head.className='font-options-head';
  const info=document.createElement('span');
  info.setAttribute('role','status');
  const read=document.createElement('button');
  read.type='button';read.hidden=!canRead;
  read.innerHTML='<svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M13.5 6A5.8 5.8 0 1 0 13.5 10M13.5 2v4h-4"/></svg>';
  read.onclick=()=>void requestFonts(true);
  head.append(info,read);
  const list=document.createElement('span');
  list.id='font-list-'+(++serial);
  list.className='font-list';list.setAttribute('role','listbox');
  panel.append(head,list);
  container.append(input,toggle,panel);
  input.setAttribute('role','combobox');
  input.setAttribute('aria-controls',list.id);
  input.setAttribute('aria-expanded','false');
  input.setAttribute('aria-autocomplete','list');
  let visible:string[]=[], selected=-1, all=true;
  let events:AbortController | undefined;

  // A browser permission prompt can temporarily blur the field. Keep the editing
  // session alive, but never reclaim focus after the user dismisses this picker.
  let requesting=false;
  async function requestFonts(retry=false) {
    if (!canRead || !events || state==='loading' || (!retry && state!=='idle')) return;
    const {signal}=events;
    requesting=true;
    try { await readFonts(); }
    finally {
      requesting=false;
      if (!signal.aborted && input.isConnected && document.activeElement===document.body) {
        const {selectionStart,selectionEnd,selectionDirection}=input;
        input.focus({preventScroll:true});
        if(selectionStart!==null && selectionEnd!==null)
          input.setSelectionRange(selectionStart,selectionEnd,selectionDirection??'none');
      }
    }
  }
  function close() {
    events?.abort();events=undefined;
    if(current===refresh)current=undefined;
    if(!panel.hidden && panel.popover && panel.isConnected) panel.hidePopover();
    panel.hidden=true;
    input.setAttribute('aria-expanded','false');
    input.removeAttribute('aria-activedescendant');
  }
  function position(){
    if (!input.isConnected || !input.getClientRects().length) {close();return;}
    const rect=container.getBoundingClientRect();
    const below=innerHeight-rect.bottom-8, above=rect.top-8;
    const up=below<260&&above>below;
    panel.style.maxHeight=Math.max(80,Math.min(338,up?above:below))+'px';
    panel.style.left=Math.max(4,Math.min(rect.left,innerWidth-panel.offsetWidth-6))+'px';
    panel.style.top=Math.max(4,up?rect.top-panel.offsetHeight-3:rect.bottom+3)+'px';
  }
  function highlight() {
    list.querySelector('[aria-selected=true]')?.setAttribute('aria-selected','false');
    const item=list.querySelector<HTMLElement>('[data-index="'+selected+'"]');
    if (!item) {input.removeAttribute('aria-activedescendant');return;}
    item.setAttribute('aria-selected','true');
    input.setAttribute('aria-activedescendant',item.id);
    if(item.offsetTop<list.scrollTop)list.scrollTop=item.offsetTop;
    if(item.offsetTop+item.offsetHeight>list.scrollTop+list.clientHeight)
      list.scrollTop=item.offsetTop+item.offsetHeight-list.clientHeight;
  }
  // Applying a font can synchronously return focus to the score. After typing
  // a filter, that blur also fires a native change for the same choice.
  let committing=false, deferredChange=false;
  input.addEventListener('change',event=>{
    if (!event.isTrusted) return;
    if (committing) event.stopImmediatePropagation();
    else if (requesting && !panel.hidden && document.activeElement===document.body) {
      // Losing focus to a permission prompt must not apply a partial search.
      event.stopImmediatePropagation();
      deferredChange=true;
    }
  },true);
  function choose(name:string){
    input.value=name;
    close();
    deferredChange=false;
    committing=true;
    try { input.dispatchEvent(new Event('change',{bubbles:true})); }
    finally { committing=false; }
  }
  function refresh(preserve=false) {
    if (panel.hidden) return;
    const prior=preserve && visible[selected] ? fontKey(visible[selected]) : undefined;
    const scroll=preserve?list.scrollTop:0;
    const fonts=fontCatalog(installed,stars,recent,all?'':input.value);
    const starred=new Set(stars.map(fontKey));
    info.textContent=status;
    read.title=state==='failed'?'重试读取本机字体':state==='ready'?'重新读取本机字体':'读取本机字体';
    read.setAttribute('aria-label',read.title);
    read.disabled=state==='loading';
    const fragment=document.createDocumentFragment();
    let group='';
    visible=fonts.map(f=>f.name);
    selected=prior ? visible.findIndex(name=>fontKey(name)===prior) : -1;
    for (const [i,f] of fonts.entries()){
      if(group!==f.group){
        const heading=document.createElement('span');
        heading.className='font-heading';heading.textContent=group=f.group;
        fragment.append(heading);
      }
      const row=document.createElement('span');
      row.className='font-option';row.dataset.index=String(i);row.id=list.id+'-'+i;
      row.setAttribute('role','option');
      row.title=f.terms.join(' / ')+(f.local?'（本机已列出）':'（候选，显示取决于设备字体）');
      const tick=document.createElement('span');
      tick.textContent=f.local?'✓':'';
      const name=document.createElement('span');
      name.className='font-preview';name.textContent=f.title;
      name.style.fontFamily=JSON.stringify(f.name)+', '+JSON.stringify(f.title)+', sans-serif';
      const alt=document.createElement('small');
      if (/^(Times New Roman|Georgia|Garamond|Palatino Linotype|Monotype Corsiva|Apple Chancery)$/i.test(f.name)) {
        alt.textContent='dolce';
        alt.style.fontFamily=name.style.fontFamily;
        alt.style.fontSize='15px';
        if(!/Corsiva|Chancery/i.test(f.name)) alt.style.fontStyle='italic';
      } else alt.textContent=f.terms.length>1?f.terms[0]:'';
      const star=document.createElement('button');
      const key=fontKey(f.name);
      star.type='button';star.tabIndex=-1;
      star.textContent=starred.has(key)?'★':'☆';
      star.title=(starred.has(key)?'取消收藏':'收藏')+f.title;
      star.setAttribute('aria-label',star.title);
      star.setAttribute('aria-pressed',String(starred.has(key)));
      star.onclick=e=>{
        e.stopPropagation();
        stars=starred.has(key)?stars.filter(v=>fontKey(v)!==key):[f.name,...stars];
        saveList(fontStarsKey,stars);
        refresh();
      };
      row.onclick=()=>choose(f.name);
      row.append(tick,name,alt,star);
      fragment.append(row);
    }
    if (!fonts.length) {
      const hint=document.createElement('span');
      hint.className='font-heading';hint.textContent='列表中未找到，仍可手动输入完整字体名';
      fragment.append(hint);
    }
    list.replaceChildren(fragment);
    highlight();position();list.scrollTop=scroll;
  }
  function open(showAll:boolean){
    all=showAll;
    if(panel.hidden) {
      panel.hidden=false;
      if(panel.popover)panel.showPopover();
      current=refresh;
      input.setAttribute('aria-expanded','true');
      events=new AbortController();
      const {signal}=events;
      window.addEventListener('resize',position,{signal});
      window.addEventListener('scroll',e=>{if(!panel.contains(e.target as Node))position();},{capture:true,signal});
      container.closest('dialog')?.addEventListener('close',close,{signal});
      document.addEventListener('pointerdown',e=>{
        if(!container.contains(e.target as Node))close();
      },{capture:true,signal});
    }
    refresh();
  }
  panel.onpointerdown=e=>e.preventDefault();
  // Inside a style label, a click on a preview must not refocus the input
  // and reopen the list after the font has been chosen.
  panel.addEventListener('click', e=>e.preventDefault());
  toggle.onpointerdown=e=>e.preventDefault();
  toggle.onclick=e=>{
    if(!panel.hidden){close();return;}
    input.focus();if(panel.hidden)open(true);
    if(e.isTrusted)void requestFonts();
  };
  input.addEventListener('focus',()=>{if(panel.hidden)open(true);});
  input.addEventListener('click',e=>{
    if(panel.hidden)open(true);
    if(e.isTrusted)void requestFonts();
  });
  input.addEventListener('input',()=>{deferredChange=false;open(false);});
  input.addEventListener('blur',e=>{
    if(!requesting || e.relatedTarget!==null)close();
  });
  input.addEventListener('focusout',e=>{
    if(requesting && !panel.hidden && e.relatedTarget===null)e.stopPropagation();
  });
  input.addEventListener('change',()=>{
    const name=input.value.trim();
    if(validFont(name)){
      recent=[name,...recent.filter(s=>fontKey(s)!==fontKey(name))].slice(0,6);
      saveList(fontHistoryKey,recent);
    }
  });
  input.addEventListener('keydown',event=>{
    if(event.isComposing)return;
    if(event.key==='Escape'&&!panel.hidden){event.preventDefault();event.stopPropagation();close();}
    if(event.key==='ArrowDown'||event.key==='ArrowUp'){
      event.preventDefault();event.stopPropagation();
      if(panel.hidden)open(true);
      if(event.isTrusted)void requestFonts();
      selected=Math.min(visible.length-1,Math.max(0,selected+(event.key==='ArrowDown'?1:-1)));
      highlight();
    }
    if(event.key==='Enter'&&!panel.hidden){
      event.preventDefault();event.stopPropagation();
      if(visible[selected])choose(visible[selected]);
      else if(visible.length===1&&!all)choose(visible[0]);
      else if(deferredChange)choose(input.value);
      else {close();input.blur();}
    }
  });
  return container;
}
