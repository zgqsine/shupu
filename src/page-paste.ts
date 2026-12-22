import { measureAt, measureTable, uid, type Score, type Cursor } from './score.js';
import { artKey } from './graphic-geometry.js';
import type { Endpoint } from './shapes.js';
import type { PageObject } from './page-objects.js';

export function writePastedPageObjects(score: Score, cursor: Cursor, items: PageObject[], page: number, beat: { at: number; lane?: string } | undefined,
  start: number, lanes?: Map<string, string | undefined>, notes?:ReadonlyMap<string,string>) {
  const copies = structuredClone(items).sort((a, b) => a.layer - b.layer);
  const ids=new Map(copies.map(o=>[artKey(o.id),uid()]));
  const groups=new Map(copies.filter(o=>o.group).map(o=>[o.group,uid()]));
  const free=copies.find(o=>o.mode==='page'&&!o.pin?.key)??copies[0];
  const relativeX=free?.x??0,relativeY=free?.y??0;
  const list = score.pageObjects ??= [];
  const existing = list.filter(item => !item.decoration);
  const front = Math.max(0, ...existing.map(item => item.layer));
  const back = Math.min(0, ...existing.map(item => item.layer)) - copies.filter(item => item.layer < 0).length;
  const bars = measureTable(score);
  const end = bars.at(-1)!.end;
  for (const [i, item] of copies.entries()) {
    const oldAt=item.at,oldX=item.x,oldY=item.y;
    item.id = ids.get(artKey(item.id))!;
    if(item.group)item.group=groups.get(item.group);
    item.page = page;
    item.layer = item.layer < 0 ? back + i : front + i + 1;
    if (item.mode === 'row') {
      const shifted = beat ? beat.at + item.at - start : cursor.at;
      item.at = measureAt(bars, shifted)?.start ?? measureAt(bars, cursor.at)?.start ?? 0;
      item.x = item.y = 0;
    } else if (beat && beat.at < end) {
      const anchored = item.mode === 'beat';
      if (!anchored) { item.x-=relativeX;item.y-=relativeY+18; }
      item.mode = 'beat';
      item.lane = anchored && item.lane ? lanes?.get(item.lane) ?? beat.lane : beat.lane;
      const shifted = anchored ? beat.at + item.at - start : beat.at;
      item.at = shifted >= 0 && shifted < end ? shifted : beat.at;
    } else {
      if (item.mode === 'beat') { item.x = 56; item.y = 105; }
      else { item.x += 8; item.y += 8; }
      item.mode = 'page';
      delete item.lane;
    }
    if(item.pin){
      for(const p of [item.pin,item.endPin,...item.vertices?.map(v=>v.pin)??[]]){
        if(!p)continue;
        const link=p.key&&ids.get(p.key);
        let anchor:unknown;
        if(p.key && notes?.size){
          try {anchor=JSON.parse(p.key);} catch { /* Unknown pins fall back to the beat. */ }
        }
        if(Array.isArray(anchor) && ['pitch','extension','mark','rhythm-detail'].includes(anchor[0]) && notes?.has(anchor[1])){
          anchor[1]=notes.get(anchor[1]);
          if(typeof anchor[2]==='number')anchor[2]+=item.at-oldAt;
          p.key=JSON.stringify(anchor);
          p.page=page;p.at+=item.at-oldAt;p.lane=(p.lane && lanes?.get(p.lane)) || item.lane;
          continue;
        }
        if(link){
          p.key=artKey(link);
          if(p===item.pin){item.x=oldX;item.y=oldY;}
        }
        else {
          p.key=undefined;p.path=undefined;p.mode=item.mode==='page'?'page':'beat';
          if('x' in p&&'y' in p){
          const node=p as Endpoint;node.x+=item.x-oldX;node.y+=item.y-oldY;
          }
        }
        p.page=page;p.at=Math.max(0,Math.min(end-1,p.at+item.at-oldAt));p.lane=item.lane;
      }
    }
    list.push(item);
  }
  return copies;
}

