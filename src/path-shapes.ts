import type { Graphic, Point, Endpoint } from './shapes.js';

// A node between the endpoints moves by the weighted displacement of both ends.
// Explicit beat, page and element pins override this fallback when resolvable.
export interface Vertex extends Point {
  t:number;
  pin?:Endpoint;
  incoming?:Point;
  outgoing?:Point;
  smooth?:boolean;
}
export interface DrawNode extends Point {
  // An intermediate node may explicitly follow just one endpoint.
  t?: number;
  pin?:Endpoint;
  incoming?:Point;
  outgoing?:Point;
  smooth?:boolean;
}
export function multi(s?:string){return ['bend','smooth','curve','closed'].includes(s??'');}
export function arcShape(s?:string){return s==='arc'||s==='arch';}
export function usesNodes(s?:string){return multi(s)||arcShape(s)||s==='leader';}
export function vertices(points:DrawNode[]):Vertex[]{
  const a=points[0], b=points.at(-1)!;
  return points.map((p,i)=>{
    const locked = i > 0 && i < points.length - 1 && (p.t === 0 || p.t === 1);
    const t = locked ? p.t! : i / (points.length - 1);
    return {...p,pin:i&&i<points.length-1?p.pin:undefined,t,x:p.x-a.x-t*(b.x-a.x),y:p.y-a.y-t*(b.y-a.y)};
  });
}
export function resolveNodes(list:Vertex[],w:number,h:number,resolve?:(pin:Endpoint)=>Point|undefined):DrawNode[]{
  return list.map(p=>({...p,...(p.pin&&resolve?.(p.pin) || {x:p.x+p.t*w,y:p.y+p.t*h})}));
}
const sub=(p:Point,q:Point)=>({x:p.x-q.x,y:p.y-q.y});
const add=(p:Point,q?:Point)=>({x:p.x+(q?.x??0),y:p.y+(q?.y??0)});
const mul=(p:Point,k:number)=>({x:p.x*k,y:p.y*k});
const print=(p:Point)=>p.x+' '+p.y;
const dist=(p:Point,q:Point)=>Math.hypot(p.x-q.x,p.y-q.y);
function tangent(a:Point,b:Point,c:Point){
  const u=Math.sqrt(dist(a,b)),v=Math.sqrt(dist(b,c));
  if(!u||!v)return {x:0,y:0};
  return sub(add(mul(sub(b,a),1/u),mul(sub(c,b),1/v)),mul(sub(c,a),1/(u+v)));
}
function arrow(p:Point,q:Point){
  const d=mul(sub(q,p),1/(dist(q,p)||1)),normal={x:-4*d.y,y:4*d.x},a=add(p,mul(d,7));
  return 'M'+print(add(a,normal))+'L'+print(p)+'L'+print(sub(a,normal));
}
function handles(g: Graphic, points: DrawNode[], i: number) {
  const p=points[i],q=points[(i+1)%points.length],closed=g.closed||g.shape==='closed';
  const a=points[0],b=points.at(-1)!;
  let c=add(p,p.outgoing),e=add(q,q.incoming);
  if(g.shape==='smooth'){
    const prev=points[i-1]??(closed?b:sub(mul(p,2),q));
    const next=points[i+2]??(closed?points[(i+2)%points.length]:sub(mul(q,2),p));
    const s=Math.sqrt(dist(p,q))/3;
    c=add(p,mul(tangent(prev,p,q),s)); e=sub(q,mul(tangent(p,q,next),s));
  }
  return {c,e};
}

const mixPoint = (a: Point,b: Point,t: number) => add(a,mul(sub(b,a),t));

// Hit-test the displayed curve, not the straight chord between its nodes.
// This work runs only on a double click, never on pointer move or reflow.
export function insertPathNode(g: Graphic, nodes: DrawNode[], pos: Point) {
  const closed = g.closed || g.shape === 'closed';
  const curved = g.shape === 'curve' || g.shape === 'smooth';
  let at=1, best=Infinity, fraction=0;
  for (let i=0;i<nodes.length-(closed?0:1);i++) {
    const p=nodes[i], q=nodes[(i+1)%nodes.length];
    const {c,e}=handles(g,nodes,i);
    const samples=curved?32:1;
    let left: Point=p;
    for (let k=1;k<=samples;k++) {
      const t=k/samples, u=1-t;
      const right = curved ? add(add(mul(p,u**3),mul(c,3*u*u*t)),add(mul(e,3*u*t*t),mul(q,t**3))) : q;
      const {x,y}=sub(right,left), d=sub(pos,left);
      const part=Math.max(0, Math.min(1, (d.x*x+d.y*y)/(x*x+y*y||1)));
      const distance=dist(pos,mixPoint(left,right,part));
      if (distance<best) { best=distance; at=i+1; fraction=(k-1+part)/samples; }
      left=right;
    }
  }
  const points=nodes.slice();
  let node:DrawNode={...pos};
  if (g.shape==='curve') {
    const i=at-1, j=at%points.length, p=points[i], q=points[j];
    const {c,e}=handles(g,nodes,i);
    const a=mixPoint(p,c,fraction), b=mixPoint(c,e,fraction), d=mixPoint(e,q,fraction);
    const left=mixPoint(a,b,fraction), right=mixPoint(b,d,fraction);
    const center=mixPoint(left,right,fraction);
    points[i]={...p,outgoing:sub(a,p)};
    points[j]={...q,incoming:sub(d,q)};
    node={...center,incoming:sub(left,center),outgoing:sub(right,center),smooth:true};
  }
  points.splice(at,0,node);
  return {points,at};
}

export function nodePath(g:Graphic,points:DrawNode[]){
  if(points.length<2)return '';
  const a=points[0],b=points.at(-1)!,closed=g.closed||g.shape==='closed';
  let d='M'+print(a),head:Point=points[1],tail:Point=points.at(-2)!;
  if(arcShape(g.shape)&&points.length===3){
    // The middle point is on the arc at t=.5, not the quadratic control point.
    head=tail=sub(mul(points[1],2),mul(add(a,b),.5));
    d+='Q'+print(head)+' '+print(b);
  }else{
    for(let i=0;i<points.length-(closed?0:1);i++){
      const p=points[i],q=points[(i+1)%points.length];
      if(g.shape==='curve'||g.shape==='smooth'){
        const {c,e}=handles(g,points,i);
        d+='C'+print(c)+' '+print(e)+' '+print(q);
        if(!i&&dist(c,p))head=c;
        if(dist(e,q))tail=e;
      }else d+='L'+print(q);
    }
    if(closed)d+='Z';
  }
  if(!closed && g.startArrow)d+=arrow(a,head);
  if(!closed && (g.endArrow??(g.shape==='leader'||g.shape==='arch')))d+=arrow(b,tail);
  return d;
}
