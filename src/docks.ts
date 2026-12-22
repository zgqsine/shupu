import { onSettingsReload } from './settings-registry.js';
import type {Panel} from './workbench.js';

type Edge='left'|'right'|'bottom'|'float';
type Group={edge:Edge;tabs:Panel[];active:Panel;closed:boolean;x:number;y:number;w:number;h:number};
const panels:Panel[]=['palette','layout','properties'];
const store='shupu-docks-v2';
const clamp=(x:number,a:number,b:number)=>Math.max(a,Math.min(b,x));
const el=(id:string)=>document.getElementById(id)!;
function fresh(edge:Edge,tabs:Panel[],w=276):Group {
  return {edge,tabs,active:tabs[0],closed:false,x:80,y:110,w,h:edge==='bottom'?224:480};
}
function initial(){
  let w=266;
  try {const s=JSON.parse(localStorage.getItem('shupu-workspace-layout-v1')||'{}');if(Number.isFinite(s.sidebar))w=s.sidebar;}catch{}
  return [fresh('left',['palette','layout'],w),fresh('right',['properties'],288)];
}
function load():Group[]{
  try{
    const groups:Group[]=JSON.parse(localStorage.getItem(store)||'null');
    if(Array.isArray(groups)&&groups.length<=3&&groups.every(g=>g.tabs.length&&g.tabs.includes(g.active)&&
      ['left','right','bottom','float'].includes(g.edge)&&[g.x,g.y,g.w,g.h].every(Number.isFinite)&&
      (g.edge==='float'||groups.filter(t=>t.edge===g.edge).length===1))&&
      groups.flatMap(g=>g.tabs).sort().join()===panels.slice().sort().join())return groups;
  }catch{}
  return initial();
}

export function mountDocks(changed:()=>void){
  let groups=load(),focus=false,auto=false,top=30;
  const workspace=el('sidebar').closest<HTMLElement>('.workspace')!;
  const tabs=panels.map(p=>el('tab-'+p)), bodies=panels.map(p=>el('panel-'+p));
  const shells=[el('sidebar'),document.createElement('aside'),document.createElement('aside')];
  const rail=el('dock-rail'), hint=document.createElement('div');
  hint.className='dock-target';hint.hidden=true;document.body.append(hint);
  const groupFor=(p:Panel)=>groups.find(g=>g.tabs.includes(p))!;
  const save=()=>{try{localStorage.setItem(store,JSON.stringify(groups));}catch{}};
  const narrow=()=>innerWidth<1150;
  let fly:Group|undefined;
  function box(g:Group){
    const w=clamp(g.w,244,innerWidth-8),h=clamp(g.h,134,innerHeight-8);
    return {width:w,height:h,left:clamp(g.x,118-w,innerWidth-118),top:clamp(g.y,0,innerHeight-38)};
  }
  function pixels(node:HTMLElement,values:Record<string,number>){
    for(const [prop,v] of Object.entries(values))node.style.setProperty(prop,v+'px');
  }
  function update(){
    const dims={left:0,right:0,bottom:0};
    const space=Math.max(0,workspace.clientWidth-510);
    const count=groups.filter(g=>(g.edge==='left'||g.edge==='right')&&!g.closed).length;
    rail.replaceChildren();
    groups.forEach((g,i)=>{
      const s=shells[i],overlay=narrow()&&g.edge!=='float';
      const hide=g.closed||(overlay&&g!==fly)||(auto&&!focus&&g.tabs.length===1&&g.active==='properties'&&g!==fly);
      s.hidden=hide;
      s.dataset.dock=overlay?'overlay':g.edge;
      s.setAttribute('aria-label',g.tabs.map(p=>el('tab-'+p).textContent).join('、'));
      const close=s.querySelector('button.dock-close')!;
      close.textContent=g.edge==='right'?'›':g.edge==='bottom'?'⌄':g.edge==='float'?'×':'‹';
      if(hide){
        const b=document.createElement('button');b.textContent=g.tabs.map(p=>el('tab-'+p).textContent!.replace('面板','')).join('·');
        b.title='展开'+b.textContent;b.onclick=()=>setPanel(g.active);rail.append(b);
      }else if(overlay){
        const r=workspace.getBoundingClientRect(),w=Math.min(innerWidth-8,Math.max(285,g.w));
        pixels(s,{width:w,height:r.height-workspace.querySelector('footer')!.clientHeight,top:r.top,left:g.edge==='right'?innerWidth-w:0});
      }else if(g.edge==='float')pixels(s,box(g));
      else{
        for(const prop of ['width','height','top','left'])s.style.removeProperty(prop);
        dims[g.edge]=g.edge==='bottom'?clamp(g.h,145,workspace.clientHeight*.5):clamp(g.w,230,space/Math.max(1,count));
      }
      g.tabs.forEach(p=>{
        const t=el('tab-'+p),sel=g.active===p;
        t.setAttribute('aria-selected',String(sel));t.tabIndex=sel?0:-1;
        el('panel-'+p).hidden=!sel;
      });
      const resize=s.querySelector<HTMLElement>('.dock-size')!;
      resize.setAttribute('aria-orientation',g.edge==='bottom'?'horizontal':'vertical');
    });
    for(const [k,v] of Object.entries(dims))workspace.style.setProperty('--dock-'+k,v+'px');
    rail.hidden=!rail.childElementCount;
    changed();
  }
  function commit(){update();save();}
  function close(g:Group){if(g===fly)fly=undefined;if(!narrow()||g.edge==='float')g.closed=true;commit()}
  function setPanel(next:Panel,reveal=true){
    const g=groupFor(next);
    if(!reveal&&(g.closed||narrow()&&g!==fly||g.tabs.length>1&&g.active!==next))return;
    if(reveal){g.closed=false;fly=g;}
    if(!reveal&&g.active===next)return;
    g.active=next;commit();
  }
  let cancel:(()=>void)|undefined;
  function start(ev:PointerEvent,g:Group,tab?:Panel){
    if(ev.button||cancel)return;
    const s=shells[groups.indexOf(g)],rect=s.getBoundingClientRect();
    let moved=false,merge:Group|undefined,edge:Edge='float',index=-1;
    const part=tab?[tab]:g.tabs;
    const pointer=(e:PointerEvent)=>{
      if(!moved&&Math.hypot(e.clientX-ev.clientX,e.clientY-ev.clientY)<5)return;
      moved=true;
      const x=e.clientX,y=e.clientY,r=workspace.getBoundingClientRect();
      let target=box({...g,x:x-Math.min(ev.clientX-rect.left,130),y:y-15,h:g.edge==='bottom'?440:g.h});
      edge='float';merge=undefined;index=-1;
      if(!e.ctrlKey){
        merge=groups.find((other,i)=>{
          if(shells[i].hidden||other===g&&(!tab||g.tabs.length===1))return false;
          const b=shells[i].getBoundingClientRect();
          return x>=b.left-5&&x<=b.right+5&&y>=b.top-8&&y<b.top+52;
        });
        if(!merge){
          edge=y>r.bottom-54?'bottom':x<50?'left':x>innerWidth-50?'right':'float';
          if(edge!=='float'){
            merge=groups.find(o=>o.edge===edge);
            target={left:edge==='right'?r.right-276:0,top:edge==='bottom'?r.bottom-204:r.top,width:edge==='bottom'?r.width:276,height:edge==='bottom'?204:r.height};
          }
        }
        if(merge){
          const host=shells[groups.indexOf(merge)];
          if(!host.hidden){
            const b=host.getBoundingClientRect();target={left:b.left,top:b.top,width:b.width,height:b.height};
            index=merge.tabs.filter(p=>!part.includes(p)).findIndex(p=>{const a=el('tab-'+p).getBoundingClientRect();return x<a.left+a.width/2;});
          }
        }
      }
      hint.hidden=false;pixels(hint,target);
      hint.textContent=merge?(merge===g?'调整标签顺序':'合并面板'):edge==='float'?'浮动面板':'停靠到'+({left:'左侧',right:'右侧',bottom:'底部'})[edge];
    };
    const stop=()=>{
      window.removeEventListener('pointermove',pointer);window.removeEventListener('pointerup',end);
      window.removeEventListener('pointercancel',stop);window.removeEventListener('blur',stop);
      hint.hidden=true;cancel=undefined;
    };
    const end=(e:PointerEvent)=>{
      stop();if(!moved)return;
      window.addEventListener('click',preventClick,{capture:true,once:true});
      setTimeout(()=>window.removeEventListener('click',preventClick,true),0);
      if(merge===g&&!tab)return;
      const active=tab??g.active;
      g.tabs=g.tabs.filter(p=>!part.includes(p));
      if(!g.tabs.includes(g.active))g.active=g.tabs[0];
      if(merge){
        if(merge===g)merge.tabs.splice(index<0?merge.tabs.length:index,0,...part);
        else merge.tabs.push(...part),merge.tabs.sort((a,b)=>panels.indexOf(a)-panels.indexOf(b));
        merge.active=active;merge.closed=false;fly=merge;
      }else{
        const next=fresh(edge,part,g.w);next.active=active;
        next.x=e.clientX-Math.min(ev.clientX-rect.left,130);next.y=e.clientY-15;
        if(g.edge===edge)next.h=g.h;
        groups.push(next);fly=next;
      }
      groups=groups.filter(t=>t.tabs.length);
      assemble();save();
    };
    cancel=stop;
    window.addEventListener('pointermove',pointer);window.addEventListener('pointerup',end);
    window.addEventListener('pointercancel',stop);window.addEventListener('blur',stop);
  }
  function preventClick(e:MouseEvent){e.preventDefault();e.stopImmediatePropagation()}
  function assemble(){
    shells.forEach((s,i)=>{
      s.replaceChildren();s.style.cssText='';s.className='sidebar dock';
      const g=groups[i];if(!g){s.hidden=true;return}
      if(!s.isConnected)workspace.append(s);
      const header=document.createElement('div');header.className='panel-tabs';header.setAttribute('role','tablist');
      const grip=document.createElement('span');grip.className='dock-grip';grip.textContent='⠿';grip.title='拖动整组，拖标签单独移动。Ctrl 暂停吸附';
      header.append(grip,...g.tabs.map(p=>tabs[panels.indexOf(p)]));
      const b=document.createElement('button');b.className='dock-close';b.title='收起面板';b.onclick=()=>close(g);
      header.append(b);header.onpointerdown=e=>{
        if(b.contains(e.target as Node))return;
        start(e,g,(e.target as HTMLElement).closest<HTMLElement>('[data-panel]')?.dataset.panel as Panel|undefined);
      };
      const size=document.createElement('div');size.className='dock-size';size.tabIndex=0;size.setAttribute('role','separator');size.title='调整面板大小';
      function resize(dx:number,dy:number){
        if(g.edge!=='bottom')g.w=clamp(g.w+(g.edge==='right'?-dx:dx),230,Math.min(840,innerWidth-8));
        if(g.edge==='bottom'||g.edge==='float')g.h=clamp(g.h+(g.edge==='bottom'?-dy:dy),145,innerHeight-4);
        update();
      }
      size.onkeydown=e=>{if(e.key.startsWith('Arrow')){e.stopPropagation();e.preventDefault();const d=e.shiftKey?1:12;resize(e.key==='ArrowLeft'?-d:e.key==='ArrowRight'?d:0,e.key==='ArrowUp'?-d:e.key==='ArrowDown'?d:0);save()}};
      size.onpointerdown=e=>{
        if(e.button)return;
        e.preventDefault();size.setPointerCapture(e.pointerId);
        const w=s.offsetWidth,h=s.offsetHeight;
        size.onpointermove=m=>{g.w=w;g.h=h;resize(m.clientX-e.clientX,m.clientY-e.clientY)};
        size.onlostpointercapture=()=>{size.onpointermove=null;save()};
      };
      s.onpointerdown=()=>{
        if(g.edge!=='float')return;
        if(top>=50){for(const node of shells)node.style.removeProperty('z-index');top=30}
        s.style.zIndex=String(++top);
      };
      s.append(header,...g.tabs.map(p=>bodies[panels.indexOf(p)]),size);
    });
    update();
  }
  function toggle(edge:Edge){
    const g=groups.find(t=>t.edge===edge)??groupFor(edge==='left'?'palette':'properties');
    if(shells[groups.indexOf(g)].hidden)setPanel(g.active);else close(g);
  }
  window.addEventListener('resize',()=>{fly=undefined;update()});
  window.addEventListener('keydown',e=>{if(e.key==='Escape'&&cancel){cancel();e.preventDefault();e.stopImmediatePropagation()}},true);
  document.addEventListener('pointerdown',e=>{
    if(narrow()&&fly&&(e.target as HTMLElement).closest('#desk')){fly=undefined;update()}
  },true);
  onSettingsReload(ids=>{if(ids.has('docks')){groups=load();fly=undefined;assemble();}});
  document.addEventListener('reset-docks',()=>{groups=initial();groups[0].w=266;fly=undefined;assemble();save()});
  document.addEventListener('restore-panels',()=>{groups.forEach((g,i)=>{if(g.edge==='float'){g.x=12+32*i;g.y=82+32*i;}});commit()});
  assemble();
  return {setPanel,toggle,hidden:()=>shells.every(s=>s.hidden),
    mode(has:boolean,collapse:boolean){
      if(focus===has&&collapse===auto)return;
      const refresh=auto||collapse;
      focus=has;auto=collapse;if(!focus&&fly?.active==='properties')fly=undefined;
      if(refresh&&!narrow()&&groups.some(g=>g.tabs.length===1&&g.active==='properties'))update();
    }};
}
