import {nodePath,resolveNodes,type Vertex,type DrawNode} from './path-shapes.js';
export const shapes: Record<string, [
  string,
  string
]> = {
  text: ['T', '文本框'],
  image: ['▧', '图片'],
  line: ['─', '直线'],
  arrow: ['→', '箭头'],
  both: ['↔', '双向箭头'],
  dash: ['┄', '虚线'],
  arc: ['⌒', '弧线'],
  wave: ['∿', '波浪线'],
  rect: ['□', '矩形'],
  round: ['▢', '圆角矩形'],
  oval: ['○', '椭圆'],
  tri: ['△', '三角形'],
  diamond: ['◇', '菱形'],
  left: ['｛', '左花括号'],
  right: ['｝', '右花括号'],
  leftSq: ['[', '左方括号'],
  rightSq: [']', '右方括号'],
  top: ['⊓', '上方括线'],
  bottom: ['⊔', '下方括线'],
  wedge: ['＜', '楔形'],
  polygon: ['⬡', '多边形'],
  star: ['☆', '五角星'],
  cross: ['✚', '十字形'],
  callout: ['▱', '对话框'],
  leader: ['↳', '标注引线'],
  bend: ['⌁', '折线'],
  smooth: ['∿', '平滑曲线'],
    closed: ['⬠', '任意多边形'],
    curve: ['∽', '贝塞尔曲线'],
  double: ['═', '双线'],
  dot: ['┈', '点线'],
  zig: ['⋀', '锯齿线'],
  block: ['⇨', '矩形箭头'],
  ring: ['↻', '环形箭头'],
  arch: ['↷', '弧形箭头'],
  lp: ['(', '左圆括号'],
  rp: [')', '右圆括号'],
  up: ['⏞', '上花括号'],
  down: ['⏟', '下花括号'],
  cap: ['⊢', '封口线'],
  free: ['〰', '自由曲线'],
  custom: ['⟋', '自定义路径']
};
export type Point = {
  x: number;
  y: number;
};
export type Pin = {
  occurrence?:number;
  mode: 'beat' | 'page' | 'attach';
  at: number;
  page: number;
  lane?: string;
  key?: string;
  ref: number;
  own: number;
  path?: number;
  boundary?: string;
  follow?: boolean;
  turn?: boolean;
  hide?: boolean;
  pad?: number;
};
export type Endpoint = Pin & Point;
export interface Graphic {
  shape?: string;
  ink?: string;
  fill?: string;
  weight?: number;
  dash?: string;
  param?: number;
  pitchSize?: number;
  hit?: string;
  startArrow?: boolean;
  endArrow?: boolean;
  pin?: Pin;
  endPin?: Endpoint;
  group?: string;
  ratio?: boolean;
  points?: Point[];
    vertices?:Vertex[];
    closed?:boolean;
}

export function linear(s?: string) { return !!s && ['line', 'arrow', 'both', 'dash', 'arc', 'wave', 'top', 'bottom', 'wedge', 'leader', 'bend', 'smooth','closed','curve', 'double', 'dot', 'zig', 'arch', 'cap', 'up', 'down'].includes(s); }

export function refPoint(w: number, h: number, i: number, s?: string, angle = 0): Point {
  let x = i % 3 - 1, y = Math.floor(i / 3) - 1;
  if (x && y) {
    const k = s === 'oval' ? Math.SQRT1_2 : s === 'diamond' ? .5 : s === 'tri' ? (y < 0 ? 1 / 3 : 1) : s === 'round' ? .9 : 1;
    x *= k;
    y *= k;
  }
  if (s === 'tri' && i !== 4 && !y)
    x *= .5;
  const a = angle * Math.PI / 180;
  return { x: (w + x * w * Math.cos(a) - y * h * Math.sin(a)) / 2, y: (h + x * w * Math.sin(a) + y * h * Math.cos(a)) / 2 };
}

export function sector(w: number, h: number, x: number, y: number, last = -1) {
  const r = Math.min(40, Math.max(15, Math.min(w, h) * .19));
  if (Math.hypot(x, y) < r + (last === 4 ? 3 : 0))
    return 4;
  const a = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  const d = Math.max(15, Math.min(75, Math.atan2(h, w) * 180 / Math.PI));
  const rays = [0, d, 90, 180 - d, 180, 180 + d, 270, 360 - d];
  const diff = (j: number) => Math.abs((a - rays[j] + 540) % 360 - 180);
  const ids = [5, 8, 7, 6, 3, 0, 1, 2], k = ids.indexOf(last);
  const j = rays.map((_, j) => j).sort((a, b) => diff(a) - diff(b))[0];
  return k >= 0 && diff(k) - diff(j) < 6 ? last : ids[j];
}
const color = (c: string | undefined, def: string) => /^#[0-9a-f]{6}$/i.test(c ?? '') ? c : def;

export function artwork(g: Graphic, w: number, h: number,nodes?:DrawNode[]) {
  const s = g.shape;
  if (!s)
    return '';
  const ink = color(g.ink, 'currentColor'), fill = color(g.fill, 'none');
  const n = Math.max(1, Math.min(200, Number(g.param) || 10)), weight = Math.min(24, Math.max(.1, +g.weight! || 1.4));
  const dash = g.dash ?? (s === 'dash' ? 'dash' : s === 'dot' ? 'dot' : 'solid');
  let d = '', extra = '';
  const poly = (pts: number[][]) => pts.map(([x, y], i) => (i ? 'L' : 'M') + x * w + ' ' + y * h).join('') + 'Z';
  const cx = w / 2, cy = h / 2;
  if(nodes||g.vertices){
    const pts=nodes??resolveNodes(g.vertices!,w,h);
    extra='<path d="'+nodePath(g,pts)+'"'+(g.closed||s==='closed'?'':' fill="none"')+'/>';
  }else switch (s) {
    case 'rect':
    case 'round':
      extra = '<rect width="' + w + '" height="' + h + '" rx="' + (s === 'rect' ? 0 : n) + '"/>';
      break;
    case 'oval':
      extra = '<ellipse cx="' + cx + '" cy="' + cy + '" rx="' + cx + '" ry="' + cy + '"/>';
      break;
    case 'tri':
      d = poly([[.5, 0], [1, 1], [0, 1]]);
      break;
    case 'diamond':
      d = poly([[.5, 0], [1, .5], [.5, 1], [0, .5]]);
      break;
    case 'block':
      d = poly([[0, .3], [.6, .3], [.6, 0], [1, .5], [.6, 1], [.6, .7], [0, .7]]);
      break;
    case 'callout':
      d = poly([[0, 0], [1, 0], [1, .8], [.4, .8], [.18, 1], [.22, .8], [0, .8]]);
      break;
    case 'cross':
      d = poly([[0, .35], [.35, .35], [.35, 0], [.65, 0], [.65, .35], [1, .35], [1, .65], [.65, .65], [.65, 1], [.35, 1], [.35, .65], [0, .65]]);
      break;
    case 'star':
    case 'polygon': {
      const count = s === 'star' ? 10 : Math.min(32, Math.max(3, Math.round(g.param || 6)));
      d = poly(Array.from({ length: count }, (_, i) => { const a = 2 * Math.PI * i / count, k = s === 'star' && i % 2 ? .21 : .5; return [.5 + Math.sin(a) * k, .5 - Math.cos(a) * k]; }));
      break;
    }
    case 'left':
    case 'right':
    case 'lp':
    case 'rp':
    case 'leftSq':
    case 'rightSq': {
      const x = s.startsWith('r') ? 0 : w, t = w - x;
      d = 'M' + x + ' 0' + (s.endsWith('Sq') ? 'H' + t + 'V' + h + 'H' + x : s.endsWith('p') ? 'Q' + (2 * t - x) + ' ' + cy + ' ' + x + ' ' + h : 'C' + t + ' 0 ' + x + ' ' + cy + ' ' + t + ' ' + cy + 'C' + x + ' ' + cy + ' ' + t + ' ' + h + ' ' + x + ' ' + h);
      break;
    }
    case 'ring':
      d = 'M' + w + ' ' + cy + 'A' + cx + ' ' + cy + ' 0 1 1 ' + cx + ' 0l-5 -5m5 5l-5 5';
      break;
    case 'free':
    case 'custom':
      d = (g.points ?? []).map((p, i) => (i ? 'L' : 'M') + (+p.x * w) + ' ' + (+p.y * h)).join('');
      break;
    default: {
      const z = Math.hypot(w, h), angle = Math.atan2(h, w) * 180 / Math.PI;
      let line = 'M0 0H' + z;
      switch (s) {
        case 'top':
        case 'bottom':
        case 'cap': {
          const a = s === 'bottom' ? -n : n;
          line = 'M0 ' + a + 'V0H' + z + (s === 'cap' ? '' : 'V' + a);
          break;
        }
        case 'up':
        case 'down': {
          const a = s === 'up' ? -n : n;
          line = 'M0 0C0 ' + a + ' ' + z / 2 + ' 0 ' + z / 2 + ' ' + a + 'C' + z / 2 + ' 0 ' + z + ' ' + a + ' ' + z + ' 0';
          break;
        }
        case 'double':
          line += 'M0 4H' + z;
          break;
        case 'wave':
        case 'zig': {
          const count = Math.min(800, Math.max(2, Math.round(z / (g.pitchSize || 6)))), a = z / count;
          line = 'M0 0' + Array.from({ length: count }, (_, i) => (s === 'wave' ? 'q' : 'l') + a / 2 + ' ' + ((i % 2 ? 1 : -1) * n / 2) + (s === 'wave' ? ' ' + a + ' 0' : 'l' + a / 2 + ' ' + ((i % 2 ? -1 : 1) * n / 2))).join('');
          break;
        }
        case 'closed':
                line='M0 0L'+z/3+' -8L'+z+' 0L'+z*.6+' 5Z';
                break;
            case 'smooth':
            case 'curve':
          line = 'M0 0C' + z / 3 + ' ' + (-n * 2) + ' ' + 2 * z / 3 + ' ' + (n * 2) + ' ' + z + ' 0';
          break;
        case 'arc':
        case 'arch':
          line = 'M0 0Q' + z / 2 + ' ' + (-2 * n) + ' ' + z + ' 0';
          break;
        case 'wedge':
          line = 'M' + z + ' ' + (-n / 2) + 'L0 0L' + z + ' ' + n / 2;
          break;
        case 'bend':
        case 'leader':
          line = 'M0 0L' + z / 2 + ' ' + (-n) + 'L' + z + ' 0';
          break;
      }
      if (g.startArrow ?? s === 'both')
        line += 'M7 -4L0 0L7 4';
      if (g.endArrow ?? ['arrow', 'arch', 'leader', 'both'].includes(s))
        line += 'M' + (z - 7) + ' -4L' + z + ' 0l-7 4';
      extra = '<g transform="rotate(' + angle + ')"><path d="' + line + '" fill="none"/></g>';
    }
  }
  return '<g class="graphic" stroke="' + ink + '" stroke-linejoin="round" stroke-linecap="round" stroke-width="' + weight + '" fill="' + fill + '"' + (dash === 'dash' ? ' stroke-dasharray="6 4"' : dash === 'dot' ? ' stroke-dasharray="1 4"' : '') + '>' + extra + (d ? '<path d="' + d + '"/>' : '') + '</g>';
}
