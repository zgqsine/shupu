import {artwork, type Point, type Endpoint, type Pin} from './shapes.js';
import {renderedNodes, gfx, pt, pagePlane} from './graphic-geometry.js';
import {multi,vertices,insertPathNode,type DrawNode,type Vertex} from './path-shapes.js';
import type {PageObject} from './page-objects.js';

type Handle='incoming'|'outgoing';
type Hooks={
  origin:(id:string)=>SVGGraphicsElement|undefined|null;
  item:(id:string)=>PageObject|undefined;
  change:(f:()=>void)=>void;
  refresh:()=>void;
  relocating:(item:PageObject,index:number,mode:Pin['mode'])=>void;
  active:()=>boolean;
  suppress:()=>void;
};

function shift(v:Point,x:number,y:number){v.x+=x;v.y+=y;}
function move(item:PageObject,set:Set<number>,x:number,y:number){
  const list=item.vertices!,end=list.length-1;
  if(set.has(0))shift(item,x,y);
  if(set.has(end))shift(item.endPin!,x,y);
  for(let i=1;i<end;i++){
    const v=list[i],factor=(set.has(0)?1-v.t:0)+(set.has(end)?v.t:0);
    if(v.pin&&set.has(i))shift(v.pin,x,y);
    const delta=set.has(i)?1-factor:v.pin?-factor:0;
    shift(v,x*delta,y*delta);
  }
}
function moveHandle(v:Vertex,handle:Handle,x:number,y:number){
  const p=v[handle]!;
  shift(p,x,y);
  if(v.smooth){
    const q=v[handle==='incoming'?'outgoing':'incoming'];if(!q)return;
    const k=Math.hypot(q.x,q.y)/(Math.hypot(p.x,p.y)||1);
    q.x=-p.x*k;q.y=-p.y*k;
  }
}
function controls(item:PageObject,points:DrawNode[],set:Set<number>,scale:number){
  const r=4/scale;
  return points.map((p,i)=>{
    const selected=set.has(i);
    let body='';
    if(item.shape==='curve'&&selected) for(const key of ['incoming','outgoing'] as const){
      const h=p[key];if(!h)continue;
      const x=p.x+h.x,y=p.y+h.y;
      body+='<path stroke="#347cbd" pointer-events="none" d="M'+p.x+' '+p.y+'L'+x+' '+y+'"/>'+
        '<circle data-control="'+key+'" data-node="'+i+'" cx="'+x+'" cy="'+y+'" r="'+r+'" fill="#fff" stroke="#347cbd"/>';
    }
    return body+'<rect data-node="'+i+'" x="'+(p.x-r)+'" y="'+(p.y-r)+'" width="'+2*r+'" height="'+2*r+'" stroke="#145fb2" fill="'+(selected?'#3092fc':'white')+'"/>';
  }).join('');
}

export function createNodeEditor(h:Hooks){
  let id='',set=new Set<number>(),layer:SVGGElement|undefined;
  let binding:number|undefined;
  function hide(){layer?.remove();layer=undefined;}
  function exit(){hide();id='';set.clear();binding=undefined;}
  function start(item:PageObject){id=item.id;set.clear();h.refresh();}
  function render(selected?:string){
    hide();
    if(!id)return;
    const obj=h.item(id),g=h.origin(id),ps=g&&renderedNodes.get(g);
    if(!obj?.vertices||id!==selected||!g||!ps){exit();return;}
    for(const i of set)if(!ps[i])set.delete(i);
    layer=document.createElementNS('http://www.w3.org/2000/svg','g');
    layer.classList.add('node-controls');
    layer.style.cursor='move';
    layer.innerHTML=controls(obj,ps,set,g.getScreenCTM()!.a);
    g.append(layer);
  }
  function remove(item:PageObject){
    const g=h.origin(id),points=g&&renderedNodes.get(g);
    if(!points||!multi(item.shape)||!set.size)return;
    const next=points.filter((_,i)=>!set.has(i));
    if(next.length<(item.closed||item.shape==='closed'?3:2))return;
    // Promote the adjacent node when deleting an endpoint.
    const page=Number(g.closest<SVGSVGElement>('.sheet')!.dataset.page);
    const matrix=pagePlane(g.closest<SVGSVGElement>('.sheet')!).getScreenCTM()!.inverse().multiply(g.getScreenCTM()!);
    const pin=(p:DrawNode):Endpoint=>p.pin??{x:gfx(p,matrix).x,y:gfx(p,matrix).y,mode:'page',page,at:0,own:0,ref:4};
    h.change(()=>{
      if(next[0]!==points[0]){
        const {x,y,...a}=pin(next[0]);
        Object.assign(item,{x,y,pin:a,page,lane:a.lane,at:a.at,mode:a.mode==='page'||!a.lane?'page':'beat'});
      }
      if(next.at(-1)!==points.at(-1))item.endPin=pin(next.at(-1)!);
      item.vertices=vertices(next);
      set.clear();
    });
  }
  function key(e:KeyboardEvent){
    if(!id||!h.active()||e.ctrlKey||e.metaKey||e.altKey||e.target instanceof Element&&e.target.closest('input,select,textarea,[contenteditable=true],dialog'))return;
    const item=h.item(id);
    if(!item?.vertices)return;
    if(e.key==='Escape'){exit();h.refresh();}
    else if(e.key==='Delete'||e.key==='Backspace')remove(item);
    else if(e.key.startsWith('Arrow')&&set.size){
      const step=e.shiftKey?5:1;
      h.change(()=>move(item,set,step*(Number(e.key==='ArrowRight')-Number(e.key==='ArrowLeft')),step*(Number(e.key==='ArrowDown')-Number(e.key==='ArrowUp'))));
    }else return;
    e.preventDefault();e.stopImmediatePropagation();
  }
  function down(e:PointerEvent){
    if(!id||!layer||!h.active()||e.button!==0)return;
    const el=e.target as Element;
    if(!layer.contains(el))return;
    const index=Number(el.getAttribute('data-node')),control=el.getAttribute('data-control') as Handle|null;
    const item=h.item(id),g=h.origin(id),ps=g&&renderedNodes.get(g);
    if(!item?.vertices||!g||!ps||!Number.isInteger(index))return;
    e.preventDefault();e.stopImmediatePropagation();
    if(e.ctrlKey&&set.has(index))set.delete(index);
    else {if(!e.ctrlKey&&!set.has(index))set.clear();set.add(index);}
    const inv=g.getScreenCTM()!.inverse(),initial=gfx(pt(e.clientX,e.clientY),inv);
    const svg=g.querySelector('svg')!,old=svg.innerHTML;
    const apply=(o:PageObject,x:number,y:number)=>{
      if(control)moveHandle(o.vertices![index],control,x,y);
      else move(o,set,x,y);
    };
    function delta(p:PointerEvent){const q=gfx(pt(p.clientX,p.clientY),inv);return pt(q.x-initial.x,q.y-initial.y);}
    const preview=(p:PointerEvent)=>{
      const d=delta(p),local=structuredClone(ps);
      if(control)moveHandle(local[index] as Vertex,control,d.x,d.y);
      else local.forEach((q,i)=>{
        const v=item.vertices![i],f=set.has(i)?1:v.pin?0:(set.has(0)?1-v.t:0)+(set.has(local.length-1)?v.t:0);
        shift(q,d.x*f,d.y*f);
      });
      svg.innerHTML=artwork(item,0,0,local);
      if(layer)layer.innerHTML=controls(item,local,set,1/inv.a);
    };
    const finish=(p:PointerEvent)=>{
      window.removeEventListener('pointermove',preview,true);
      window.removeEventListener('pointerup',finish,true);
      window.removeEventListener('pointercancel',finish,true);
      svg.innerHTML=old;
      h.suppress();
      const d=delta(p);
      if(p.type==='pointerup'&&Math.hypot(d.x,d.y)>.1)h.change(()=>apply(item,d.x,d.y));
      else h.refresh();
    };
    window.addEventListener('pointermove',preview,true);
    window.addEventListener('pointerup',finish,true);
    window.addEventListener('pointercancel',finish,true);
  }
  function insert(item:PageObject,e:MouseEvent){
    if(id!==item.id){start(item);return;}
    if(!multi(item.shape))return;
    const g=h.origin(id),ps=g&&renderedNodes.get(g);
    if(!ps)return;
    const p=gfx(pt(e.clientX,e.clientY),g.getScreenCTM()!.inverse());
    const {points,at}=insertPathNode(item,ps,p);
    h.change(()=>{
      if(at===ps.length){
        const old=points[at-1], added=points[at];
        points[at-1]={...old,pin:item.endPin};
        item.endPin={...item.endPin!,x:item.endPin!.x+added.x-old.x,y:item.endPin!.y+added.y-old.y};
      }
      item.vertices=vertices(points);set=new Set([at]);
    });
  }
  function properties(item:PageObject,button:(label:string,fn:()=>void)=>void){
    if(!item.vertices)return;
    if(id!==item.id){button('编辑节点',()=>start(item));return;}
    button('完成节点编辑',()=>{exit();h.refresh();});
    if(item.shape==='curve'&&set.size){
      for(const smooth of [true,false])button(smooth?'平滑节点':'尖角节点',()=>h.change(()=>{
        for(const i of set){
          const v=item.vertices![i];if(!v)continue;
          v.smooth=smooth;
          if(!v.outgoing)v.outgoing=pt(12,0);
          if(smooth||!v.incoming)v.incoming=pt(-v.outgoing.x,-v.outgoing.y);
        }
      }));
      button('移除手柄',()=>h.change(()=>{for(const i of set){const v=item.vertices![i];delete v.smooth;delete v.incoming;delete v.outgoing;}}));
    }
    if(multi(item.shape)&&item.vertices.length>=3&&item.shape!=='closed')button(item.closed?'打开路径':'闭合路径',()=>h.change(()=>item.closed=!item.closed));
    if(set.size&&multi(item.shape))button('删除节点',()=>remove(item));
    if(set.size!==1)return;
    const index=[...set][0],v=item.vertices[index];
    if(!v||!index||index===item.vertices.length-1)return;
    const g=h.origin(id),ps=g&&renderedNodes.get(g);
    if(!ps)return;
    for(const [name,t] of [['随两端',index/(ps.length-1)],['随起点',0],['随终点',1]] as const){
      button((!v.pin&&t===v.t?'✓ ':'')+name,()=>h.change(()=>{
        const end=ps.at(-1)!;
        Object.assign(v,{t,x:ps[index].x-end.x*t,y:ps[index].y-end.y*t,pin:undefined});
      }));
    }
    for(const mode of ['page','beat','attach'] as const){
      button((v.pin?.mode===mode?'✓ ':'')+'节点'+({page:'自由',beat:'拍位',attach:'附着'})[mode],()=>{
        h.relocating(item,index,mode);binding=index;
      });
    }
  }
  function bind(item:PageObject,p:Endpoint,pos:Point){
    if(binding===undefined||item.id!==id)return false;
    const g=h.origin(id),v=item.vertices?.[binding];
    if(!g||!v||Number(g.closest<SVGSVGElement>('.sheet')!.dataset.page)!==p.page)return true;
    const m=g.getScreenCTM()!.inverse().multiply(pagePlane(g.closest<SVGSVGElement>('.sheet')!).getScreenCTM()!);
    const point=gfx(pos,m),end=renderedNodes.get(g)!.at(-1)!;
    Object.assign(v,{pin:p,x:point.x-v.t*end.x,y:point.y-v.t*end.y});
    return true;
  }
  window.addEventListener('pointerdown',down,true);
  window.addEventListener('keydown',key,true);
  function preview(pos:Point,m:DOMMatrix){
    if(binding===undefined)return;
    const item=h.item(id),g=h.origin(id),points=g&&renderedNodes.get(g);
    if(!item||!g||!points)return;
    const matrix=g.getScreenCTM()!,origin=gfx(pt(0,0),matrix);
    const p=gfx(pos,matrix.inverse().multiply(m)),next=points.slice();
    next[binding]={...points[binding],x:p.x,y:p.y};
    return {shape:artwork(item,0,0,next)+'<circle cx="'+p.x+'" cy="'+p.y+'" r="4" fill="#1769d2"/>',origin};
  }
  return {insert,render,properties,bind,preview,cancel:()=>binding=undefined,rebinding:()=>binding!==undefined};
}
