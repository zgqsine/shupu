export type FocusBox = { left: number; right: number; top: number; bottom: number };
type Interval = [number, number];
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
export function focusBounds(boxes: FocusBox[]): FocusBox {
  return boxes.reduce((area,box)=>({
    left:Math.min(area.left,box.left),right:Math.max(area.right,box.right),
    top:Math.min(area.top,box.top),bottom:Math.max(area.bottom,box.bottom)
  }),{left:Infinity,right:-Infinity,top:Infinity,bottom:-Infinity});
}
function coverage(from: number, to: number, size: number, limit: number): Interval {
  // For an oversized mark, maximize the visible portion rather than reject it.
  const lower = Math.min(from, to - size), upper = Math.max(from, to - size);
  return [clamp(lower, 0, limit), clamp(upper, 0, limit)];
}
function bestVertical(intervals: Interval[], current: number) {
  const events = intervals.flatMap(([lo, hi]) => [[lo, 1], [hi, -1]]).sort((a,b)=>a[0]-b[0] || b[1]-a[1]);
  let count=0, best=0, y=current;
  const consider=(position:number,n:number)=>{
    if(n>best || n===best && Math.abs(position-current)<Math.abs(y-current)){ best=n; y=position; }
  };
  for(let i=0;i<events.length;) {
    const at=events[i][0];
    while(i<events.length&&events[i][0]===at&&events[i][1]===1){count++;i++}
    consider(at,count);
    while(i<events.length&&events[i][0]===at){count--;i++}
    if(i<events.length)consider(clamp(current,at,events[i][0]),count);
  }
  return { count:best,y };
}
/** Prefer the closest scroll position containing the most selected objects.
 * Horizontal candidates are bounded on unusually large multi-page selections. */
export function focusScroll(boxes: FocusBox[], view: {x:number;y:number;width:number;height:number;maxX:number;maxY:number}) {
  if (!boxes.length) return { x:view.x, y:view.y };
  const all=focusBounds(boxes);
  if(all.right-all.left<=view.width && all.bottom-all.top<=view.height) {
    const [left,right]=coverage(all.left,all.right,view.width,view.maxX);
    const [top,bottom]=coverage(all.top,all.bottom,view.height,view.maxY);
    return {x:clamp(view.x,left,right),y:clamp(view.y,top,bottom)};
  }
  const regions=boxes.map(box=>({x:coverage(box.left,box.right,view.width,view.maxX),y:coverage(box.top,box.bottom,view.height,view.maxY)}));
  const points=[...new Set([view.x,0,view.maxX,...regions.flatMap(r=>[...r.x,clamp(view.x,...r.x)])])].sort((a,b)=>a-b);
  const candidates=points.length<=96?points:[view.x,...Array.from({length:96},(_,i)=>points[Math.round(i*(points.length-1)/95)])];
  let result={x:view.x,y:view.y}, best=-1, distance=Infinity;
  for(const x of candidates) {
    const visible=regions.filter(r=>r.x[0]<=x&&r.x[1]>=x).map(r=>r.y);
    const next=bestVertical(visible,view.y), movement=(x-view.x)**2+(next.y-view.y)**2;
    if(next.count>best||next.count===best&&movement<distance){best=next.count;distance=movement;result={x,y:next.y}}
  }
  return result;
}
