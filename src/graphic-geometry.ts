import {resolveNodes,type DrawNode} from './path-shapes.js';
export const renderedNodes=new WeakMap<SVGGraphicsElement,DrawNode[]>();
import type { Score } from './score.js';
import type { PageObject } from './page-objects.js';
import { appearanceKey, type ElementSelection } from './elements.js';
import { artwork, refPoint, type Point, type Pin } from './shapes.js';
import { notation } from './notation.js';
type PickNode = (target: Element) => ElementSelection | undefined;
export function pagePlane(sheet: SVGSVGElement) { return sheet.querySelector<SVGGElement>(':scope > .score-scale') ?? sheet; }
// Use the score plane for both live SVG and the temporary print/export DOM.
export const artKey = (id: string) => appearanceKey({ kind: 'page-object', id });
export const pt = (x: number, y: number) => ({ x, y });
export const gfx = (p: Point, m: DOMMatrix) => new DOMPoint(p.x, p.y).matrixTransform(m);
export function boundsOf(node: SVGGraphicsElement, plane: SVGGraphicsElement) {
  const m = plane.getScreenCTM()!.inverse().multiply(node.getScreenCTM()!);
  const b = node.getBBox();
  const corners = [0, 2, 6, 8].map(i => { const r = refPoint(b.width, b.height, i); return gfx(pt(r.x + b.x, r.y + b.y), m); });
  const xs = corners.map(c => c.x), ys = corners.map(c => c.y), x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
export function pinSite(node: SVGGraphicsElement, plane: SVGGraphicsElement, p: Pin, view: Score) {
  const target = view.pageObjects?.find(o => artKey(o.id) === p.key);
  const origin = node.querySelector<SVGGraphicsElement>('[data-page-object-origin]');
  const line = node.querySelector<SVGGeometryElement>('.graphic path,path:not(.line-hit),line');
  if (p.path !== undefined && line && line.getTotalLength) {
    const point = line.getPointAtLength(line.getTotalLength() * p.path);
    return gfx(point, plane.getScreenCTM()!.inverse().multiply(line.getScreenCTM()!));
  }
  if (origin && target) {
    const box = origin.querySelector('svg')!, w = +box.getAttribute('width')!, h = +box.getAttribute('height')!;
    const q = refPoint(w, h, p.ref, p.boundary === 'box' ? undefined : target.shape);
    return gfx(q, plane.getScreenCTM()!.inverse().multiply(origin.getScreenCTM()!));
  }
  const b = boundsOf(node, plane);
  const q = refPoint(b.w, b.h, p.ref);
  return pt(b.x + q.x, b.y + q.y);
}
export function drawTargets(root: ParentNode, view: Score, elementFrom: PickNode, prepared: ReturnType<typeof notation>) {
  const counts=new Map<string,number>();
  const map = new Map<string, SVGGraphicsElement>(), lanes = new Map(view.notes.map(n => [n.id, n.lane]));
  for (const t of prepared.tokens)
    lanes.set(t.note.id, t.note.lane);
  for (const node of root.querySelectorAll<SVGGraphicsElement>('[data-element],[data-signature]')) {
    const p = elementFrom(node);
    if (!p)
      continue;
    const key=appearanceKey(p);
    const lane=node.closest<SVGGElement>('.voice-row')?.dataset.lane;
    if(lane) map.set(key+'@'+lane,node);
    const counter=counts.get(key)??0;
    map.set(key+'#'+counter,node);
    counts.set(key,counter+1);
    if(!map.has(key)) map.set(key,node);
    if (p.kind === 'pitch' || p.kind === 'extension') {
      const key = 'beat:' + p.at + ':' + (lanes.get(p.id) ?? '');
      if (!map.has(key) || p.kind === 'pitch' && p.index === 0)
        map.set(key, node);
    }
  }
  return map;
}
export function resolvePinNode(map:Map<string,SVGGraphicsElement>,pin:Pin){
  const key=pin.key??'';
  const n=pin.occurrence!==undefined?map.get(key+'#'+pin.occurrence):undefined;
  const candidate=n??map.get(key);
  if(!pin.lane) return candidate;
  const staff=candidate?.closest<SVGGElement>('.voice-row')?.dataset.lane;
  if(staff===pin.lane) return candidate;
  // A hidden staff must not redirect a shared barline anchor to another staff.
  return map.get(key+'@'+pin.lane)??(staff?undefined:candidate);
}
export function followGraphics(root: HTMLElement, view: Score, elementFrom: PickNode, prepared?: ReturnType<typeof notation>) {
  const list = view.pageObjects;
  if (!list?.some(o => o.pin || o.endPin))
    return;
  const map = drawTargets(root, view, elementFrom, prepared ?? notation(view)), done = new Set<string>();
  const byKey = new Map(list.map(o => [artKey(o.id), o]));
  const resolve = (o: PageObject) => {
    if (done.has(o.id))
      return;
    done.add(o.id);
    const wrapper = map.get(artKey(o.id)), target = wrapper?.querySelector<SVGGraphicsElement>('[data-page-object-origin]');
    if (!wrapper || !target || !o.pin || !target.getScreenCTM())
      return;
    const sheet = target.closest<SVGSVGElement>('.sheet');
    if (!sheet)
      return;
    const plane = pagePlane(sheet), original = target.querySelector('svg')!;
    const xy = (p: Pin, x: number, y: number) => {
      if (p.mode === 'page')
        return pt(x, y);
      const beatKey = 'beat:' + p.at + ':' + (p.lane ?? '');
      const key = p.mode === 'beat' && map.has(beatKey) ? beatKey : p.key ?? beatKey;
      const parent = byKey.get(key);
      if (parent)
        resolve(parent);
      const anchor=resolvePinNode(map,{...p,key});
      const n=anchor??(p.lane?map.get(beatKey):undefined);
      if (p.mode === 'attach' && !anchor)
        wrapper.setAttribute('data-unresolved', 'true');
      if (!n || n.closest('.sheet') !== sheet) {
        wrapper.setAttribute('data-unresolved', 'true');
        return;
      }
      if (p.hide !== false && n.closest('.score-invisible,[display="none"]'))
        wrapper.setAttribute('display', 'none');
      const pos = pinSite(n, plane, p, view);
      return pt(pos.x + x, pos.y + y);
    };
    wrapper.removeAttribute('display');
    wrapper.removeAttribute('data-unresolved');
    const a = xy({ ...o.pin, at: o.at, lane: o.lane }, o.x, o.y);
    if (o.layout && o.mode === 'beat' && o.pin.mode === 'beat' && !o.endPin) {
      if (target.dataset.fallback)
        target.setAttribute('transform', target.dataset.fallback);
      return;
    }
    if (!a) {
      target.setAttribute('transform', target.dataset.fallback ?? target.getAttribute('transform') ?? '');
      return;
    }
    target.dataset.fallback ??= target.getAttribute('transform') ?? '';
    let w = +original.getAttribute('width')!, h = +original.getAttribute('height')!;
    const dest = o.endPin && xy(o.endPin, o.endPin.x, o.endPin.y);
    if (o.endPin) {
      const v = dest ?? pt(a.x + o.width, a.y + o.height);
      const nodes=o.vertices&&resolveNodes(o.vertices,v.x-a.x,v.y-a.y,p=>{
          const q=xy(p,p.x,p.y); return q&&pt(q.x-a.x,q.y-a.y);
        });
        if(nodes) renderedNodes.set(target,nodes);
        original.innerHTML = artwork(o, v.x - a.x, v.y - a.y,nodes);
      const handle = target.querySelector('[data-page-object-resize="se"]');
      handle?.setAttribute('x', String(v.x - a.x - 3.5));
      handle?.setAttribute('y', String(v.y - a.y - 3.5));
      if (!dest && o.endPin.mode !== 'page')
        wrapper.setAttribute('data-unresolved', 'true');
    }
    const angle = (o.angle ?? 0) + (o.pin.turn ? (byKey.get(o.pin.key ?? '')?.angle ?? 0) : 0);
    const own = refPoint(w, h, o.pin.own, o.pin.mode === 'attach' ? o.shape : undefined, angle);
    const parent = map.get(o.pin.key ?? '');
    if (o.pin.follow && parent) {
      const box = boundsOf(parent, plane), pad = Number(o.pin.pad) || 0;
      const sx = Math.max(1, box.w + 2 * pad) / w, sy = Math.max(1, box.h + 2 * pad) / h;
      target.setAttribute('transform', 'translate(' + (a.x - own.x * sx) + ' ' + (a.y - own.y * sy) + ') scale(' + sx + ' ' + sy + ')');
      return;
    }
    target.setAttribute('transform', 'translate(' + (a.x - own.x) + ' ' + (a.y - own.y) + ') rotate(' + Number(angle) + ' ' + w / 2 + ' ' + h / 2 + ')');
  };
  for (const obj of list)
    resolve(obj);
}
