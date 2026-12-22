import { subdivision } from './lyric-rhythm.js';
import type { Verse } from './score.js';

type Align = NonNullable<Verse['align']>;
const patterns = [['','普通歌词'],['1:1','二等分'],['3:1','前附点'],['1:3','后附点'],
  ['2:1:1','前八后十六'],['1:1:2','前十六后八'],['1:2:1','切分'],['1:1:1','三连音'],['1:1:1:1','四等分'],['custom','自定比例']];
const alignments = [['first','首字对齐'],['center','整体居中'],['last','末字对齐']] as const;
export const patternKey = (r?: Verse['rhythm']) => !r ? '' : patterns.find(([v]) => v === r.weights.join(':'))?.[0] ?? 'custom';

function rhythmIcon(value: string) {
  if (!value || value === 'custom') return value ? '自定' : '普通';
  const {parts,label} = subdivision(value.split(':').map(Number));
  let x = 8, ink = '';
  parts.forEach(({depth,dotted}, i) => {
    const advance = dotted ? 23 : 16;
    ink += `<path d="M${x-4} 8l8 10m0-10l-8 10"/>`;
    if (dotted) ink += `<circle cx="${x+8}" cy="14" r="1.5" fill="currentColor" stroke="none"/>`;
    for (let j=1;j<=depth;j++) {
      const end = parts[i+1]?.depth >= j ? advance-6 : dotted ? 11 : 6;
      ink += `<path d="M${x-6} ${18+3*j}h${end+6}"/>`;
    }
    x += advance;
  });
  if (label) ink += '<path d="M3 6V3H17M31 3H45V6"/><text x="24" y="7" font-size="10" text-anchor="middle" stroke="none" fill="currentColor">3</text>';
  return `<svg aria-hidden="true" viewBox="0 0 ${x-8} 27" width="${x-8}" height="27" fill="none" stroke="currentColor" stroke-width="1.6">${ink}</svg>`;
}
function alignIcon(align: Align) {
  const x = align === 'first' ? 8 : align === 'center' ? 20 : 32;
  return `<svg aria-hidden="true" viewBox="0 0 40 25" width="40" height="25" fill="currentColor">
    <path d="M${x-4} 1l8 10m0-10l-8 10" stroke="currentColor" stroke-width="1.6"/>
    <path d="M4 15h8v8H4zm12 0h8v8h-8zm12 0h8v8h-8z"/></svg>`;
}
export function wordButtons(alignHost: HTMLElement, rhythmHost: HTMLElement, align: (a:Align)=>void, rhythm:(v:string)=>void) {
  function add(host:HTMLElement, value:string, name:string, icon:string, choose:()=>void) {
    const b=document.createElement('button');
    b.type='button';
    b.dataset.value=value;
    b.title=name;
    b.setAttribute('aria-label',name);
    b.innerHTML=icon;
    b.onpointerdown=e=>e.preventDefault();
    b.onclick=choose;
    host.append(b);
    return b;
  }
  const a=alignments.map(([v,name])=>add(alignHost,v,name,alignIcon(v),()=>align(v)));
  const r=patterns.map(([v,name])=>add(rhythmHost,v,name+(v && v!=='custom' ? ' · '+v : ''),rhythmIcon(v),()=>rhythm(v)));
  return (alignment:string, value:string) => {
    a.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.value===alignment)));
    r.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.value===value)));
  };
}
export function lyricMenu(host:HTMLElement, align:(a:Align)=>void, rhythm:(v:string)=>void, details:()=>void) {
  const group=document.createElement('div');
  group.className='lyric-menu';
  group.hidden=true;
  group.innerHTML=`<button type="button" class="lyric-trigger" aria-label="字词设置" aria-expanded="false"></button>
    <div class="lyric-pop" hidden>
      <div class="word-label">对齐方式</div><div class="word-align" role="group" aria-label="对齐方式"></div>
      <div class="word-label">一音多字<button type="button" class="word-more" title="在属性面板中详细设置" aria-label="在属性面板中详细设置">↗</button></div>
      <div class="word-pattern" role="group" aria-label="一音多字"></div>
    </div>`;
  host.append(group);
  const trigger=group.querySelector('button')!;
  const panel=group.querySelector<HTMLElement>('.lyric-pop')!;
  const more=group.querySelector<HTMLButtonElement>('.word-more')!;
  let pinned=false, timer=0;
  function close(){
    clearTimeout(timer);
    pinned=false;
    panel.hidden=true;
    trigger.setAttribute('aria-expanded','false');
  }
  function show(){
    if(group.hidden || !group.isConnected) return;
    panel.hidden=false;
    trigger.setAttribute('aria-expanded','true');
    const box=trigger.getBoundingClientRect();
    panel.style.left=Math.max(4,Math.min(innerWidth-panel.offsetWidth-6,box.right-panel.offsetWidth))+'px';
    panel.style.top=(box.bottom+panel.offsetHeight+6<innerHeight ? box.bottom+3 : Math.max(4,box.top-panel.offsetHeight-3))+'px';
  }
  const sync=wordButtons(group.querySelector('.word-align')!,group.querySelector('.word-pattern')!,
    a=>{close();align(a)},v=>{close();rhythm(v);if(v==='custom')details()});
  trigger.onpointerdown=more.onpointerdown=e=>e.preventDefault();
  trigger.onclick=()=>{if(pinned)close();else{pinned=true;show()}};
  more.onclick=()=>{close();details()};
  group.onpointerenter=()=>{clearTimeout(timer);if(panel.hidden)timer=window.setTimeout(show,280)};
  group.onpointerleave=()=>{clearTimeout(timer);if(!pinned)timer=window.setTimeout(close,180)};
  document.addEventListener('pointerdown',e=>{if(!group.contains(e.target as Node))close()},true);
  group.onkeydown=e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();trigger.focus()}};
  return {close,group, sync(a:Align,key:string) {
    group.hidden=false;
    sync(a,key);
    trigger.innerHTML=(key ? rhythmIcon(key) : '字词设置')+' ▾';
    trigger.title='字词设置 · '+alignments.find(([v])=>v===a)?.[1]+' · '+patterns.find(([v])=>v===key)?.[1];
    if(!panel.hidden)show();
  }};
}
