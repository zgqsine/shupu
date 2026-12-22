import {validInk} from './colors.js';
export type TextStyleRun = {
  color?:string; background?:string;
  text: string; font?: string; size?: number; bold?: boolean; italic?: boolean; underline?: boolean;
};
export type PageObjectMode = 'page' | 'beat' | 'row';
import { shapes,artwork,linear,type Graphic } from './shapes.js';
export type PageObject = Graphic & {
  id: string; kind: 'text' | 'image'; mode: PageObjectMode;
  page: number; at: number; lane?: string;
  x: number; y: number; width: number; height: number;
  layer: number; layout: boolean; visible?: boolean; opacity: number; angle?: number;
  decoration?: 'background' | 'watermark'; scope?: 'page' | 'first' | 'all'; fit?: 'contain' | 'cover';
  textColor?:string; textBackground?:string; minHeight?: number; align?: 'left' | 'center' | 'right'; runs?: TextStyleRun[]; image?: string;
};
export type GapAnchor = { kind: 'beat' | 'bar'; at: number; lane?: string };
export type LayoutGap = { id: string; value: number; exact: boolean; reverse?: boolean } & (
  { axis: 'horizontal'; from: GapAnchor; to: GapAnchor; lane?: string; edge?: 'right-margin' | 'left-margin' | 'first-note'; staff?: string } |
  { axis: 'voice'; at: number; upper: string; lower: string } |
  { axis: 'system'; at: number; side?: 'top' | 'bottom' }
);
export function resolveGapConstraints<T extends LayoutGap>(items: readonly T[]) {
  const fixed = items.find(item => item.exact);
  const minimum = items.reduce((maximum, item) => item.exact ? maximum : Math.max(maximum, item.value), 0);
  return { items, fixed, minimum, value: Math.max(minimum, fixed?.value ?? 0) };
}

export function fixedGapReason(gap: LayoutGap, resolved: ReturnType<typeof resolveGapConstraints>, actual: number) {
  if (!gap.exact) return '';
  if (resolved.fixed?.id !== gap.id) return '有更早的固定间距';
  if (resolved.minimum > gap.value + 1e-7) return '低于最小间距';
  return Math.abs(actual - gap.value) > .25 ? '受碰撞避让或可用空间限制' : '';
}
export const encodeMarkup = (value: string) => value.replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
export const imageData = /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;
export function pictureType(bytes: Uint8Array): 'png' | 'jpeg' | undefined {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'jpeg';
}
export const textFont = /^[\p{L}\p{N} ._-]{1,80}$/u;
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const number = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
const id = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 100;
export function validPageObject(value: unknown): value is PageObject {
  if (!object(value) || !id(value.id) || !['image','text'].includes(String(value.kind)) ||
    !['page','beat','row'].includes(String(value.mode)) || !Number.isInteger(value.page) ||
    !number(value.page, 1, 10000) || !number(value.at, 0, 1e9) || (value.lane !== undefined && !id(value.lane)) ||
    !number(value.x, -10000, 10000) || !number(value.y, -10000, 10000) || !number(value.width, 12, 5000) ||
    !number(value.height, 1, 10000) || !number(value.layer, -1e6, 1e6) || !number(value.opacity, 0, 100) ||
    typeof value.layout !== 'boolean' || (value.visible !== undefined && typeof value.visible !== 'boolean') || (value.minHeight !== undefined && !number(value.minHeight, 0, 10000)) || (value.angle !== undefined && !number(value.angle, -360, 360)) ||
    ![undefined,'watermark','background'].includes(value.decoration as string) ||
    ![undefined,'page','first','all'].includes(value.scope as string) ||
    ![undefined,'contain','cover'].includes(value.fit as string) ||
    ![undefined,'left','center','right'].includes(value.align as string)) return false;
  if (value.shape!==undefined && (typeof value.shape!=='string' || !Object.hasOwn(shapes,value.shape) ||
    ['image','text'].includes(value.shape) || value.kind!=='text'))return false;
  if (value.group!==undefined&&!id(value.group))return false;
  if (value.hit!==undefined&&!['box','edge','auto','pass'].includes(String(value.hit)))return false;
  if(value.points!==undefined&&(!Array.isArray(value.points)||!value.points.every(p=>object(p)&&number(p.x,-10,10)&&number(p.y,-10,10))))return false;
  const vector=(p:unknown)=>object(p)&&number(p.x,-100000,100000)&&number(p.y,-100000,100000);
  if(value.closed!==undefined&&typeof value.closed!=='boolean')return false;
  if(value.vertices!==undefined&&(!value.endPin||!Array.isArray(value.vertices)||value.vertices.length<2||
    !value.vertices.every(v=>object(v)&&vector(v)&&number(v.t,0,1)&&
      (v.smooth===undefined||typeof v.smooth==='boolean')&&
      (v.pin===undefined||vector(v.pin))&&(v.incoming===undefined||vector(v.incoming))&&(v.outgoing===undefined||vector(v.outgoing)))))return false;
  for(const p of [value.pin,value.endPin,...(Array.isArray(value.vertices)?value.vertices.map(v=>v.pin):[])]) if(p!==undefined&&(!object(p)||!['beat','page','attach'].includes(String(p.mode))||
     !number(p.own,0,8)||!Number.isInteger(p.own)||!number(p.ref,0,8)||!Number.isInteger(p.ref)||
    !number(p.at,0,1e9)||!number(p.page,1,10000)||p.lane!==undefined&&!id(p.lane)||
    p.occurrence!==undefined&&(!Number.isSafeInteger(p.occurrence)||Number(p.occurrence)<0)||
    p.key!==undefined&&typeof p.key!=='string'||p.path!==undefined&&!number(p.path,0,1)))return false;
  if(value.endPin!==undefined&&(!object(value.endPin)||!number(value.endPin.x,-10000,10000)||!number(value.endPin.y,-10000,10000)))return false;
  if (value.kind === 'image') return typeof value.image === 'string' && imageData.test(value.image);
  return (value.textColor===undefined||validInk(value.textColor))&&(value.textBackground===undefined||validInk(value.textBackground))&&Array.isArray(value.runs) && value.runs.length <= 4000 &&
    value.runs.every(run => object(run) && typeof run.text === 'string' && run.text.length <= 24000 &&
      (run.color===undefined||validInk(run.color))&&(run.background===undefined||validInk(run.background))&&
      (run.font === undefined || typeof run.font === 'string' && textFont.test(run.font)) &&
      (run.size === undefined || number(run.size, 7, 144)) &&
      ['bold','italic','underline'].every(key => run[key] === undefined || typeof run[key] === 'boolean')) &&
    value.runs.reduce((total, run) => total + run.text.length, 0) <= 24000;
}
export function validLayoutGap(value: unknown): value is LayoutGap {
  if (!object(value) || !id(value.id) || !number(value.value, 0, 3000) || typeof value.exact !== 'boolean' ||
    (value.reverse !== undefined && typeof value.reverse !== 'boolean')) return false;
  if (value.axis === 'system') return number(value.at, 0, 1e9) && [undefined, 'top', 'bottom'].includes(value.side as string);
  if (value.axis === 'voice') return number(value.at, 0, 1e9) && id(value.upper) && id(value.lower) && value.upper !== value.lower;
  const anchor = (item: unknown): item is GapAnchor => object(item) &&
    (item.kind === 'beat' || item.kind === 'bar') && number(item.at, 0, 1e9) && (item.lane === undefined || item.kind === 'beat' && id(item.lane));
  return value.axis === 'horizontal' && (value.lane === undefined || id(value.lane)) &&
    [undefined, 'right-margin', 'left-margin', 'first-note'].includes(value.edge as string) &&
    (value.staff === undefined || id(value.staff)) && anchor(value.from) && anchor(value.to) && value.from.at <= value.to.at &&
    (value.edge !== undefined || value.from.at !== value.to.at || value.from.kind !== value.to.kind);
}

type Fragment = { run: TextStyleRun; text: string; width: number };
const runSize = (run: TextStyleRun) => run.size ?? 16;
export function runFont(run: TextStyleRun) {
  return `${run.italic ? 'italic ' : ''}${run.bold ? 'bold ' : ''}${runSize(run)}px "${run.font ?? 'SimSun'}", serif`;
}
export function layoutPageText(object: PageObject, width: number, metrics?: Pick<CanvasRenderingContext2D, 'font' | 'measureText'> | null) {
  const previousFont = metrics?.font;
  const rows: { parts: Fragment[]; width: number; size: number }[] = [];
  let row: typeof rows[number] = { parts: [], width: 0, size: 0 };
  const push = () => { rows.push(row); row = { parts: [], width: 0, size: 0 }; };
  for (const run of object.runs ?? []) {
    if (metrics) metrics.font = runFont(run);
    const charWidth = (text: string) => metrics ? metrics.measureText(text).width :
      Array.from(text).reduce((sum, char) => sum + runSize(run) * (/[^\x00-\x7F]/.test(char) ? 1 : .55), 0);
    const append = (text: string, ink: number) => {
      const previous = row.parts.at(-1);
      if (previous?.run === run) { previous.text += text; previous.width += ink; }
      else row.parts.push({ run, text, width: ink });
      row.width += ink;
      row.size = Math.max(row.size, runSize(run));
    };
    for (const word of run.text.match(/\n|[^\S\n]+|[\p{Script=Han}]|[^\s\p{Script=Han}]+/gu) ?? []) {
      if (word === '\n') { row.size = Math.max(row.size, runSize(run)); push(); continue; }
      const ink = charWidth(word);
      if (row.width && row.width + ink > width - 8) push();
      if (ink <= width - 8 || word.length <= 1) append(word, ink);
      else for (const char of word) {
        const charInk = charWidth(char);
        if (row.width && row.width + charInk > width - 8) push();
        append(char, charInk);
      }
    }
  }
  push();
  if (metrics && previousFont) metrics.font = previousFont;
  const height = Math.max(24, object.minHeight ?? 0, rows.reduce((sum, item) => sum + (item.size || 16) * 1.28, 7));
  return { rows, height };
}

export const resizeEdges = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;
export type ResizeEdge = typeof resizeEdges[number];
export function resizePageBox(width: number, height: number, edge: ResizeEdge, dx: number, dy: number, proportional: boolean) {
  const horizontal = edge.includes('w') ? -1 : edge.includes('e') ? 1 : 0;
  const vertical = edge.includes('n') ? -1 : edge.includes('s') ? 1 : 0;
  const limit = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
  let nextWidth = limit(width + dx * horizontal, 12, 5000);
  let nextHeight = limit(height + dy * vertical, 1, 10000);
  if (proportional && horizontal && vertical) {
    const x = (nextWidth - width) / width, y = (nextHeight - height) / height;
    const ratio = limit(1 + (Math.abs(x) >= Math.abs(y) ? x : y), Math.max(12 / width, 1 / height),
      Math.min(5000 / width, 10000 / height));
    nextWidth = width * ratio;
    nextHeight = height * ratio;
  }
  return { width: nextWidth, height: nextHeight, x: horizontal < 0 ? width - nextWidth : 0, y: vertical < 0 ? height - nextHeight : 0 };
}

export function drawPageObject(item: PageObject, x: number, y: number, width: number, height: number,
  metrics: Pick<CanvasRenderingContext2D, 'font' | 'measureText'> | null | undefined, editor: boolean) {
  const text = item.kind === 'text' ? layoutPageText(item, width, metrics) : undefined;
  const boxHeight = item.shape?height:text?.height ?? height;
  let shape = '';
  if (text) {
    let baseline = 3;
    for (const row of text.rows) {
      const size = row.size || 16;
      baseline += size;
      let left = item.align === 'center' ? (width - row.width) / 2 :
        item.align === 'right' ? width - row.width - 4 : 4;
      for (const { run, text, width } of row.parts) {
        if(run.background)shape+=`<rect class="text-paper" x="${left}" y="${baseline-runSize(run)}" width="${width}" height="${runSize(run)*1.25}" fill="${run.background}"/>`;
        shape += `<text${run.color?' color="'+run.color+'"':''} xml:space="preserve" x="${left}" y="${baseline}" font-family="${encodeMarkup(run.font ?? 'SimSun')}, serif" font-size="${runSize(run)}" font-weight="${run.bold ? 'bold' : 'normal'}" font-style="${run.italic ? 'italic' : 'normal'}"${run.underline ? ' text-decoration="underline"' : ''}>${encodeMarkup(text)}</text>`;
        left += width;
      }
      baseline += size * .28;
    }
  } else if (item.image) {
    shape = `<image width="${width}" height="${height}" preserveAspectRatio="${item.decoration ? item.fit === 'cover' ? 'xMidYMid slice' : 'xMidYMid meet' : 'none'}" href="${item.image}"/>`;
  }
  if(text&&item.textBackground&&!item.shape)shape=`<rect class="text-paper" width="${width}" height="${boxHeight}" fill="${item.textBackground}"/>`+shape;
  if(item.shape)shape=artwork(item,width,boxHeight)+shape;
  const pass=item.hit==='pass',outline=item.hit==='edge'||(!item.hit||item.hit==='auto')&&item.shape&&(!item.fill||item.fill==='none'||linear(item.shape));
  const hit = editor && !item.decoration ? `<rect class="page-object-hit${outline||pass?' skip-box':''}${item.endPin?' line-box':''}" width="${width}" height="${boxHeight}"/>` : '';
  const handles = editor && !item.decoration ? resizeEdges.filter(edge=>!item.endPin||edge==="nw"||edge==="se").map(edge => {
    const x = edge.includes('w') ? 0 : edge.includes('e') ? width : width / 2;
    const y = edge.includes('n') ? 0 : edge.includes('s') ? boxHeight : boxHeight / 2;
    return `<rect class="page-object-resize" data-page-object-resize="${edge}" x="${x - 3.5}" y="${y - 3.5}" width="7" height="7"/>`;
  }).join('') : '';
  const rotation = item.angle ? ` rotate(${item.angle} ${width / 2} ${boxHeight / 2})` : '';
  const clip = item.kind === 'image' && item.fit === 'cover' ? 'hidden' : 'visible';
  return `<g data-page-object-origin="" transform="translate(${x} ${y})${rotation}">${hit}<svg class="page-object-content${pass?' pass':outline?' edge':''}" overflow="${clip}" width="${width}" height="${boxHeight}" opacity="${item.opacity / 100}">${shape}</svg>${handles}</g>`;
}
