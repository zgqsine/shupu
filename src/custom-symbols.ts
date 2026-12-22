type ShapeKind = 'path' | 'rect' | 'circle' | 'ellipse' | 'line' | 'polyline' | 'polygon' | 'image';
type Shape = { kind: ShapeKind; attrs: Record<string, string> };
export const POINT_ANCHORS = ['note', 'beat', 'barline'] as const;
export type PointAnchor = typeof POINT_ANCHORS[number];
export type SymbolAnchor = PointAnchor | 'line';
// Built-in marks share attachment, clipboard and appearance handling with vector symbols.
export const techniques = [
  ['ottava','8va','高八度移位','line'],['bassa','8vb','低八度移位','line'],
  ['double-up','con 8va','高八度重复','line'],['double-down','con 8vb','低八度重复','line'],
  ['roll-up','↑','顺琶音','chord'],['roll-down','↓','逆琶音','chord'],
  ['marcato','∧','倍重音','attack'],
  ['scoop','⤴','上滑入','slide'],['fall','⤵','下滑出','slide'],
  ['up-bow','∨','上弓','tech'],['down-bow','⊓','下弓','tech'],
  ['harmonic','○','泛音','tech'],['pizz','pizz.','拨弦','tech'],['arco','arco','恢复弓奏','tech'],
  ['solo','Solo','独奏','tech'],['tutti','Tutti','齐奏','tech'],['div','div.','分奏','tech'],['unis','unis.','齐奏同度','tech'],
  ...Array.from({length:6},(_,i)=>['finger-'+i,String(i),i?'指法 '+i:'空弦','tech'])
];
export const builtinSymbols = new Map<string, SymbolDefinition>(techniques.map(([id,text,name,type])=>
  [id,{technique:id,text,name,search:id,size:type==='tech'?12:14,side:id==='bassa'||id==='double-down'?'below':'above',
     align:'center',anchor:type==='line'?'line':'note'}]));
export interface SymbolDefinition {
  technique?:string;
  name: string; search: string; size: number; side: 'above' | 'below';
  align: 'left' | 'center' | 'right'; text?: string; vector?: { box: [number, number, number, number]; shapes: Shape[] };
  anchor?: SymbolAnchor;
  anchors?: PointAnchor[];
  lineMode?: 'start' | 'repeat' | 'stretch';
  description?: string;
}
export interface CustomMark extends SymbolDefinition { id: string; source?: 'folk' | 'custom' }
export function symbolAnchors(definition: SymbolDefinition): readonly SymbolAnchor[] {
  return definition.anchors ?? [definition.anchor ?? 'note'];
}
const geometry: Record<ShapeKind, string[]> = {
  path: ['d'], rect: ['x', 'y', 'width', 'height', 'rx', 'ry'], circle: ['cx', 'cy', 'r'],
  ellipse: ['cx', 'cy', 'rx', 'ry'], line: ['x1', 'y1', 'x2', 'y2'],
  polyline: ['points'], polygon: ['points'], image: ['x', 'y', 'width', 'height', 'href']
};
const style = ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'fill-rule', 'opacity'];
const allowedText = (value: unknown, limit: number) => typeof value === 'string' && value.length <= limit;
function embeddedPng(value: string) {
  const prefix = 'data:image/png;base64,';
  if (!value.startsWith(prefix) || value.length > 175_000 || !/^[a-z0-9+/]+={0,2}$/i.test(value.slice(prefix.length))) return false;
  const payload = value.slice(prefix.length);
  if (payload.length % 4 || payload.length < 44) return false;
  const header = atob(payload.slice(0, 32));
  if (!header.startsWith('\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR')) return false;
  const dimension = (offset: number) => [...header.slice(offset, offset + 4)].reduce((size, byte) => size * 256 + byte.charCodeAt(0), 0);
  const width = dimension(16), height = dimension(20);
  return width > 0 && height > 0 && width * height <= 4_194_304;
}
function attribute(name: string, value: unknown) {
  if (name === 'href') return typeof value === 'string' && embeddedPng(value);
  if (typeof value !== 'string' || !value || value.length > 16000) return false;
  if (name === 'd') return /^[MmZzLlHhVvCcSsQqTtAaEe0-9+.,\s-]+$/.test(value);
  if (name === 'points') return /^[0-9+.eE,\s-]+$/.test(value);
  if (name === 'transform') return /^(?:(?:matrix|translate|scale|rotate|skewX|skewY)\([0-9+.eE,\s-]+\)\s*)+$/.test(value);
  if (name === 'fill' || name === 'stroke') return /^(?:none|currentColor|#[a-f0-9]{3,8}|[a-z]{3,24})$/i.test(value);
  if (name === 'stroke-linecap') return ['butt', 'round', 'square'].includes(value);
  if (name === 'stroke-linejoin') return ['miter', 'round', 'bevel'].includes(value);
  if (name === 'fill-rule') return value === 'evenodd' || value === 'nonzero';
  return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value) && Number.isFinite(Number(value));
}
function validShape(shape: Shape) {
  return shape && Object.hasOwn(geometry, shape.kind) && shape.attrs && typeof shape.attrs === 'object' &&
    (shape.kind !== 'image' || !!shape.attrs.href && Number(shape.attrs.width) > 0 && Number(shape.attrs.height) > 0) &&
    Object.entries(shape.attrs).every(([name, value]) => [...geometry[shape.kind], ...style, 'transform'].includes(name) && attribute(name, value));
}
export function validDefinition(definition: SymbolDefinition) {
  return !!definition && (definition.technique===undefined || builtinSymbols.has(definition.technique)) && allowedText(definition.name, 80) && !!definition.name.trim() && allowedText(definition.search, 150) &&
    Number.isFinite(definition.size) && definition.size >= 6 && definition.size <= 72 &&
    ['above', 'below'].includes(definition.side) && ['left', 'center', 'right'].includes(definition.align) &&
    (definition.anchor === undefined || ['note', 'beat', 'barline', 'line'].includes(definition.anchor)) &&
    (definition.anchors === undefined || Array.isArray(definition.anchors) && definition.anchors.length > 0 &&
      definition.anchors.every(anchor => POINT_ANCHORS.includes(anchor)) &&
      new Set(definition.anchors).size === definition.anchors.length &&
      (definition.anchor === undefined || definition.anchor !== 'line' && definition.anchors.includes(definition.anchor))) &&
    (definition.lineMode === undefined || ['start', 'repeat', 'stretch'].includes(definition.lineMode)) &&
    (definition.description === undefined || allowedText(definition.description, 400)) &&
    (definition.vector ? definition.text === undefined && Array.isArray(definition.vector.box) && definition.vector.box.length === 4 &&
      definition.vector.box.every(value => Number.isFinite(value) && Math.abs(value) <= 100_000) &&
      definition.vector.box[2] > 0 && definition.vector.box[3] > 0 && Array.isArray(definition.vector.shapes) &&
      definition.vector.shapes.length > 0 && definition.vector.shapes.length <= 128 && definition.vector.shapes.every(validShape) :
      allowedText(definition.text, 80) && !!definition.text?.trim());
}
const escape = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char]!);

export function readSymbolSvg(source: string): NonNullable<SymbolDefinition['vector']> {
  if (source.length > 250_000) throw Error('SVG 文件过大。');
  // Drop the exporter’s standard declaration before parsing. SVG graphics do not need the external DTD.
  source = source.replace(/<!DOCTYPE\s+svg\s+PUBLIC\s+["']-\/\/W3C\/\/DTD SVG 1\.[01]\/\/EN["']\s+["']https?:\/\/www\.w3\.org\/Graphics\/SVG\/1\.[01]\/DTD\/svg(?:10|11)\.dtd["']\s*>/i, '');
  if (/<!DOCTYPE|<!ENTITY/i.test(source)) throw Error('SVG 含有不支持的文档声明。');
  const root = new DOMParser().parseFromString(source, 'image/svg+xml').documentElement;
  if (root.localName !== 'svg' || root.namespaceURI !== 'http://www.w3.org/2000/svg' || root.querySelector('parsererror')) throw Error('请选择有效的 SVG。');
  const size = (attr: string) => Number.parseFloat(root.getAttribute(attr) ?? '');
  const box = (root.getAttribute('viewBox')?.trim().split(/[\s,]+/g).map(Number) ?? [0, 0, size('width'), size('height')]) as [number, number, number, number];
  const shapes: Shape[] = [];
  const visit = (node: Element, inherited: Record<string, string>, prior: string) => {
    const kind = node.localName;
    if (['title', 'desc', 'metadata'].includes(kind)) return;
    if (!['svg', 'g'].includes(kind) && !Object.hasOwn(geometry, kind))
      throw Error('SVG 请转换为路径或基本图形。文字、蒙版和滤镜暂不支持。');
    const attrs = { ...inherited };
    for (const name of [...style, ...(geometry[kind as ShapeKind] ?? [])]) {
      const raw = name === 'href' ? node.getAttribute('href') ?? node.getAttributeNS('http://www.w3.org/1999/xlink', 'href') : node.getAttribute(name);
      const value = name === 'href' ? raw?.replace(/\s+/g, '') ?? null : raw;
      if (value !== null) {
        if (name === 'href' && !embeddedPng(value)) throw Error('图片须为内嵌的 PNG，且尺寸在支持范围内。');
        if (!attribute(name, value)) throw Error('SVG 含有不支持的图形属性。');
        attrs[name] = value;
      }
    }
    for (const part of (node.getAttribute('style') ?? '').split(';')) {
      const index = part.indexOf(':');
      if (index < 0) continue;
      const name = part.slice(0, index).trim(), value = part.slice(index + 1).trim();
      if (style.includes(name) && attribute(name, value)) attrs[name] = value;
    }
    const local = node.getAttribute('transform');
    if (local && !attribute('transform', local)) throw Error('SVG 含有不支持的变换。');
    const transform = [prior, local].filter(Boolean).join(' ');
    if (kind === 'svg' || kind === 'g') {
      if (node !== root && kind === 'svg') throw Error('不支持嵌套的 SVG。');
      for (const child of node.children) visit(child, attrs, transform);
    } else {
      if (transform) attrs.transform = transform;
      shapes.push({ kind: kind as ShapeKind, attrs });
      if (shapes.length > 128) throw Error('单个符号最多支持 128 个图形。');
    }
  };
  visit(root, {}, '');
  const vector = { box, shapes };
  if (!validDefinition({ name: 'SVG', search: '', size: 14, side: 'above', align: 'center', vector }))
    throw Error('SVG 缺少有效的尺寸或图形。');
  return vector;
}

export function symbolWidth(definition: SymbolDefinition) {
  return definition.vector ? Math.min(160, definition.size * definition.vector.box[2] / definition.vector.box[3]) :
    Math.max(definition.size * .6, definition.size * (definition.text?.length ?? 1) * .9);
}

export function symbolDrawing(definition: SymbolDefinition, x: number, y: number) {
  if (!definition.vector) return `<text x="${x}" y="${y + definition.size * .83}" font-size="${definition.size}">${escape(definition.text ?? '')}</text>`;
  return `<svg x="${x}" y="${y}" width="${symbolWidth(definition)}" height="${definition.size}" viewBox="${definition.vector.box.join(' ')}" fill="currentColor">` +
    definition.vector.shapes.map(shape => '<' + shape.kind + Object.entries(shape.attrs)
      .map(([name, value]) => ' ' + name + '="' + escape(value) + '"').join('') + '/>').join('') + '</svg>';
}
const vectorSymbol = (name: string, search: string, ...shapes: Shape[]): SymbolDefinition =>
  ({ name, search, size: 15, side: 'above', align: 'center', vector: { box: [0, 0, 20, 20], shapes } });
const stroke = { fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
const linePath = (d: string, transform?: string): Shape =>
  ({ kind: 'path', attrs: { ...stroke, d, ...(transform ? { transform } : {}) } });
const ring = (r: string): Shape => ({ kind: 'circle', attrs: { ...stroke, cx: '10', cy: '10', r } });
const straight = 'M4 16 L16 4 M10 4 H16 V10';
const curved = 'M4 16 C4 11 9 14 9 10 S15 9 16 4 M10.5 6 L16 4 L17 9.5';
const leaves = (count: number): Shape[] => Array.from({ length: count }, (_, i) => ({
  kind: 'path', attrs: { d: 'M10 9 Q6 5 10 1 Q14 5 10 9 Z', transform: 'rotate(' + i * 360 / count + ' 10 10)' }
}));
export const traditionalSymbols = [
  vectorSymbol('上行刮奏（箭头）', '古筝 刮弦 滑奏 向上', linePath(straight)),
  vectorSymbol('下行刮奏（箭头）', '古筝 刮弦 滑奏 向下', linePath(straight, 'translate(0 20) scale(1 -1)')),
  vectorSymbol('上行刮奏（波线）', '古筝 刮弦 滑奏 向上', linePath(curved)),
  vectorSymbol('下行刮奏（波线）', '古筝 刮弦 滑奏 向下', linePath(curved, 'translate(0 20) scale(1 -1)')),
  vectorSymbol('泛音', '古筝 琵琶 中阮 空心圆', ring('4')),
  vectorSymbol('三指轮指', '中阮 轮指 三叶', ...leaves(3)),
  vectorSymbol('四指轮指', '中阮 轮指 四叶', ...leaves(4)),
  vectorSymbol('关副管', '葫芦丝 副管', ring('8'), linePath('M5.5 10 H14.5 M11 6.5 L14.5 10 L11 13.5'))
];
