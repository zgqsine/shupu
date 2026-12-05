type ShapeKind = 'path' | 'rect' | 'circle' | 'ellipse' | 'line' | 'polyline' | 'polygon';
type Shape = { kind: ShapeKind; attrs: Record<string, string> };
export interface SymbolDefinition {
  name: string; search: string; size: number; side: 'above' | 'below';
  align: 'left' | 'center' | 'right'; text?: string; vector?: { box: [number, number, number, number]; shapes: Shape[] };
}
export interface CustomMark extends SymbolDefinition { id: string }
const geometry: Record<ShapeKind, string[]> = {
  path: ['d'], rect: ['x', 'y', 'width', 'height', 'rx', 'ry'], circle: ['cx', 'cy', 'r'],
  ellipse: ['cx', 'cy', 'rx', 'ry'], line: ['x1', 'y1', 'x2', 'y2'],
  polyline: ['points'], polygon: ['points']
};
const style = ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'fill-rule', 'opacity'];
const allowedText = (value: unknown, limit: number) => typeof value === 'string' && value.length <= limit;
function attribute(name: string, value: unknown) {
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
    Object.entries(shape.attrs).every(([name, value]) => [...geometry[shape.kind], ...style, 'transform'].includes(name) && attribute(name, value));
}
export function validDefinition(definition: SymbolDefinition) {
  return !!definition && allowedText(definition.name, 80) && !!definition.name.trim() && allowedText(definition.search, 150) &&
    Number.isFinite(definition.size) && definition.size >= 6 && definition.size <= 72 &&
    ['above', 'below'].includes(definition.side) && ['left', 'center', 'right'].includes(definition.align) &&
    (definition.vector ? definition.text === undefined && Array.isArray(definition.vector.box) && definition.vector.box.length === 4 &&
      definition.vector.box.every(value => Number.isFinite(value) && Math.abs(value) <= 100_000) &&
      definition.vector.box[2] > 0 && definition.vector.box[3] > 0 && Array.isArray(definition.vector.shapes) &&
      definition.vector.shapes.length > 0 && definition.vector.shapes.length <= 128 && definition.vector.shapes.every(validShape) :
      allowedText(definition.text, 80) && !!definition.text?.trim());
}
const escape = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char]!);

export function readSymbolSvg(source: string): NonNullable<SymbolDefinition['vector']> {
  if (source.length > 250_000 || /<!DOCTYPE/i.test(source)) throw Error('SVG 太大，或含有不支持的文档声明。');
  const root = new DOMParser().parseFromString(source, 'image/svg+xml').documentElement;
  if (root.localName !== 'svg' || root.namespaceURI !== 'http://www.w3.org/2000/svg' || root.querySelector('parsererror')) throw Error('请选择有效的 SVG。');
  const size = (attr: string) => Number.parseFloat(root.getAttribute(attr) ?? '');
  const box = (root.getAttribute('viewBox')?.trim().split(/[\s,]+/g).map(Number) ?? [0, 0, size('width'), size('height')]) as [number, number, number, number];
  const shapes: Shape[] = [];
  const visit = (node: Element, inherited: Record<string, string>, prior: string) => {
    const kind = node.localName;
    if (['title', 'desc', 'metadata'].includes(kind)) return;
    if (!['svg', 'g'].includes(kind) && !Object.hasOwn(geometry, kind))
      throw Error('SVG 请转换为路径或基本图形。文字、图片、蒙版和滤镜暂不支持。');
    const attrs = { ...inherited };
    for (const name of [...style, ...(geometry[kind as ShapeKind] ?? [])]) {
      const value = node.getAttribute(name);
      if (value !== null) {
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
