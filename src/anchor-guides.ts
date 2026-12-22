import { appearanceKey, type ElementSelection } from './elements.js';
import type { notation } from './notation.js';
import { endingRange, tickEnd, type Score, type TimeMark } from './score.js';

export type DisplayedObject = { node: SVGGElement; pick: ElementSelection; lane?: string; at?: number; system: Element | null; page: string | undefined };
type GuidePoint = { x: number; y: number };
type GuideStyle = 'note' | 'beat' | 'barline' | 'span' | 'full' | 'half' | 'dynamic';
type GuideEnd = 'circle' | 'diamond' | 'square' | 'continuation' | 'horizontal' | 'vertical';
type GuideBox = { left: number; right: number; top: number; bottom: number; x: number };

type GuideContext = {
  score: Score;
  prepared: ReturnType<typeof notation>;
  layoutMarks: boolean;
  rhythmChoice: (pick: ElementSelection) => {mode?: string} | undefined;
  timeMarkEnd: (mark: TimeMark) => number | undefined;
};

// Separate geometry reads from writes. One path per style per system is enough
// for every straight segment, dash and endpoint of that style.
class GuideLayer {
  private readonly paths = new Map<string, string[]>();
  constructor(private readonly content: SVGGElement) {}
  add(style: string, d: string) {
    const parts = this.paths.get(style) ?? [];
    parts.push(d);
    this.paths.set(style, parts);
  }
  commit() {
    const group = document.createElementNS(this.content.namespaceURI, 'g');
    group.setAttribute('class', 'anchor-guides');
    group.setAttribute('aria-hidden', 'true');
    for (const [style, parts] of this.paths) {
      const node = document.createElementNS(this.content.namespaceURI, 'path');
      node.setAttribute('class', style);
      node.setAttribute('d', parts.join(' '));
      group.append(node);
    }
    this.content.append(group);
    return group;
  }
}

export function guideViewport(desk: HTMLElement, objects: DisplayedObject[], picks: ElementSelection[], context: GuideContext) {
  const selected = new Set(picks.map(appearanceKey));
  const bySystem = new Map<Element, DisplayedObject[]>();
  const selectedTime = new Set<string>();
  const selectedBars = new Set<number | undefined>();
  if (selected.size) for (const item of objects) {
    if (!item.system || item.node.classList.contains('score-invisible')) continue;
    const list = bySystem.get(item.system) ?? [];
    list.push(item);
    bySystem.set(item.system, list);
    const kind = item.pick.kind;
    if ((kind === 'pitch' || kind === 'extension' || kind === 'barline') && selected.has(appearanceKey(item.pick))) {
      if (kind === 'barline') selectedBars.add(item.at);
      else selectedTime.add(JSON.stringify([item.lane, item.at]));
    }
  }

  // Selection includes off-screen anchors. Only the drawing is windowed.
  const painted = new Map<Element, Element | undefined>();
  return () => {
    const view = desk.getBoundingClientRect();
    const rows: DisplayedObject[] = [], expired: Element[] = [];
    for (const [root, items] of bySystem) {
      const box = root.getBoundingClientRect();
      if (box.bottom < view.top - 100 || box.top > view.bottom + 100 ||
          box.right < view.left - 100 || box.left > view.right + 100) {
        const group = painted.get(root);
        if (group) expired.push(group);
        painted.delete(root);
      } else if (!painted.has(root)) {
        for (const item of items) rows.push(item);
        painted.set(root, undefined);
      }
    }
    if (rows.length) draw(rows, selected, selectedTime, selectedBars, painted, context);
    for (const group of expired) group.remove();
  };
}

function draw(rows: DisplayedObject[], selected: Set<string>, selectedTime: Set<string>,
  selectedBars: Set<number | undefined>, painted: Map<Element, Element | undefined>,
  { score, prepared, layoutMarks, rhythmChoice, timeMarkEnd }: GuideContext) {
  const systems = new Map<Element, {
    group: GuideLayer; screen: DOMMatrix; at: number; end: number; columns: [number, number][]; boundaries: Map<number, number>;
  }>();
  const columns = new Map<Element, Map<number, DisplayedObject[]>>();
  const dynamicGroups = new Map<string, DisplayedObject[]>();
  const graceNodes = new Map<string, DisplayedObject>();
  for (const item of rows) {
    if (item.pick.kind === 'grace') graceNodes.set(appearanceKey(item.pick), item);
    const root = item.system!;
    const dynamic = item.node.querySelector<SVGElement>('[data-dynamic-group]')?.dataset.dynamicGroup;
    if (dynamic) {
      const list = dynamicGroups.get(dynamic) ?? [];
      list.push(item);
      dynamicGroups.set(dynamic, list);
    }
    if (item.at === undefined || item.pick.kind !== 'pitch' && item.pick.kind !== 'extension') continue;
    const times = columns.get(root) ?? new Map<number, DisplayedObject[]>();
    const list = times.get(item.at) ?? [];
    list.push(item);
    times.set(item.at, list);
    columns.set(root, times);
  }
  for (const root of columns.keys()) {
    const barRange = { first: Number(root.getAttribute('data-system-first')), last: Number(root.getAttribute('data-system-last')) };
    const playhead = root.querySelector<SVGLineElement>('[data-play-anchors]');
    const content = playhead?.parentElement as unknown as SVGGElement | undefined;
    const screen = content?.getScreenCTM()?.inverse();
    const anchors = JSON.parse(playhead?.dataset.guideColumns ?? playhead?.dataset.playAnchors ?? '[]') as [number, number][];
    if (!prepared.measures[barRange.first] || !prepared.measures[barRange.last] || !content || !screen || !anchors.length) continue;
    const group = new GuideLayer(content);
    systems.set(root, { group, screen, at: prepared.measures[barRange.first].start,
      end: prepared.measures[barRange.last].end, columns: anchors,
      boundaries: new Map(JSON.parse(playhead?.dataset.guideBoundaries ?? '[]')) });
  }
  const boxCache = new Map<DisplayedObject, GuideBox>();
  const rhythmBox = (item: DisplayedObject) => {
    const saved = boxCache.get(item);
    if (saved) return saved;
    const digit = item.node.querySelector<SVGGraphicsElement>('.digit, .extension');
    const center = (digit ?? item.node).getBoundingClientRect();
    const ink = item.pick.kind === 'extension' ? center : item.node.getBoundingClientRect();
    const beamBottom = item.node.dataset.guideBottom;
    const beamY = beamBottom === undefined ? -Infinity :
      new DOMPoint(0, Number(beamBottom)).matrixTransform(item.node.getScreenCTM()!).y;
    const box = { x: (center.left + center.right) / 2, left: ink.left - 1, right: ink.right + 1,
      top: ink.top - 1, bottom: Math.max(ink.bottom + 1, beamY) };
    boxCache.set(item, box);
    return box;
  };
  const union = (items: DisplayedObject[]): GuideBox | undefined => {
    if (!items.length) return;
    const boxes = items.map(rhythmBox);
    return { x: boxes[0].x, left: Math.min(...boxes.map(box => box.left)), right: Math.max(...boxes.map(box => box.right)),
      top: Math.min(...boxes.map(box => box.top)), bottom: Math.max(...boxes.map(box => box.bottom)) };
  };
  // Keep the strokes out of the ink of every rhythmic column, including octave dots and beams.
  const exclusionCache = new Map<Element, GuideBox[]>();
  function exclusions(root: Element) {
    let boxes = exclusionCache.get(root);
    if (!boxes) {
      boxes = [...(columns.get(root)?.values() ?? [])].flatMap(items => {
        const lanes = [...new Set(items.map(item => item.lane))];
        return lanes.flatMap(lane => union(items.filter(item => item.lane === lane)) ?? []);
      });
      exclusionCache.set(root, boxes);
    }
    return boxes;
  }
  const drawn = new Set<string>(), endpoints = new Set<string>();
  const gap = 3.5;
  const port = (box: GuideBox, above: boolean): GuidePoint => ({ x: box.x, y: above ? box.top - gap : box.bottom + gap });
  function path(root: Element, points: GuidePoint[], style: GuideStyle, endpoint = false, closed = false) {
    const system = systems.get(root);
    if (!system || !points.length) return;
    const local = points.map(point => new DOMPoint(point.x, point.y).matrixTransform(system.screen));
    system.group.add('guide-' + style + (['note', 'beat', 'barline', 'span'].includes(style) ? ' guide-anchor' : '') + (endpoint ? ' guide-endpoint' : ''),
      local.map((point, index) => (index ? 'L' : 'M') + point.x + ' ' + point.y).join('') + (closed ? 'Z' : ''));
  }
  function marker(root: Element, point: GuidePoint, style: GuideStyle, shape: GuideEnd) {
    const key = [style, shape, Math.round(point.x * 4), Math.round(point.y * 4)].join(':');
    const system = systems.get(root);
    const id = root.getAttribute('data-system-first') + ':' + key;
    if (!system || endpoints.has(id)) return;
    endpoints.add(id);
    const { x, y } = point, r = 2.8;
    if (shape === 'circle') {
      const center = new DOMPoint(x, y).matrixTransform(system.screen);
      const rx = Math.hypot(system.screen.a, system.screen.b) * r;
      const ry = Math.hypot(system.screen.c, system.screen.d) * r;
      system.group.add('guide-' + style + ' guide-anchor guide-endpoint',
        'M' + (center.x - rx) + ' ' + center.y + 'a' + rx + ' ' + ry + ' 0 1 0 ' + (2 * rx) + ' 0a' + rx + ' ' + ry + ' 0 1 0 ' + (-2 * rx) + ' 0');
    } else if (shape === 'diamond') {
      path(root, [{ x, y: y - r }, { x: x + r, y }, { x, y: y + r }, { x: x - r, y }], style, true, true);
    } else if (shape === 'square') {
      path(root, [{ x: x - r, y: y - r }, { x: x + r, y: y - r }, { x: x + r, y: y + r }, { x: x - r, y: y + r }], style, true, true);
    } else if (shape === 'continuation') {
      for (const dx of [-2, 2]) path(root, [{ x: x + dx, y: y - 3.5 }, { x: x + dx, y: y + 3.5 }], style, true);
    } else {
      const horizontal = shape === 'horizontal';
      path(root, [{ x: x - (horizontal ? 3.5 : 0), y: y - (horizontal ? 0 : 3.5) },
        { x: x + (horizontal ? 3.5 : 0), y: y + (horizontal ? 0 : 3.5) }], style, true);
    }
  }
  function connect(root: Element, points: GuidePoint[], style: GuideStyle, key: string,
    start?: GuideEnd, end?: GuideEnd) {
    if (drawn.has(key)) return;
    drawn.add(key);
    for (let index = 1; index < points.length; index++) {
      const a = points[index - 1], b = points[index], dx = b.x - a.x, dy = b.y - a.y;
      if (Math.hypot(dx, dy) < .5) continue;
      let visible: [number, number][] = [[0, 1]];
      for (const box of exclusions(root)) {
        let from = 0, to = 1;
        for (const [origin, delta, low, high] of [[a.x, dx, box.left - 1, box.right + 1], [a.y, dy, box.top - 1, box.bottom + 1]]) {
          if (Math.abs(delta) < 1e-6) {
            if (origin < low || origin > high) { from = 1; to = 0; break; }
          } else {
            const limits = [(low - origin) / delta, (high - origin) / delta].sort((x, y) => x - y);
            from = Math.max(from, limits[0]);
            to = Math.min(to, limits[1]);
          }
        }
        if (from >= to) continue;
        visible = visible.flatMap(([left, right]) => from >= right || to <= left ? [[left, right]] :
          [[left, Math.min(right, from)], [Math.max(left, to), right]].filter(([l, r]) => r - l > .001) as [number, number][]);
      }
      for (const [left, right] of visible) path(root, [{ x: a.x + dx * left, y: a.y + dy * left },
        { x: a.x + dx * right, y: a.y + dy * right }], style);
    }
    if (start) marker(root, points[0], style, start);
    if (end) marker(root, points.at(-1)!, style, end);
  }
  function columnConnection(root: Element, a: GuideBox, b: GuideBox, style: GuideStyle, key: string) {
    const from = port(a, false), to = port(b, true);
    if (to.y <= from.y) return;
    const middle = (from.y + to.y) / 2;
    const points = Math.abs(from.x - to.x) < .5 ? [from, to] :
      [from, { x: from.x, y: middle }, { x: to.x, y: middle }, to];
    connect(root, points, style, key, 'horizontal', 'horizontal');
  }
  for (const [root, times] of columns) {
    if (!systems.has(root)) continue;
    for (const [at, aligned] of times) {
      if (!aligned.some(item => selected.has(appearanceKey(item.pick)))) continue;
      const groups = [...new Set(aligned.map(item => item.lane))].flatMap(lane => {
        const items = aligned.filter(item => item.lane === lane);
        const mode = rhythmChoice(items[0].pick)?.mode;
        return mode && mode !== 'none' ? [{ box: union(items)!, mode, lane }] : [];
      }).sort((a, b) => a.box.top - b.box.top);
      const prefix = 'column:' + root.getAttribute('data-system-first') + ':' + at + ':';
      for (let i = 1; i < groups.length; i++) {
        const a = groups[i - 1], b = groups[i];
        const style = a.mode === 'full' && b.mode === 'full' ? 'full' : 'half';
        columnConnection(root, a.box, b.box, style, prefix + a.lane + ':' + b.lane);
      }
    }
  }
  for (const [id, items] of dynamicGroups) {
    if (!items.some(item => selected.has(appearanceKey(item.pick)))) continue;
    const root = items[0].system!;
    if (!systems.has(root)) continue;
    const boxes = items.map(item => item.node.getBoundingClientRect()).sort((a, b) => a.left - b.left);
    for (let i = 1; i < boxes.length; i++) {
      const a = boxes[i - 1], b = boxes[i];
      const from = { x: a.right + gap, y: a.top + a.height / 2 }, to = { x: b.left - gap, y: b.top + b.height / 2 };
      if (to.x <= from.x) continue;
      const middle = (from.x + to.x) / 2;
      connect(root, Math.abs(from.y - to.y) < .5 ? [from, to] :
        [from, { x: middle, y: from.y }, { x: middle, y: to.y }, to], 'dynamic', 'dynamic:' + id + ':' + i, 'vertical', 'vertical');
    }
  }
  function beatPoint(root: Element, lane: string | undefined, at: number, above?: boolean, barline = false): GuidePoint {
    const system = systems.get(root)!;
    const time = Math.min(system.end, Math.max(system.at, at));
    const row = lane ? root.querySelector<SVGGElement>('.voice-row[data-lane="' + CSS.escape(lane) + '"]') : root.querySelector<SVGGElement>('.voice-row');
    const exact = new Map<number, number>(JSON.parse(row?.dataset.guideColumns ?? '[]')).get(time);
    const next = system.columns.findIndex(([beat]) => beat > time);
    const [t0, x0] = system.columns[Math.max(0, next - 1)];
    const beatX = next < 0 ? system.columns.at(-1)![1] : next === 0 ? system.columns[0][1] :
      x0 + (system.columns[next][1] - x0) * (time - t0) / (system.columns[next][0] - t0);
    const x = barline || at !== time ? system.boundaries.get(time) ?? beatX : exact ?? beatX;
    const bands: [number, number, number][] = JSON.parse(row?.dataset.guideBands ?? '[]');
    const band = bands.find(([start, end]) => time >= start && time < end) ?? bands.at(-1);
    const matrix = row?.getScreenCTM() ?? system.screen.inverse();
    const center = new DOMPoint(x, band?.[2] ?? 0).matrixTransform(matrix);
    return { x: center.x, y: center.y + (above === undefined ? 0 : above ? -1 : 1) * (10 * Math.hypot(matrix.c, matrix.d) + gap) };
  }
  for (const item of rows) {
    const { pick, at, lane } = item;
    const root = item.system!, system = systems.get(root);
    if (at === undefined || !system || ['page-object', 'pitch', 'extension', 'barline', 'lane-name', 'divisi-brace', 'header', 'staff-guide', 'staff-bracket'].includes(pick.kind)) continue;
    const key = appearanceKey(pick);
    if (pick.kind === 'layout-gap') {
      if (!layoutMarks) continue;
      const constraint = score.layoutGaps?.find(gap => gap.id === pick.id);
      const guide = item.node.querySelector<SVGGElement>('[data-gap-points]');
      const transform = guide?.getScreenCTM();
      if (!constraint || !guide || !transform) continue;
      const points = guide.dataset.gapPoints!.split(',').map(Number);
      const matches = (voice: string | undefined, time: number) => selectedTime.has(JSON.stringify([voice,time]));
      const related = constraint.axis === 'voice' ? matches(constraint.upper,at) || matches(constraint.lower,at) :
        constraint.axis === 'horizontal' && [constraint.from,constraint.to].some(anchor =>
          anchor.kind === 'bar' ? selectedBars.has(anchor.at) : matches(anchor.lane ?? constraint.lane,anchor.at));
      if (selected.has(key) || related) {
        const map = (i: number) => new DOMPoint(points[i],points[i+1]).matrixTransform(transform);
        connect(root,[map(0),map(2)],'span',key,'diamond','square');
      }
      continue;
    }
    if (pick.kind === 'grace-line' || pick.kind === 'grace-attach' || pick.kind === 'rhythm-detail' && pick.side) {
      const side = pick.side!;
      const group = score.notes.find(note => note.id === pick.id)?.grace?.[side];
      const link = pick.kind === 'grace-line' ? group?.links?.find(link => link.id === pick.link) : undefined;
      const event = pick.kind === 'rhythm-detail' ? pick.note : side === 'before' ? group?.notes.at(-1)?.id : group?.notes[0]?.id;
      const lookup = (note: string, index: number) => graceNodes.get(appearanceKey({kind:'grace',id:pick.id,side,note,index}));
      const ends = link ? [lookup(link.from,link.fromPitch),lookup(link.to,link.toPitch)] : [event ? lookup(event,0) : undefined];
      if (pick.kind === 'grace-attach') {
        const host = columns.get(root)?.get(at)?.find(c => c.pick.kind === 'pitch' && c.pick.id === pick.id);
        if (side === 'before') ends.push(host); else ends.unshift(host);
      }
      if (!selected.has(key) && !ends.some(e => e && selected.has(appearanceKey(e.pick)))) continue;
      const bounds = item.node.getBoundingClientRect();
      ends.forEach((e,i) => {
        if (!e) return;
        const box = rhythmBox(e);
        const above = bounds.top + bounds.height / 2 < (box.top + box.bottom)/2;
        const point = { x: ends.length === 1 ? bounds.left+bounds.width/2 : i ? bounds.right : bounds.left,
          y: above ? bounds.bottom : bounds.top };
        connect(root,[point,port(box,above)],'span',key+':'+i,undefined,i?'square':'diamond');
      });
      continue;
    }
    const lyricEnd = pick.kind === 'lyric-hyphen' ? item.node.querySelector<SVGElement>('[data-lyric-end]') :
      pick.kind === 'mark' && pick.field === 'lyric-extension' ? item.node.closest<SVGElement>('[data-lyric-end]') : undefined;
    const link = pick.kind === 'span' || pick.kind === 'generated-tie' ? prepared.links.find(link => pick.kind === 'span' ?
      link.source === pick.index : link.source === undefined && link.from.note.id === pick.id && link.from.at === pick.at && link.pitch === pick.pitch) : undefined;
    const timed = pick.kind === 'time-mark' ? score.timeMarks?.find(mark => mark.id === pick.id) : undefined;
    const group = pick.kind === 'tuplet' ? score.tuplets?.find(group => group.id === pick.id) : undefined;
    const end = link ? link.toAt ?? link.to.at : pick.kind === 'tempo-line' ? score.tempoLines?.find(line => line.id === pick.id)?.to :
      timed ? timeMarkEnd(timed) : pick.kind === 'ending' && score.endings?.[pick.index] ?
        endingRange(score.endings[pick.index], prepared.measures).to : group ? tickEnd(group) : lyricEnd ? Number(lyricEnd.dataset.lyricEnd) : undefined;
    const anchors: [number, 'from' | 'to'][] = [[at, 'from']];
    if (end !== undefined) anchors.push([end, 'to']);
    const anchorLane = link?.from.note.lane ?? lane;
    const barline = timed?.kind === 'symbol' && timed.symbol.anchor === 'barline' ||
      ['bar-fermata', 'break', 'signature', 'measure-number', 'route'].includes(pick.kind);
    const independent = timed || ['tempo-mark', 'chord-symbol'].includes(pick.kind);
    const style: GuideStyle = anchors.length > 1 ? 'span' : barline ? 'barline' : independent ? 'beat' : 'note';
    if (!selected.has(key) && !anchors.some(([time]) => barline ? selectedBars.has(time) :
      selectedTime.has(JSON.stringify([anchorLane, time])))) continue;
    const bounds = item.node.getBoundingClientRect();
    for (const [time, edge] of anchors) {
      const onSystem = time >= system.at && (time < system.end || edge === 'to' && time === system.end || barline && time === system.end);
      const candidates = onSystem && !barline ? columns.get(root)?.get(time)?.filter(candidate => candidate.lane === anchorLane) : undefined;
      const host = candidates?.length ? union(candidates) : undefined;
      const reference = host ? { x: host.x, y: (host.top + host.bottom) / 2 } : beatPoint(root, anchorLane, time, undefined, barline);
      const above = bounds.top + bounds.height / 2 <= reference.y;
      const target = host ? port(host, above) : beatPoint(root, anchorLane, time, above, barline);
      const source = { x: anchors.length === 1 ? bounds.left + bounds.width / 2 : edge === 'from' ? bounds.left : bounds.right,
        y: above ? bounds.bottom : bounds.top };
      const shape: GuideEnd = !onSystem ? 'continuation' : anchors.length > 1 ? edge === 'from' ? 'diamond' : 'square' :
        style === 'barline' ? 'square' : style === 'beat' ? 'diamond' : 'circle';
      // Short connections remain straight; displaced marks use a clean right-angle connection.
      const middle = (source.y + target.y) / 2;
      const points = Math.abs(source.x - target.x) <= 8 || Math.abs(source.y - target.y) <= 8 ? [source, target] :
        [source, { x: source.x, y: middle }, { x: target.x, y: middle }, target];
      connect(root, points, style, String(root.getAttribute('data-system-first')) + ':' + key + ':' + edge, undefined, shape);
    }
  }
  for (const [root, system] of systems) painted.set(root, system.group.commit());
}
