import {curlyBrace,tupletBridge} from './engraving-primitives.js';
import {foldBlocks} from './rest-fold.js';
import { fitsRhythm, lyricUnits, subdivision, type LyricRhythm } from './lyric-rhythm.js';
import { drawPageObject, fixedGapReason, layoutPageText, resolveGapConstraints, type PageObject, type LayoutGap } from './page-objects.js';
import { arcGeometry, connected, graceConnected, graceRhythm, notation, pitchInMeasure, pitchOrder, rhythmAlignment, shortArcRise } from './notation.js';
import { ORNAMENT_KINDS, paperSize } from './score.js';
import { ornamentVector } from './ornament-outlines.js';
import { doubleSharpPath } from './accidental-outline.js';
import type { OrnamentKind } from './score.js';
import type { Link, Token } from './notation.js';
import { boundaryAt, breathShape, endingRange, endsRepeat, ENGRAVING_STYLE, keyName, laneNameFormat, laneNameValue, measureAt, measureTable, noteVerses, pageLayout, PAPER_HEIGHT, PAPER_WIDTH, pitchAtSound, sameKey, sound, startsRepeat, systemBrackets, systemVisibility, textFontStack, TEXT_STYLES, tonicAt } from './score.js';
import type { BracketType, Cursor, CurveHandle, Lane, Pitch, Placement, Score, Spacing, StyleRole, TextFace, TextFormat } from './score.js';
import { isSwing, tempoLabel, tempoLineEnd } from './tempo.js';
import { GRACE_SIDES, tickEnd, tupletScale, tupletWritten } from './score.js';
import type { GraceSide } from './score.js';
import type { SystemCache } from './system-cache.js';
import { linePlanner } from './line-layout.js';
import { routeAtStart, routeCaption } from './roadmap.js';

const STROKE_RADIUS = 0.5;
const CHORAL_BRACKET_FLARE = { width: 14, height: 9 };
const escape = (text: unknown) => String(text).replace(/[<>&"']/g, char =>
  ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' })[char]!);
const line = (left: number, top: number, right: number, bottom: number, className = '') =>
  `<line x1="${left}" y1="${top}" x2="${right}" y2="${bottom}" class="${className}"/>`;
const text = (x: number, y: number, content: unknown, className = '', anchor = 'middle') =>
  `<text x="${x}" y="${y}" text-anchor="${anchor}" class="${className}">${escape(content)}</text>`;
const dot = (x: number, y: number) => `<circle cx="${x}" cy="${y}" r="1.48"/>`;
const path = (geometry: string, className = '') => `<path d="${geometry}" class="${className}"/>`;
const fermataShape = (x: number, y: number) => path(`M${x - 6} ${y}q6 -12 12 0`) + dot(x, y - 1);
const meterNumerator = (meter: { groups: number[]; numerator: number }) => new Set(meter.groups).size > 1 ? meter.groups.join('+') : String(meter.numerator);
const meterWidthOf = (numerator: string, denominator: number) => Math.max(numerator.length, String(denominator).length) * 9 + 7;
const meterShape = (x: number, y: number, width: number, numerator: string, denominator: number) =>
  text(x + width / 2, y - 2, numerator, 'signature-meter') + line(x + 2, y + 1, x + width - 2, y + 1, 'signature-fraction') +
  text(x + width / 2, y + 16, denominator, 'signature-meter');
const shift = (shape: string, x = 0, y = 0) => x || y ? `<g transform="translate(${x} ${y})">${shape}</g>` : shape;
const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high));
const accidentalSign = (alter: number) => ({ [-2]: '♭♭', [-1]: '♭', 0: '♮', 1: '♯', 2: '𝄪' })[alter];
const accidentalWidth = (pitch: Pitch) => pitch.alter === -2 ? 15 : pitch.alter < 0 ? 7 : 10;
function accidentalShape(x: number, y: number, sign: string | undefined, css: string, size = 10) {
  if (!sign) return '';
  if (sign !== '𝄪') return text(x, y, sign, css, 'end');
  return `<path class="${css} solid double-sharp" aria-label="𝄪" fill="currentColor" d="${doubleSharpPath}" transform="translate(${x - size} ${y - size * .5 + 1}) scale(${size / 10})"/>`;
}
const accidentalInk = (token: Token, pitch: Pitch, digitHalf: number) => {
  const chord = token.note.pitches.length > 1;
  const scale = chord ? .82 : 1;
  return { scale, gap: chord ? Math.max(3.9, digitHalf - 1.15) : Math.max(4.6, digitHalf - .85),
    width: accidentalWidth(pitch) * scale, raise: chord ? 1 : 3 };
};
interface InkBox { left: number; right: number; top: number; bottom: number }
const offsetBox = (box: InkBox, x: number, y: number) =>
  ({ left: box.left + x, right: box.right + x, top: box.top + y, bottom: box.bottom + y });
const intersectsX = (box: InkBox, left: number, right: number) => box.left < right && box.right > left;
function legalY(wanted: number, gaps: [number, number][]) {
  const allowed = (position: number) => gaps.every(([lo, hi]) => position <= lo || position >= hi);
  if (allowed(wanted)) return wanted;
  return gaps.flat().filter(allowed).sort((a, b) => Math.abs(a - wanted) - Math.abs(b - wanted) || a - b)[0] ?? wanted;
}

function verticalClearance(upper: InkBox[], lower: InkBox[], left: number, right: number) {
  const below = lower.filter(box => intersectsX(box, left, right)).sort((a, b) => a.left - b.left);
  let clearance = 0;
  for (const above of upper) {
    const from = Math.max(left, above.left), to = Math.min(right, above.right);
    if (from >= to) continue;
    for (const box of below) {
      if (box.left >= to) break;
      if (box.right > from) clearance = Math.max(clearance, above.bottom - box.top);
    }
  }
  return clearance;
}

function choralBracket(x: number, top: number, bottom: number) {
  const inner = x + 3.5, tip = x + CHORAL_BRACKET_FLARE.width;
  return `M${x} ${top}C${x + 6} ${top - 1} ${x + 11} ${top - 3} ${tip} ${top - CHORAL_BRACKET_FLARE.height}` +
    `Q${x + 12} ${top - 2} ${inner} ${top + .5}V${bottom - .5}` +
    `Q${x + 12} ${bottom + 2} ${tip} ${bottom + CHORAL_BRACKET_FLARE.height}` +
    `C${x + 11} ${bottom + 3} ${x + 6} ${bottom + 1} ${x} ${bottom}Z`;
}

type BracketProfile = { type: BracketType; y1: number; y2: number; offset?: number; layout: boolean };
function bracketEdges({ type, y1, y2 }: BracketProfile, y: number) {
  if (type === 'bracket') {
    const distance = Math.max(0, y1 - y, y - y2);
    if (!distance) return [0, 3.5];
    if (distance > CHORAL_BRACKET_FLARE.height) return;
    const fraction = distance / CHORAL_BRACKET_FLARE.height;
    return [CHORAL_BRACKET_FLARE.width * fraction ** .7, CHORAL_BRACKET_FLARE.width * (1 - (1 - fraction) ** 2) + 3.5 * (1 - fraction)];
  }
  if (y < y1 - .4 || y > y2 + .4) return;
  const fromEnd = Math.min(Math.abs(y - y1), Math.abs(y - y2));
  if (type === 'square') return [-.4, fromEnd <= .5 ? 5.4 : .4];
  const part = fromEnd / Math.max(1, (y2 - y1) / 2);
  if (part < .001) return [5, 5];
  if (part > .96) return [-5, -2];
  return [-1.9, 2.5 + 2.5 * Math.max(0, 1 - part * 6)];
}
function bracketPositions(profiles: BracketProfile[]) {
  const positions: number[] = [];
  for (const [index, profile] of profiles.entries()) {
    const base = profile.type === 'bracket' ? -9 : -10;
    let limit = Infinity;
    if (profile.layout) for (let j = 0; j < index; j++) {
      const inner = profiles[j];
      if (!inner.layout) continue;
      const top = Math.max(profile.y1 - 9, inner.y1 - 9), bottom = Math.min(profile.y2 + 9, inner.y2 + 9);
      if (top > bottom) continue;
      const samples = [...[profile, inner].flatMap(item => [item.y1, item.y2, (item.y1 + item.y2) / 2, item.y1 - 9, item.y2 + 9]),
        ...Array.from({ length: Math.ceil((bottom - top) / 3) + 1 }, (_, step) => Math.min(bottom, top + step * 3))];
      const gap = Math.max(-Infinity, ...samples.flatMap(y => {
        const outerEdge = bracketEdges(profile, y), innerEdge = bracketEdges(inner, y);
        return outerEdge && innerEdge ? [outerEdge[1] - innerEdge[0]] : [];
      }));
      if (Number.isFinite(gap)) limit = Math.min(limit, positions[j] - gap);
    }
    positions.push(Math.min(Math.min(base, limit - .55) + (profile.offset ?? 0), limit));
  }
  return positions;
}

export function wedgeClearance(center: number, left: number, right: number, first: number, last: number,
  obstacles: InkBox[], preferred?: number, padding = 2) {
  const gaps: [number, number][] = [];
  const opening = (x: number) => first + (last - first) * (x - left) / (right - left);
  for (const box of obstacles) if (intersectsX(box, left - STROKE_RADIUS, right + STROKE_RADIUS)) {
    const radius = Math.max(opening(clamp(box.left, left, right)), opening(clamp(box.right, left, right))) + padding;
    gaps.push([box.top - radius - center, box.bottom + radius - center]);
  }
  return preferred === undefined ? Math.min(0, ...gaps.map(([above]) => above)) : legalY(preferred, gaps);
}

interface ColumnGap { from: number; to: number; width: number }

function columnGeometry(minimums: number[], additional: ColumnGap[]) {
  const count = minimums.length + 1;
  const incoming: ColumnGap[][] = Array.from({ length: count }, () => []);
  const outgoing: ColumnGap[][] = Array.from({ length: count }, () => []);
  const add = (gap: ColumnGap) => {
    incoming[gap.to].push(gap);
    outgoing[gap.from].push(gap);
  };
  minimums.forEach((width, from) => add({ from, to: from + 1, width }));
  additional.forEach(add);
  const fromStart = [0];
  for (let to = 1; to < count; to++) fromStart.push(Math.max(...incoming[to].map(edge => fromStart[edge.from] + edge.width)));
  const toEnd = Array<number>(count).fill(0);
  for (let from = count - 2; from >= 0; from--) toEnd[from] = Math.max(...outgoing[from].map(edge => toEnd[edge.to] + edge.width));
  return { incoming, outgoing, fromStart, toEnd, width: fromStart[count - 1] };
}

// Solve the collision constraints on groups of columns with fixed internal distances.
function lockedColumns(left: number, right: number, minimums: number[], collisions: ColumnGap[],
  locked: Set<number>, preferred: number[]) {
  const steps = [...minimums];
  const edges = collisions.filter(edge => Number.isFinite(edge.width));
  const offsets = [0], groups = [0];
  // A collision entirely inside a locked group is the one case that must enlarge a fixed interval.
  for (const edge of edges) {
    let total = 0;
    let last = edge.from;
    while (last < edge.to && locked.has(last)) { total += steps[last]; last++; }
    if (last === edge.to && total < edge.width) steps[last - 1] += edge.width - total;
  }
  for (let i = 0; i < steps.length; i++) {
    groups.push(groups[i] + (locked.has(i) ? 0 : 1));
    offsets.push(locked.has(i) ? offsets[i] + steps[i] : 0);
  }
  const final = groups.at(-1)!;
  if (!final) return offsets.map(offset => left + offset);
  const available = right - left - offsets.at(-1)!;
  const lower = steps.flatMap((width, i) => !locked.has(i) && Number.isFinite(width) ? [width + offsets[i]] : !locked.has(i) ? [0] : []);
  const translated = edges.flatMap(edge => groups[edge.from] === groups[edge.to] ? [] :
    [{ from: groups[edge.from], to: groups[edge.to], width: edge.width + offsets[edge.from] - offsets[edge.to] }]);
  const geometry = columnGeometry(lower, translated);
  if (geometry.width > available + .01) return;
  const origins = [left];
  for (let group = 1; group < final; group++) {
    const earliest = Math.max(...geometry.incoming[group].map(edge => origins[edge.from] + edge.width));
    origins.push(clamp(preferred[groups.indexOf(group)], earliest, left + available - geometry.toEnd[group]));
  }
  origins.push(left + available);
  return offsets.map((offset, i) => origins[groups[i]] + offset);
}

// Some lane-local columns enclose columns on other voices. Their distance
// spans several slots, so solve it with lower and upper difference bounds.
function fitLaneIntervals(left: number, right: number, minimums: number[], collisions: ColumnGap[],
  preferred: { from: number; to: number; width: number; fixed: boolean }[], ideals: number[]) {
  const last = minimums.length;
  const edges = [...minimums.flatMap((width, from) => Number.isFinite(width) ? [{ from, to: from + 1, width }] : []),
    ...collisions.filter(edge => Number.isFinite(edge.width)), { from: 0, to: last, width: right - left },
    { from: last, to: 0, width: left - right }];
  const solve = (bounds: ColumnGap[]) => {
    const points = Array<number>(last + 1).fill(0);
    for (let pass = 0; pass <= last; pass++) {
      let changed = false;
      for (const { from, to, width } of bounds) if (points[to] < points[from] + width - 1e-7) {
        points[to] = points[from] + width;
        changed = true;
      }
      if (!changed) return points.map(point => point - points[0] + left);
    }
    return undefined;
  };
  if (!solve(edges)) return;
  const strongest = [...preferred].sort((a, b) => Number(b.fixed) - Number(a.fixed));
  for (const { from, to, width } of strongest) {
    edges.push({ from: to, to: from, width: -width });
    if (!solve(edges)) edges.pop();
  }
  for (let i = 1; i < last; i++) {
    const points = solve(edges)!;
    if (Math.abs(points[i] - ideals[i]) < 1e-7) continue;
    const soft = points[i] < ideals[i] ? { from: 0, to: i, width: ideals[i] - left } :
      { from: i, to: 0, width: left - ideals[i] };
    edges.push(soft);
    if (!solve(edges)) edges.pop();
  }
  return solve(edges);
}

export function moveColumns(points: number[], minimums: number[], offsets: (number | undefined)[], additional: ColumnGap[] = []) {
  const last = points.length - 1;
  if (!offsets.slice(1, last).some(Boolean)) return points;
  const result = [...points];
  const { incoming, outgoing, fromStart, toEnd } = columnGeometry(minimums, additional);
  for (let index = 1; index < last; index++) {
    if (!offsets[index]) continue;
    const wanted = clamp(points[index] + offsets[index]!, points[0] + fromStart[index], points[last] - toEnd[index]);
    const right = wanted >= result[index];
    result[index] = wanted;
    if (right) {
      for (let next = index + 1; next < last; next++)
        result[next] = Math.max(result[next], ...incoming[next].map(edge => result[edge.from] + edge.width));
    } else {
      for (let next = index - 1; next > 0; next--)
        result[next] = Math.min(result[next], ...outgoing[next].map(edge => result[edge.to] - edge.width));
    }
  }
  return result;
}

function glyphs(token: Token, lane: Lane, score: Score, tonic: number, chordStep: number, table: ReturnType<typeof measureTable>) {
  if (token.note.unpitched) return [];
  const original = tonicAt(score, token.note.at, table);
  const ordered = pitchOrder(token.note, original).map(item => original === tonic ? item :
    { ...item, pitch: pitchAtSound(sound(item.pitch, original), tonic) });
  const parent = lane.parent ? score.lanes.find(parent => parent.id === lane.parent) : undefined;
  const center = notationOctaveCenter(lane, parent)+(table[token.measure].key.centerShift??0);
  let y = 0;
  return ordered.map((item, depth) => ({ ...item, depth, y: 0, octave: item.pitch.octave - center })).reverse().map((item, index, stack) => {
    if (index) y -= chordStep + Math.max(0, stack[index - 1].octave) * 4 + Math.max(0, -item.octave) * 4;
    return { ...item, y };
  }).reverse();
}

import { symbolDrawing, symbolWidth } from './custom-symbols.js';

import { measureNoteHasContent, notationOctaveCenter, keyCaption, softAttackNotes } from './score.js';
import { appearanceOf, appearanceKey, rhythmPick, rhythmDetailPick, type ElementSelection, type RhythmDetailPick } from './elements.js';
export { appearanceOf, appearanceKey, rhythmPick, rhythmDetailPick, type ElementSelection, type RhythmDetailPick } from './elements.js';

export function alignmentOf(score: Score, measure: ReturnType<typeof measureTable>[number], token: Token, at = token.at) {
  return appearanceOf(score, rhythmPick(token, at))?.alignment ?? rhythmAlignment(score, measure, token, at);
}

export function titleSignature(score: Score, field: 'key' | 'meter') {
  if(field==='key' && (score.measures[0]?.keyStyle?.keyPosition??score.rules?.keyPosition)==='inline') return false;
  return !!score.titleSignatures?.[field] || !score.measures[0][field] &&
    !score.measures[0][field === 'key' ? 'keyHidden' : 'meterHidden'];
}

export function localCeiling(base: number, left: number, right: number,
  boxes: { left: number; right: number; top: number }[]) {
  return boxes.reduce((height, box) => left < box.right && right > box.left ? Math.min(height, box.top) : height, base);
}

export const MARK_LAYERS = [
  ['ending', '反复房子'], ['rehearsal', '排练标记'], ['route', '跳转与尾声记号'], ['chord', '和弦代号'],
  ['text', '表情文字'], ['tempo', '速度记号'], ['dynamic', '力度记号'],
  ['custom', '民乐与自定义符号'], ['breath', '换气记号'], ['fermata', '延长记号'],
  ['ornament', '装饰音'], ['accent', '重音'], ['tenuto', '保持音'], ['staccato', '断音'],
  ['dynamic-line', '渐强渐弱线'], ['tempo-line', '渐快渐慢线']
] as const;
export type MarkLayer = typeof MARK_LAYERS[number][0];
export function markLayerOrder(value?: unknown): MarkLayer[] {
  const names = MARK_LAYERS.map(([key]) => key);
  const requested = Array.isArray(value) ? value.filter((key): key is MarkLayer => names.includes(key)) : [];
  return [...new Set([...(requested.includes('ending') ? [] : ['ending' as const]), ...requested, ...names])];
}

export type GraceCaret = { id: string; side: GraceSide; gap: number };
export type EngravedPage = { before: string; systems: string[]; after: string };
export function engrave(score: Score, cursor: Cursor, range: Cursor | null,
  selection: ElementSelection | null = null, input = false, prepared = notation(score),
  lyricEdit?: { lane: string; at: number; verse: number; rows?: number[] }, selectedEnd?: CurveHandle, graceCaret?: GraceCaret,
  pendingSlur?: { id: string; at: number; lane: string },
  display?: { showLyrics?: boolean; showDynamics?: boolean; showNames?: boolean }, layerOrder = markLayerOrder(), editor = false, cache?: SystemCache) {
  const { measures, tokens, links, byLane, accidentals } = prepared;
  const timeMarks = new Map((score.timeMarks ?? []).map(mark => [mark.id, mark]));
  const timeMarksByLane = new Map<string, NonNullable<Score['timeMarks']>>();
  const globalComments: NonNullable<Score['timeMarks']> = [];
  for (const mark of timeMarks.values()) {
    if (mark.kind === 'comment' && !editor && !mark.printable) continue;
    if (mark.kind === 'comment' && mark.scope === 'score') { globalComments.push(mark); continue; }
    const list = timeMarksByLane.get(mark.lane) ?? [];
    list.push(mark);
    timeMarksByLane.set(mark.lane, list);
  }
  const softNotes=softAttackNotes(score);
  const tiedCue=(t:Token,i:number)=>score.rules?.tiedSign && (t.continuation||accidentals.ties.get(t)?.has(i)) && t.note.pitches[i]?.alter && t.note.pitches[i]?.signStyle!=='hide';
  const signAt = (token: Token, index: number, lineStart=false) => {
    if(lineStart&&tiedCue(token,index))return accidentalSign(token.note.pitches[index].alter);
    const alter = accidentals.signs.get(token)?.[index];
    return alter === undefined ? '' : accidentalSign(alter);
  };
  function signInk(t:Token,pitch:Pitch,index:number,half:number){
    const base=accidentalInk(t,pitch,half);
    const cue=accidentals.auxiliary.get(t)?.has(index)||tiedCue(t,index);
    const rules=score.rules, factor=((cue?rules?.cueSize:rules?.signSize)??100)/100;
    const bracket=cue?rules?.cueBracket:rules?.signBracket;
    const pair=bracket==='round'?'()':bracket==='square'?'[]':'';
    const scale=base.scale*factor;
    return {...base,scale,pair,width:base.width*factor+(pair?8*scale:0)};
  }
  const tempoLines = (score.tempoLines ?? []).map(line => ({ line, to: line.lane || line.playback === false ? line.to : tempoLineEnd(score, line) }));
  const scale = (score.scalePercent ?? 100) / 100;
  const paper = paperSize(score);
  const pageWidth = paper.pixelWidth / scale;
  const pageHeight = paper.pixelHeight / scale;
  const objects = score.pageObjects ?? [];
  const gapsByAxis = {
    horizontal: (score.layoutGaps ?? []).filter(gap => gap.axis === 'horizontal'),
    voice: (score.layoutGaps ?? []).filter(gap => gap.axis === 'voice'),
    system: new Map<number, Extract<LayoutGap, { axis: 'system' }>[]>()
  };
  for (const gap of score.layoutGaps ?? []) if (gap.axis === 'system') {
    const items = gapsByAxis.system.get(gap.at) ?? [];
    items.push(gap);
    gapsByAxis.system.set(gap.at, items);
  }
  const gapParticipates = (gap: LayoutGap) => score.appearance?.[appearanceKey({ kind: 'layout-gap', id: gap.id })]?.layout !== false;
  const activeGaps = <T extends LayoutGap>(items: readonly T[]) => {
    const active = items.filter(gapParticipates);
    return { ...resolveGapConstraints(active), items, participating: active.length > 0 };
  };
  const voiceGap = (upper: string, lower: string, from: number, to: number) => {
    const items = gapsByAxis.voice.filter(gap => gap.upper === upper && gap.lower === lower && gap.at >= from && gap.at < to);
    return items.length ? activeGaps(items) : undefined;
  };
  const horizontalEdges = gapsByAxis.horizontal.filter(gap => gap.edge);
  const gapOrder = new Map((score.layoutGaps ?? []).map((gap, index) => [gap.id, index]));
  const orderedGaps = <T extends LayoutGap>(first: T[], second: T[]) =>
    [...first, ...second].sort((a,b) => gapOrder.get(a.id)! - gapOrder.get(b.id)!);
  const systemSide = (from: number, to: number, side: 'top' | 'bottom') =>
    [...gapsByAxis.system].flatMap(([at, items]) => at >= from && at < to
      ? items.filter(gap => gap.side === side || side === 'top' && !gap.side && at === from) : [])
      .sort((a, b) => gapOrder.get(a.id)! - gapOrder.get(b.id)!);
  const measureGapIndex = new Map<number, typeof gapsByAxis.horizontal>();
  for (const gap of gapsByAxis.horizontal) {
    if (gap.edge) continue;
    const index = measureAt(measures, gap.from.at)?.index;
    if (index === undefined) continue;
    const list = measureGapIndex.get(index) ?? [];
    list.push(gap);
    measureGapIndex.set(index, list);
  }
  const rowObjects = new Map<number, PageObject[]>();
  const beatObjectsByMeasure = new Map<number, PageObject[]>();
  for (const item of objects) if (item.mode === 'beat') {
    const index = measureAt(measures, item.at)?.index;
    if (index === undefined) continue;
    const list = beatObjectsByMeasure.get(index) ?? [];
    list.push(item);
    beatObjectsByMeasure.set(index, list);
  }
  for (const item of objects) if (item.mode === 'row') {
    const group = rowObjects.get(item.at) ?? [];
    group.push(item);
    rowObjects.set(item.at, group);
  }
  const appearance = (element: ElementSelection) => {
    const timed = element.kind === 'time-mark' ? timeMarks.get(element.id) : undefined;
    const current = timed ? timed.appearance : appearanceOf(score, element);
    const dynamic = element.kind === 'span' && ['crescendo', 'diminuendo'].includes(score.spans[element.index]?.kind) ||
      element.kind === 'mark' && element.field === 'dynamic' ||
      timed?.kind === 'dynamic';
    const lyrics = element.kind === 'mark' && (element.field === 'lyric' || element.field === 'lyric-extension');
    if (display?.showDynamics === false && dynamic || display?.showLyrics === false && lyrics ||
      display?.showNames === false && element.kind === 'lane-name') return { ...current, visible: false, layout: false };
    return current;
  };
  const placement = (element: ElementSelection) => appearance(element)?.placement ?? {};
  const occupies = (element: ElementSelection) => appearance(element)?.layout !== false;
  const markOf = (token: Token, field: Extract<ElementSelection, { kind: 'mark' }>['field'], verse?: number, pitch?: number): ElementSelection =>
    ({ kind: 'mark', field, id: token.note.id, verse, pitch });
  function arcPath(pick:ElementSelection,d:string,c:string,width:number,lo=0,hi=1){
    const type=appearance(pick)?.arcLine;
    if(!type)return path(d,c);
    const first=type==='first',last=type==='last';
    const split=Math.max(0,Math.min(1,(.5-lo)/Math.max(1e-6,hi-lo)));
    const length=first?split:last?1-split:1;
    if(!length)return path(d,c);
    const dots=type==='dotted';
    const count=Math.max(2,Math.round(length*Math.abs(width)/(dots?4:8)));
    const unit=100*length/count,ink=unit*(dots?.04:.56);
    const parts:number[]=[];
    if(last)parts.push(100*split,0);
    for(let i=0;i<count;i++)parts.push(ink,unit-ink);
    if(first)parts.push(100*(1-split),0);
    return path(d,c).replace('/>', ' pathLength="100" stroke-linecap="'+(dots?'round':'butt')+'" stroke-dasharray="'+parts.join(' ')+'"/>');
  }
  const linkOf = (link: Link): ElementSelection => link.source === undefined
    ? { kind: 'generated-tie', id: link.from.note.id, at: link.from.at, pitch: link.pitch! }
    : { kind: 'span', index: link.source };
  const laneMap = new Map(score.lanes.map(lane => [lane.id, lane]));
  const style = { ...TEXT_STYLES, ...score.textStyles };
  const engraving = { ...ENGRAVING_STYLE, ...score.engravingStyle };
  const chordScale = engraving.chordVerticalPercent / 100;
  const tokenScale = (token: Token) => token.note.pitches.length > 1 ? chordScale : 1;
  const textParts = (word: string, format: TextFormat) => {
    const parts: { value: string; face: TextFace }[] = [];
    let from = 0;
    for (const run of format.runs ?? []) {
      if (run.from < from || run.from >= word.length) continue;
      if (run.from > from) parts.push({ value: word.slice(from, run.from), face: format });
      parts.push({ value: word.slice(run.from, run.to), face: { ...format, ...run.face } });
      from = run.to;
    }
    if (from < word.length) parts.push({ value: word.slice(from), face: format });
    return parts;
  };
  const formatted = (element: ElementSelection, x: number, y: number, word: string, css: string, anchor = 'middle', face = appearance(element)?.text) => {
    if (!face) return text(x, y, word, css, anchor);
    const align = face.align ?? anchor;
    const parts = textParts(word, face).map(({ value, face: run }) => {
      const decoration = [run.underline ? 'underline' : '', run.strike ? 'line-through' : ''].filter(Boolean).join(' ');
      const attrs = [run.color&&`color="${run.color}"`,run.background&&`data-highlight="${run.background}"`,run.font && `font-family="${escape(run.font)}, serif"`, run.size && `font-size="${run.size}"`,
        run.bold !== undefined && `font-weight="${run.bold ? 'bold' : 'normal'}"`,
        run.italic !== undefined && `font-style="${run.italic ? 'italic' : 'normal'}"`, decoration && `text-decoration="${decoration}"`].filter(Boolean).join(' ');
      return attrs ? `<tspan ${attrs}>${escape(value)}</tspan>` : escape(value);
    }).join('');
    return `<text x="${x}" y="${y}" text-anchor="${align}" class="${css}">${parts}</text>`;
  };
  const digitHalf = style.digit.size * .32;
  const lyricMetrics = new Map<string, { half: number; descent: number }>();
  const metrics = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(1, 1).getContext('2d') : null;
  if (metrics) metrics.font = `600 ${style.digit.size}px ${textFontStack(style.digit.font)}`;
  const digitInk = metrics?.measureText('0');
  const digitStroke = Math.max(.75, style.digit.size * .065);
  const placeholderWidth = (digitInk?.width || style.digit.size * .56) - digitStroke;
  const placeholderHeight = (digitInk ? digitInk.actualBoundingBoxAscent + digitInk.actualBoundingBoxDescent : style.digit.size * .74) - digitStroke;
  const placeholderTop = -(digitInk?.actualBoundingBoxAscent || style.digit.size * .74) + digitStroke / 2;
  const lyricFont = `${style.lyric.size}px ${textFontStack(style.lyric.font, style.lyric.cjkFont ?? 'SimSun')}`;
  if (metrics) { metrics.font = lyricFont; metrics.textAlign = 'center'; }
  const lyricSize = (lyric: string) => {
    const cached = lyricMetrics.get(lyric);
    if (cached) return cached;
    const ink = metrics?.measureText(lyric);
    const size = { half: ink ? Math.max(ink.width / 2, ink.actualBoundingBoxLeft, ink.actualBoundingBoxRight) : widthOf(lyric) * style.lyric.size / 28,
      descent: ink?.actualBoundingBoxDescent ?? style.lyric.size * 2 / 7 };
    lyricMetrics.set(lyric, size);
    return size;
  };
  const measured = (word: string, role: StyleRole, face?: TextFormat) => {
    if (role === 'lyric' && !face) {
      const size = lyricSize(word);
      return { width: size.half * 2, ascent: style.lyric.size * .86, descent: size.descent };
    }
    let width = 0, ascent = 0, descent = 0;
    for (const part of textParts(word, face ?? {})) {
      const size = part.face.size ?? style[role].size;
      if (metrics) {
        const cjk = role === 'lyric' || role === 'expression' ? style[role].cjkFont ?? 'SimSun' : undefined;
        metrics.font = `${(part.face.italic ?? (role === 'dynamic' || !!style[role].italic)) ? 'italic ' : ''}${(part.face.bold ?? (role === 'title' || role === 'dynamic')) ? 'bold ' : ''}${size}px ${textFontStack(part.face.font ?? style[role].font, cjk)}`;
        const ink = metrics.measureText(part.value);
        width += Math.max(ink.width, ink.actualBoundingBoxLeft + ink.actualBoundingBoxRight);
        ascent = Math.max(ascent, ink.actualBoundingBoxAscent);
        descent = Math.max(descent, ink.actualBoundingBoxDescent);
      } else {
        width += widthOf(part.value) * size / 14;
        ascent = Math.max(ascent, size * .86);
        descent = Math.max(descent, size * .25);
      }
    }
    if (metrics) metrics.font = lyricFont;
    return { width, ascent, descent };
  };
  const textAnchors = (token: Token) => [
    ...(!token.continuation ? [{ at: token.at, words: token.note, extension: undefined }] : []),
    ...token.tail.flatMap(at => {
      const extension = at - token.note.at;
      const words = token.note.extensionText?.[extension];
      return words ? [{ at, words, extension }] : [];
    })
  ];
  const lyricEdges = new Map<string, { left: number; right: number; dx: number }>();
  const lyricSides = (word: string, width: number, face?: TextFormat) => {
    const key = JSON.stringify([word, face]);
    const cached = lyricEdges.get(key);
    if (cached) return cached;
    let advance = width, left = 0, right = width;
    if (metrics) {
      metrics.save();
      metrics.textAlign = 'left';
      advance = 0; left = Infinity; right = -Infinity;
      for (const { value, face: run } of textParts(word, face ?? {})) {
        metrics.font = `${run.italic ? 'italic ' : ''}${run.bold ? 'bold ' : ''}${run.size ?? style.lyric.size}px ` +
          (run.font ? `${JSON.stringify(run.font)}, serif` : textFontStack(style.lyric.font, style.lyric.cjkFont ?? 'SimSun'));
        const ink = metrics.measureText(value);
        left = Math.min(left, advance - ink.actualBoundingBoxLeft);
        right = Math.max(right, advance + ink.actualBoundingBoxRight);
        advance += ink.width;
      }
      metrics.restore();
    }
    const anchor = face?.align === 'start' ? 0 : face?.align === 'end' ? advance : advance / 2;
    const core = word.match(/^([\p{P}\s]*)([^\p{P}\s].*?[^\p{P}\s]|[^\p{P}\s])([\p{P}\s]*)$/us);
    const prefix = core?.[1] ? measured(core[1], 'lyric', face).width : 0;
    const suffix = core?.[3] ? measured(core[3], 'lyric', face).width : 0;
    const dx = face?.align === 'start' ? -prefix : face?.align === 'end' ? suffix : (suffix - prefix) / 2;
    const sides = { left: anchor - left - dx, right: right - anchor + dx, dx };
    lyricEdges.set(key, sides);
    return sides;
  };
  function captionSpace(token:Token, number:number, left:number, right:number, face?:TextFormat, rows?:number[]) {
    const verses = noteVerses(token.note);
    const v = verses.find(t=>t.number===number)!;
    const prefix = v.prefix ?? '';
    const look = appearance({kind:'lyric-hyphen',part:'prefix',id:token.note.id,verse:number})?.text;
    const font = {...face,...look,italic:look?.italic??(score.rules?.autoPrefix!==false && /\p{Nd}/u.test(prefix)&&/^[\p{Nd}\p{P}\s]+$/u.test(prefix))};
    let before=left, after=right, openEdge=left+2, closeEdge=right+2;
    for (const start of verses) {
      if (!start.brace) continue;
      const order=rows??verses.map(t=>t.number).sort((a,b)=>a-b);
      const index=order.indexOf(start.number);
      const band=order.slice(index,index+(start.rows??2));
      if(index<0||!band.includes(number))continue;
      for(const side of ['open','close'] as const){
        if(start.brace!==side&&start.brace!=='both')continue;
        const pick={kind:'lyric-hyphen',part:side,id:token.note.id,verse:start.number} as const;
        const width=Math.max(3,Number(appearance(pick)?.braceWidth)||7);
        const edge=2+Math.max(0,...verses.filter(t=>band.includes(t.number)&&t.text).map(t=>{
          const pos=lyricLayout(t.text!,appearance(markOf(token,'lyric',t.number))?.text,t.rhythm,t.align);
          return side==='open'?pos.left:pos.right;
        }));
        if(side==='open'){before=Math.max(before,edge+width+1); if(number===start.number)openEdge=edge;}
        else {after=Math.max(after,edge+width+1); if(number===start.number)closeEdge=edge;}
      }
    }
    return {before,after,openEdge,closeEdge,font,prefixWidth:prefix?measured(prefix,'lyric',font).width+4:0};
  }
  const lyricLayout = (word: string, face?: TextFormat, rhythm?: LyricRhythm, alignment?: 'first'|'center'|'last') => {
    const m = measured(word, 'lyric', face);
    const plain = lyricSides(word, m.width, face);
    if (!rhythm || !fitsRhythm(word, rhythm)) {
      const core = alignment && alignment !== 'center' ? word.replace(/^[\p{P}\s]+|[\p{P}\s]+$/gu,'') : '';
      const letters = core ? lyricUnits(core) : [];
      const shift = letters.length < 2 ? 0 : (alignment === 'first' ? 1 : -1) *
        (measured(core,'lyric',face).width - measured(alignment === 'first' ? letters[0] : letters.at(-1)!,'lyric',face).width)/2;
      return { ...m, left:plain.left-shift, right:plain.right+shift,
        draw: (el: ElementSelection, x: number, y: number) => formatted(el, x + plain.dx + shift, y, word, 'lyric') };
    }
    const { parts, label } = subdivision(rhythm.weights);
    const level = rhythm.hidden ? 0 : Math.max(...parts.map(p => p.depth));
    const extra = rhythm.hidden ? 0 : level * 3 + (label ? 11 : 1);
    let offset = 0, edge = 0;
    const units = lyricUnits(word).map((unit, i) => {
      const start = offset;
      offset += unit.length;
      const format = { ...face, align: 'middle' as const, runs: face?.runs?.filter(r => r.to > start && r.from < offset)
        .map(r => ({...r, from: Math.max(0, r.from-start), to: Math.min(unit.length, r.to-start)})) };
      const width = measured(unit, 'lyric', format).width;
      const sides = lyricSides(unit, width, format);
      const half = Math.max(width/2, 3);
      const cx = edge + half + (rhythm.shifts?.[i] ?? 0);
      const right = cx + half + (parts[i].dotted && !rhythm.hidden ? 4 : 0);
      edge = right + (rhythm.gap ?? 2);
      return {unit, cx, format, left: cx-half, right, dx: sides.dx, ...parts[i]};
    });
    const left = Math.min(...units.map(u => u.left)), right = Math.max(...units.map(u => u.right));
    const align = alignment ?? (rhythm.center ? 'center' : 'first');
    const idx = align === 'last' ? units.length-1 : 0;
    const origin = align === 'center' ? (units[0].cx - units[0].dx + units.at(-1)!.cx - units.at(-1)!.dx)/2 :
      units[idx].cx - units[idx].dx - (rhythm.shifts?.[idx] ?? 0);
    const padding = label && !rhythm.hidden ? Math.max(0, (label.length*6 - (right-left))/2) : 0;
    return { left: origin-left+padding, right: right-origin+padding, ascent: m.ascent, descent: m.descent+extra,
      draw: (el: ElementSelection, x: number, y: number) => {
        const base = x-origin, top = y + m.descent + 2;
        const letters = units.map((u,i) => {
          let ink = formatted(el, base+u.cx, y, u.unit, 'lyric', 'middle', u.format);
          if (!rhythm.hidden) {
            for (let j=1;j<=u.depth;j++) {
              const end = units[i+1]?.depth >= j ? units[i+1].left : u.right;
              ink += line(base+u.left, top+3*(j-1), base+end, top+3*(j-1), 'lyric-beam');
            }
            if (u.dotted) ink += '<circle class="lyric-dot" r="1.15" cx="'+(base+u.right-2)+'" cy="'+(y-m.ascent*.35)+'"/>';
          }
          return '<g data-lyric-unit="'+i+'">'+ink+'</g>';
        });
        if (label && !rhythm.hidden) letters.push('<text text-anchor="middle" font-size="9" x="'+(base+(left+right)/2)+'" y="'+(top+level*3+7)+'">'+label+'</text>');
        return letters.join('');
      } };
  };
  const hyphenRoom = measured('-', 'lyric').width + 4;
  const nextSyllable = new Map<string, number>();
  const followsHyphen = new Set<string>();
  for (const [, laneTokens] of byLane) {
    const previous = new Map<number, { key: string; joins?: boolean }>();
    for (const token of laneTokens) if (!token.continuation) for (const verse of noteVerses(token.note)) {
      if (!verse.text) continue;
      const element = markOf(token, 'lyric', verse.number);
      if (appearance(element)?.visible === false) continue;
      const key = appearanceKey(element);
      const prior = previous.get(verse.number);
      if (prior?.joins) { nextSyllable.set(prior.key, token.at); followsHyphen.add(key); }
      previous.set(verse.number, { key, joins: verse.syllabicNext });
    }
  }
  const textPick = (token: Token, field: 'interNoteText' | 'text' | 'rehearsal', extension?: number): ElementSelection =>
    ({ kind: 'mark', id: token.note.id, field, extension });
  const leadingText = (token: Token, value: string | undefined, extension?: number) => {
    if (!value) return;
    const pick = textPick(token, 'interNoteText', extension);
    const look = appearance(pick);
    const face = look?.text;
    return { value, pick, side: look?.noteSide === 'right' ? 1 : -1, align: face?.align ?? 'middle', ...measured(value, 'expression', face) };
  };
  const leadingGap = 3;
  let seenNames = new Set<string>();
  let previousSolo: string | undefined;
  const nameAt = (lane: Lane, at: number): Extract<ElementSelection, { kind: 'lane-name' }> =>
    ({ kind: 'lane-name', lane: lane.id, at, field: seenNames.has(lane.id) ? 'shortName' : 'name' });
  const barsByStart = new Map(measures.map(bar => [bar.start, bar]));
  const labelText = (lane: Lane, at: number) => laneNameValue(lane, nameAt(lane, at).field, barsByStart.get(at));
  const nameWidth = (lane: Lane, at: number) => measured(labelText(lane, at), 'lane', laneNameFormat(lane, nameAt(lane, at).field, barsByStart.get(at))).width;
  const labelWidth = (lane: Lane, at: number) => Math.min(105, nameWidth(lane, at));
  const labelGutter = (at: number, roots: Lane[], bracketWidth: number, positioned = true) => {
    const names = roots.filter(lane => occupies(nameAt(lane, at)));
    if(!names.length)return bracketWidth+5;
    const natural = Math.max(25, ...names.map(lane => labelWidth(lane, at) + 23));
    return natural + bracketWidth + (positioned ? Math.max(0, ...names.map(lane => (placement(nameAt(lane, at)).x ?? 0) - 3)) : 0);
  };
  const divisionsAt = new Map<number, Set<string>>();
  const divisionGroups = new Map<number, Set<string>>();
  for (const lane of score.lanes) if (lane.parent) for (const side of ['start', 'end'] as const) {
    const at = lane[side]!;
    if (!occupies({ kind: 'divisi-brace', lane: lane.parent, at, side })) continue;
    const divisions = divisionsAt.get(at) ?? new Set<string>();
    divisions.add(side);
    divisionsAt.set(at, divisions);
    const groups = divisionGroups.get(at) ?? new Set<string>();
    groups.add(lane.parent);
    divisionGroups.set(at, groups);
  }
  const chordStep = style.digit.size * chordScale + engraving.chordGap;
  const glyphCache = new Map<Token, ReturnType<typeof glyphs>>();
  const tokenGlyphs = (token: Token) => {
    let result = glyphCache.get(token);
    if (!result) {
      result = glyphs(token, laneMap.get(token.note.lane)!, score, measures[token.measure].tonic, chordStep, measures);
      glyphCache.set(token, result);
    }
    return result;
  };
  const graceSize = style.digit.size * engraving.gracePercent / 100;
  const graceGap = (side: GraceSide) => side === 'before' ? engraving.graceBefore : engraving.graceAfter;
  function rollShape(x:number,top:number,h:number,up:boolean,scale:number){
    const count=Math.max(2,Math.round(h/5));
          const step=(h-3)/count;
          const wave=Array.from({length:count},()=>`c-5 ${step/3} 5 ${step*2/3} 0 ${step}`).join('');
          return `<g transform="translate(${x} ${up?top:top+h}) scale(${scale} ${up?1:-1})"><path class="solid" d="M0 0l-3 5h6Z"/><path stroke-width="1.5" stroke="currentColor" fill="none" d="M0 3${wave}"/><rect width="8" x="-4" height="${h}" fill="transparent"/></g>`;
  }
  const graceLayout = (token: Token, side: GraceSide) => {
    if ((!token.note.pitches.length && !token.note.unpitched) || (side === 'before' ? token.continuation : tickEnd(token) !== tickEnd(token.note))) return;
    const group = token.note.grace?.[side];
    const caret = graceCaret?.id === token.note.id && graceCaret.side === side ? graceCaret : undefined;
    if (!group?.notes.length && !caret) return;
    let width = 0;
    const notes = group?.notes ?? [];
    const measure = measures[token.measure];
    const rhythms = graceRhythm(notes, measure.pickup ? measure.meter : measure.actualMeter ?? measure.meter);
    const events = notes.map((event, index) => {
      const picks = event.pitches.map((_, index) => ({ kind: 'grace', id: token.note.id, side, note: event.id, index }) as const);
      const signs = accidentals.graces.get(event) ?? [];
      const roll=event.customMarks?.some(m=>m.technique?.startsWith('roll-'))?7:0;
      const left = roll + graceSize * .32 + (signs.some(sign => sign !== undefined) ? graceSize * .74 : 0);
      const right = graceSize * .32 + (event.dots ?? 0) * 2.5;
      const center = width + left;
      width += left + right + (index < notes.length - 1 ? engraving.graceBetween : 0);
      return { event, picks, signs, center, left, right, ...rhythms[index] };
    });
    const nominal = Math.max(width, caret ? graceSize : 0);
    const alignment = side === 'before' ? -nominal : 0;
    let edge = -Infinity;
    for (const item of events) {
      item.center = Math.max(edge + item.left, item.center + alignment + (group?.layout?.x?.[item.event.id] ?? 0));
      edge = item.center + item.right + .5;
    }
    const extent = events.length ? side === 'before' ? Math.max(0, events[0].left - events[0].center) :
      Math.max(0, edge - .5) : nominal;
    return { events, width: extent, caret, nominal, dy: group?.layout?.y ?? 0 };
  };
  const byMeasure = new Map<number, Token[]>();
  for (const token of tokens) {
    if (!byMeasure.has(token.measure)) byMeasure.set(token.measure, []);
    byMeasure.get(token.measure)!.push(token);
  }
  const endingsWithTimes = (score.endings ?? []).map((ending, index) => ({ ending, index, ...endingRange(ending, measures) }));
  const extensions = lyricExtensions(prepared);
  const roomAt = new Map<number, { width: number; lane?: string }[]>();
  const reserveRoom = (at: number, width: number, lane?: string) => {
    const rooms = roomAt.get(at) ?? [];
    rooms.push({ width, lane });
    roomAt.set(at, rooms);
  };
  for (const { ending, from, to } of endingsWithTimes) if (ending.start === ending.end && to === measures[ending.end].end)
    reserveRoom(from, ending.passes.join(',').length * 7 + 16);
  for (const link of links) if (link.toAt !== undefined && link.toAt === measures[link.from.measure].end) {
    reserveRoom(link.fromAt ?? link.from.at, 16, link.from.note.lane);
  }
  const parentId = (lane: Lane) => lane.parent ?? lane.id;
  const printed = (element: ElementSelection) => appearance(element)?.visible !== false;
  const contentByMeasure = measures.map(bar => new Set((byMeasure.get(bar.index) ?? []).filter(token => {
    if (token.note.pitches.length || token.note.unpitched || token.note.placeholder) return true;
    if (token.continuation) return false;
    const marks = ['dynamic', 'text', 'interNoteText', 'rehearsal', 'breath', 'staccato', 'tenuto', 'fermata', 'accent'] as const;
    return marks.some(field => token.note[field] && printed(markOf(token, field))) ||
      noteVerses(token.note).some(verse => (verse.text || verse.extend) && printed(markOf(token, 'lyric', verse.number)));
  }).map(token => token.note.lane)));
  const registerContent = (lane: string, from: number, to: number) => {
    const first = measureAt(measures, from)?.index ?? measures.length;
    for (let i = first; i < measures.length && measures[i].start <= to; i++) contentByMeasure[i].add(lane);
  };
  for (const [lane, marks] of timeMarksByLane) for (const mark of marks) {
    if (mark.kind === 'comment' && !mark.printable || !printed({ kind: 'time-mark', id: mark.id })) continue;
    const final = measures.at(-1)!.end;
    const from = mark.at === final ? final - 1e-6 : mark.at;
    registerContent(lane, from, mark.kind === 'symbol' && mark.end !== undefined ? mark.end - 1e-6 : from);
  }
  for (const link of links) if (printed(linkOf(link)))
    registerContent(link.from.note.lane, link.fromAt ?? link.from.at, link.toAt ?? link.to.at);
  for (const [lane, fragments] of extensions) for (const fragment of fragments)
    if (printed({ kind: 'mark', field: 'lyric-extension', id: fragment.id, verse: fragment.verse }))
      registerContent(lane, fragment.at, fragment.end);
  const primary = score.lanes.filter(lane => !lane.parent);
  function projection(first: number, last: number) {
    const start = measures[first].start, end = measures[last].end;
    const voice = systemVisibility(score, first, last, start, end, lane => {
      for (let i = first; i <= last; i++) if (contentByMeasure[i].has(lane.id)) return true;
      return false;
    });
    const visible = new Set(voice.visible.map(lane => lane.id));
    const ids = new Set(voice.visible.map(parentId));
    const roots = primary.filter(lane => ids.has(lane.id));
    const centers=new Map<string,Lane>();
    const names:Lane[]=[];
    for(const lane of roots){
      const first=names.at(-1);
      if(first&&lane.groupLabel&&first.groupLabel?.id===lane.groupLabel.id)centers.set(first.id,lane);
      else if(roots.length!==1||previousSolo!==lane.id||lane.groupLabel)names.push(lane);
    }
    const brackets = systemBrackets(score, first, last);
    const projected = (roots.length > 1 ? brackets.items : []).flatMap(item => {
      const a = primary.findIndex(lane => lane.id === item.top), b = primary.findIndex(lane => lane.id === item.bottom);
      if (a < 0 || b < 0) return [];
      const members = primary.slice(Math.min(a, b), Math.max(a, b) + 1).filter(lane => ids.has(lane.id));
      if (!members.length || item.piano&&members.length!==2 || item.id === 'choir' && members.length === 1 && item.top !== item.bottom) return [];
      return [{ item, top: roots.indexOf(members[0]), bottom: roots.indexOf(members.at(-1)!) }];
    });
    const profiles = projected.map(({ item, top, bottom }) => ({ type: item.type, y1: top * 28, y2: bottom * 28 + 23,
      layout: item.appearance?.layout !== false, offset: clamp(item.appearance?.placement?.x ?? 0, -3, 3) }));
    const slots = bracketPositions(profiles);
    const bracketWidth = Math.max(0, ...slots.map((x, i) => profiles[i].layout ? -x - (profiles[i].type === 'brace' ? 5 : 10) : 0));
    return { voice, visible, roots, names, centers, projected, conflicts: brackets.conflicts, bracketWidth };
  }
  type SystemProjection = ReturnType<typeof projection>;
  type EdgeGap = { gap: typeof horizontalEdges[number]; offset: number };
  const staffOffsets = (shown: SystemProjection, first: number, last: number) => {
    const profiles = shown.projected.map(({ item, top, bottom }) => {
      const element = { kind: 'staff-bracket', id: item.id, first, last } as const;
      return { type: item.type, y1: top * 28, y2: bottom * 28 + 23,
        layout: occupies(element), offset: clamp(placement(element).x ?? 0, -3, 3) };
    });
    const offsets = bracketPositions(profiles);
    return new Map<string, number>([['staff-guide', -2 + (placement({kind:'staff-guide',index:first}).x ?? 0)], ...shown.projected.map(({ item }, i) => [item.id, offsets[i]] as const)]);
  };
  function measureDiagram(measure: typeof measures[number], spacing: Spacing, shown: SystemProjection, edgeGaps: EdgeGap[]) {
    const local = (byMeasure.get(measure.index) ?? []).filter(token => shown.visible.has(token.note.lane));
    const braceGroups = (at: number) => new Set(shown.voice.visible.filter(lane => lane.parent &&
      (lane.start === at && occupies({ kind: 'divisi-brace', lane: lane.parent, at, side: 'start' }) ||
        lane.end === at && occupies({ kind: 'divisi-brace', lane: lane.parent, at, side: 'end' }))).map(lane => lane.parent));
    const visibleBraces = (at: number) => ({
      start: shown.voice.visible.some(lane => lane.parent && lane.start === at && occupies({ kind: 'divisi-brace', lane: lane.parent, at, side: 'start' })),
      end: shown.voice.visible.some(lane => lane.parent && lane.end === at && occupies({ kind: 'divisi-brace', lane: lane.parent, at, side: 'end' }))
    });
    const extents = new Map<number, { left: number; right: number }>();
    const physical = new Map<number, { left: number; right: number }>();
    const physicalRoom = (at: number, left: number, right: number) => {
      const old = physical.get(at);
      physical.set(at, { left: Math.max(old?.left ?? 0, left), right: Math.max(old?.right ?? 0, right) });
    };
    const rhythm = new Map<string, { at: number; lane?: string; mode: 'full' | 'half' | 'none'; left: number; right: number; fullLeft: number; fullRight: number; token: Token }>();
    const laneOrder = new Map<string, Map<string, { left: number; right: number }>>();
    const lyricLines = new Map<string, { at: number; anchor: string; left: number; right: number; joins: boolean; follows: boolean }[]>();
    const precedingBrace = new Set<string>();
    for (const tick of divisionGroups.keys()) if (tick > measure.start && tick <= measure.end) {
      const at = local.reduce((last, token) => {
        const final = token.tail.at(-1) ?? token.at;
        return final < tick ? Math.max(last, final) : token.at < tick ? Math.max(last, token.at) : last;
      }, -Infinity);
      if (Number.isFinite(at)) for (const parent of braceGroups(tick)) precedingBrace.add(parent + ':' + at);
    }
    const include = (token: Token, at: number, left: number, right: number) => {
      const lane = token.note.lane;
      const mode = alignmentOf(score, measure, token, at);
      const key = mode === 'none' ? JSON.stringify([lane, at]) : String(at);
      const item = rhythm.get(key) ?? { at, lane: mode === 'none' ? lane : undefined, mode, left: 0, right: 0, fullLeft: 0, fullRight: 0, token };
      item.left = Math.max(item.left, left); item.right = Math.max(item.right, right);
      if (mode === 'full') {
        item.mode = 'full'; item.fullLeft = Math.max(item.fullLeft, left); item.fullRight = Math.max(item.fullRight, right);
      }
      rhythm.set(key, item);
      const order = laneOrder.get(lane) ?? new Map();
      const extent = order.get(key);
      order.set(key, { left: Math.max(extent?.left ?? 0, left), right: Math.max(extent?.right ?? 0, right) });
      laneOrder.set(lane, order);
      const previous = extents.get(at);
      extents.set(at, { left: Math.max(previous?.left ?? 0, left), right: Math.max(previous?.right ?? 0, right) });
      return key;
    };
    // Reserve one column for all prefixes covered by the same brace.
    const noteInk = new Map<Token, { left: number; right: number; graceLead: number; graceTrail: number }>();
    for (const token of local) {
      for (const at of [token.at, ...token.tail]) include(token, at, spacing.note, spacing.note);
      if (!token.continuation) for (const verse of noteVerses(token.note)) {
        const element = markOf(token, 'lyric', verse.number);
        if (!verse.text || !occupies(element)) continue;
        const x = placement(element).x ?? 0;
        const face = appearance(element)?.text;
        const sides = lyricLayout(verse.text, face, verse.rhythm, verse.align);
        const col=captionSpace(token,verse.number,sides.left,sides.right,face);
      const extraLeft=col.before+col.prefixWidth-sides.left, extraRight=col.after-sides.right;
        const id = appearanceKey(element);
        const key = `${token.note.lane}:${verse.number}`;
        const words = lyricLines.get(key) ?? [];
        const anchor = include(token, token.at, 0, 0);
        words.push({ at: token.at, anchor, left: sides.left - x+extraLeft, right: sides.right + x+extraRight,
          joins: nextSyllable.has(id), follows: followsHyphen.has(id) });
        lyricLines.set(key, words);
        const lane = laneMap.get(token.note.lane)!;
        const parent = lane.parent ?? lane.id;
        const before = divisionGroups.has(token.at) && braceGroups(token.at).has(parent);
        const after = precedingBrace.has(parent + ':' + token.at);
        if (before || after) include(token, token.at, before ? sides.left - x : 0, after ? sides.right + x : 0);
      }
      for (const at of token.tail) physicalRoom(at, 5, 5);
      const accidentalLeft = Math.max(0, ...tokenGlyphs(token)!.map(({ pitch, index }) => {
        const element = markOf(token, 'accidental', undefined, index);
        const ink = signInk(token,pitch,index,digitHalf);
        return occupies(element) && signAt(token, index, token.at===measure.start) ? ink.gap + ink.width - Math.min(0, placement(element).x ?? 0) : 0;
      }));
      const roll=!token.continuation&&token.note.customMarks?.some(m=>m.technique?.startsWith('roll-')&&occupies({kind:'custom-symbol',id:m.id,note:token.note.id}))?10:0;
      const left = Math.max(spacing.note, accidentalLeft+roll, digitHalf+roll);
      const right = Math.max(spacing.note, digitHalf, token.dots ? 12 + (token.dots - 1) * 4 : 0);
      const graceLead = Math.max(digitHalf, accidentalLeft)+roll + graceGap('before');
      const graceTrail = Math.max(digitHalf, token.dots ? 10.5 + (token.dots - 1) * 4 : 0) + graceGap('after');
      include(token, token.at, left, right);
      const beforeGrace = graceLayout(token, 'before');
      const afterGrace = graceLayout(token, 'after');
      const afterAt = token.tail.at(-1) ?? token.at;
      const leadingInk = beforeGrace ? Math.max(left, graceLead + beforeGrace.width) : left;
      const trailingInk = afterGrace && afterAt === token.at ?
        Math.max(right, graceTrail + afterGrace.width) : right;
      if (beforeGrace || afterGrace) include(token, token.at, leadingInk, trailingInk);
      if (afterGrace && afterAt !== token.at) include(token, afterAt, spacing.note, 5 + afterGrace.width + graceGap('after'));
      const actualLeft = Math.max(accidentalLeft+roll, digitHalf+roll, beforeGrace ? graceLead + beforeGrace.width : 0);
      const actualRight = Math.max(digitHalf, token.dots ? 12 + (token.dots - 1) * 4 : 0,
        afterGrace && afterAt === token.at ? graceTrail + afterGrace.width : 0);
      physicalRoom(token.at, actualLeft, actualRight);
      if (afterGrace && afterAt !== token.at) physicalRoom(afterAt, 5, 5 + afterGrace.width + graceGap('after'));
      noteInk.set(token, { left: leadingInk, right: trailingInk, graceLead, graceTrail });
      for (const { at, words, extension } of textAnchors(token)) {
        const leading = leadingText(token, words.interNoteText, extension);
        if (!leading || !occupies(leading.pick)) continue;
        const extra = leading.width + 2 * leadingGap + Math.max(0, -leading.side * (placement(leading.pick).x ?? 0));
        physicalRoom(at, (extension === undefined ? actualLeft : 5) + (leading.side < 0 ? extra : 0),
          (extension === undefined ? actualRight : 5 + (afterGrace && at === afterAt ? afterGrace.width + graceGap('after') : 0)) +
          (leading.side > 0 ? extra : 0));
        const dash = Math.max(5, spacing.note);
        include(token, at, (extension === undefined ? leadingInk : dash) + (leading.side < 0 ? extra : 0),
          (extension === undefined ? trailingInk : Math.max(dash, 5 + (afterGrace && at === afterAt ? afterGrace.width + graceGap('after') : 0))) + (leading.side > 0 ? extra : 0));
      }
    }
    const ink = new Map([...extents].map(([at, extent]) => [at, extent.left]));
    for (const [at, extent] of extents) {
      const braces = divisionsAt.has(at) ? visibleBraces(at) : undefined;
      const count = Number(!!braces?.start) + Number(at !== measure.start && !!braces?.end);
      if (count) extent.left += at === measure.start ? 10 : 14 * count + 4;
    }
    const anchors = [...rhythm].sort(([, first], [, second]) => first.at - second.at);
    const columns = anchors.map(([, item]) => [item.at, { left: item.lane ? item.left : extents.get(item.at)!.left, right: item.right }] as const);
    const relaxed = anchors.some(([, item]) => item.mode !== 'full');
    const previous = measures[measure.index - 1];
    const showKey = !measure.keyHidden && (measure.index ? !sameKey(previous.key, measure.key) || !!score.measures[measure.index].key : !titleSignature(score, 'key') && (!!score.measures[0].key||(score.measures[measure.index]?.keyStyle?.keyPosition??score.rules?.keyPosition)==='inline'));
    const showMeter = !measure.meterHidden && !!score.measures[measure.index].meter && (measure.index > 0 || !titleSignature(score, 'meter'));
    const keyLabel = showKey ? keyCaption(score,measure.key,undefined,measure.index) : '';
    const meterLabel = showMeter ? meterNumerator(measure.meter) : '';
    const keyWidth = keyLabel ? keyInk(keyLabel).width + 7 : 0;
    const meterWidth = showMeter ? meterWidthOf(meterLabel, measure.meter.denominator) : 0;
    const left = boundaryAt(score, measure.index);
    const right = boundaryAt(score, measure.index + 1);
    const inset = spacing.bar + (measure.keyAppearance?.layout === false ? 0 : keyWidth) + (measure.meterAppearance?.layout === false ? 0 : meterWidth) +
      (startsRepeat(left.style) && left.appearance?.layout !== false ? 10 : 0);
    const rightSpace = right.appearance?.layout === false ? 0 : endsRepeat(right.style) ? 10 : right.style === 'double' || right.style === 'final' ? 3 : 0;
    const gaps = [inset, ...columns.map(([, extent]) => extent.right)];
    columns.forEach(([, extent], i) => { gaps[i] += extent.left; });
    const closingBraceGap = divisionsAt.has(measure.end) && visibleBraces(measure.end).end ? 10 : 0;
    gaps[gaps.length - 1] += spacing.bar + rightSpace + closingBraceGap;
    const last = gaps.length;
    const indexes = new Map(anchors.map(([key], i) => [key, i + 1]));
    const additional: ColumnGap[] = [];
    if (relaxed) {
      const endInset = spacing.bar + rightSpace + closingBraceGap;
      gaps.fill(-Infinity);
      let shared = 0;
      let strict = 0;
      let priorRight = 0;
      for (const [[, item], i] of anchors.map((item, index) => [item, index + 1] as const)) {
        const brace = (divisionsAt.has(item.at) ? visibleBraces(item.at) : undefined);
        const count = Number(!!brace?.start) + Number(item.at !== measure.start && !!brace?.end);
        const extra = !count ? 0 : item.at === measure.start ? 10 : 14 * count + 4;
        additional.push({ from: 0, to: i, width: inset + item.left + extra },
          { from: i, to: last, width: item.right + endInset });
        if (item.mode !== 'none') {
          if (shared) additional.push({ from: shared, to: i, width: extra });
          shared = i;
        }
        if (item.mode === 'full') {
          if (strict) additional.push({ from: strict, to: i, width: priorRight + item.fullLeft + extra });
          strict = i; priorRight = item.fullRight;
        }
      }
      for (const order of laneOrder.values()) {
        const sorted = [...order].sort(([a], [b]) => indexes.get(a)! - indexes.get(b)!);
        for (let i = 1; i < sorted.length; i++) {
          const [before, previous] = sorted[i - 1], [after, current] = sorted[i];
          additional.push({ from: indexes.get(before)!, to: indexes.get(after)!, width: previous.right + current.left });
        }
      }
      if (!anchors.length) additional.push({ from: 0, to: last, width: inset + endInset });
    }
    if (score.measureNumbers !== 'hide' && measure.numberDisplay !== 'hide') {
      const width = measured(String(measure.number), 'measureNumber').width;
      additional.push({ from: 0, to: last, width: width + 3 });
    }
    for (const words of lyricLines.values()) {
      words.sort((a, b) => a.at - b.at);
      for (const [i, word] of words.entries()) {
        const column = indexes.get(word.anchor)!;
        if (word.left > 0 || word.follows) additional.push({ from: 0, to: column, width: word.left + (!i && word.follows ? hyphenRoom / 2 : 2) });
        if (word.right > 0 || word.joins) additional.push({ from: column, to: last, width: word.right + (i === words.length - 1 && word.joins ? hyphenRoom : 2) });
        if (i) {
          const previous = words[i - 1];
          additional.push({ from: indexes.get(previous.anchor)!, to: column, width: previous.right + word.left +
            (previous.joins && word.follows ? hyphenRoom : 4) });
        }
      }
    }
    for (const [key, item] of anchors) for (const room of roomAt.get(item.at) ?? [])
      if (!room.lane || shown.visible.has(room.lane) && (!item.lane || item.lane === room.lane))
        additional.push({ from: indexes.get(key)!, to: last, width: room.width });
    const slots = [{ kind: 'bar', at: measure.start, lane: undefined },
      ...anchors.map(([, item]) => ({ kind: 'beat', at: item.at, lane: item.lane })),
      { kind: 'bar', at: measure.end, lane: undefined }];
    const grouped = new Map<string, { from: number; to: number; items: LayoutGap[] }>();
    for (const gap of measureGapIndex.get(measure.index) ?? []) {
      const from = slots.findIndex(item => item.kind === gap.from.kind && item.at === gap.from.at && item.lane === gap.from.lane);
      const to = slots.findIndex(item => item.kind === gap.to.kind && item.at === gap.to.at && item.lane === gap.to.lane);
      if (from < 0 || to <= from) continue;
      const lane = gap.from.lane ?? gap.to.lane ?? gap.lane;
      if (slots.slice(from + 1, to).some(item => !item.lane || item.lane === lane)) continue;
      const key = from + ':' + to;
      const group = grouped.get(key) ?? { from, to, items: [] };
      group.items.push(gap);
      grouped.set(key, group);
    }
    const intervals = [...grouped.values()].map(({ from, to, items }) => ({ from, to, resolved: activeGaps(items) }));
    const customGaps = new Map(intervals.filter(item => item.to === item.from + 1 && item.resolved.participating).map(item => [item.from, item.resolved]));
    for (const { from, to, resolved } of intervals) {
      if (!resolved.participating) continue;
      const left = slots[from], right = slots[to];
      const safe = (left.kind === 'bar' ? inset - spacing.bar : physical.get(left.at)?.right ?? digitHalf) +
        (right.kind === 'bar' ? rightSpace + closingBraceGap : physical.get(right.at)?.left ?? digitHalf) + 2;
      if (to !== from + 1) additional.push({ from, to, width: Math.max(safe, resolved.value) });
      // Existing lyric, brace and independent-voice collision bounds are still applied separately.
      else gaps[from] = divisionsAt.has(left.at) || divisionsAt.has(right.at) ? Math.max(gaps[from], resolved.value) :
        Math.max(safe, resolved.value);
    }
    for (const edge of ['first-note', 'right-margin'] as const) {
      const entries = edgeGaps.filter(item => item.gap.edge === edge);
      if (!entries.length || !anchors.length) continue;
      const at = edge === 'first-note' ? 0 : slots.length - 2;
      const physicalExtent = edge === 'first-note' ? (physical.get(slots[1].at)?.left ?? digitHalf) + inset - spacing.bar + 2 :
        (physical.get(slots[at].at)?.right ?? digitHalf) + rightSpace + closingBraceGap + 2;
      const byStaff = new Map<string, EdgeGap[]>();
      for (const item of entries) {
        const key = item.gap.staff ?? '';
        const group = byStaff.get(key) ?? [];
        group.push(item);
        byStaff.set(key, group);
      }
      const active = [...byStaff.values()].map(group => ({
        resolved: activeGaps(group.map(item => item.gap)), offset: group[0].offset
      })).filter(item => item.resolved.participating);
      if (!active.length) continue;
      const distance = Math.max(physicalExtent, ...active.map(item => item.resolved.value + item.offset));
      gaps[at] = customGaps.has(at) ? Math.max(gaps[at], distance) : distance;
      customGaps.set(at, activeGaps(entries.map(item => item.gap)));
    }
    const { width, fromStart, toEnd } = columnGeometry(gaps, additional);
    const centers = fromStart.map((first, i) => (first + width - toEnd[i]) / 2);
    const braces = [...new Map(shown.voice.visible.flatMap(lane => lane.parent ?
      (['start', 'end'] as const).flatMap(side => {
        const at = lane[side]!;
        if (at < measure.start || at > measure.end || side === 'start' && at === measure.end ||
          side === 'end' && at === measure.start) return [];
        const element = { kind: 'divisi-brace', lane: lane.parent!, at, side } as const;
        return [[appearanceKey(element), element] as const];
      }) : [])).values()];
    return { ...measure, fold:0, width, columns, anchors, relaxed, laneOrder, ink, noteInk, keyLabel, keyWidth, meterLabel, meterWidth, gaps, additional, centers, fromStart, toEnd, braces, inset, rightSpace, customGaps, intervals };
  }
  type Diagram = ReturnType<typeof measureDiagram>;
  const diagrams = new Map<string, Diagram>();
  function diagramAt(index: number, spacing: Spacing, shown: SystemProjection, edgeGaps: EdgeGap[] = []) {
    const key = JSON.stringify([index, spacing.note, spacing.bar, [...shown.visible], edgeGaps.map(({ gap, offset }) => [gap.id, offset])]);
    let diagram = diagrams.get(key);
    if (!diagram) {
      diagram = measureDiagram(measures[index], spacing, shown, edgeGaps);
      diagrams.set(key, diagram);
    }
    return diagram;
  }
  const lineBreakAt = linePlanner(score, measures);
  let restartFrom = -1;
  // Keep original bars and time anchors even when consecutive silent bars share one sign.
  const folding=score.rules?.collapsible || score.measures.some(m=>m.foldSettings?.enabled);
  const blocked=foldBlocks(score,measures);
  function foldRests(group:Diagram[],shown:SystemProjection){
    if(!folding)return;
    const canFold=(bar:Diagram)=>{
      const m=score.measures[bar.index];
      return (m.foldSettings?.enabled??score.rules?.collapsible)&&!blocked(bar.index,shown.visible)&&!bar.keyWidth&&!bar.meterWidth&&
        !bar.customGaps.size&&!bar.intervals.length&&!bar.braces.length&&
        ![...shown.visible].some(l=>contentByMeasure[bar.index].has(l))&&
        !(byMeasure.get(bar.index)??[]).some(t=>shown.visible.has(t.note.lane)&&(measureNoteHasContent(t.note)||t.bars||t.dots));
    };
    for(let i=0;i<group.length;){
      const first=i++;
      if(!canFold(group[first]))continue;
      while(i<group.length && group[i].length===group[first].length && canFold(group[i])
        && !score.measures[group[i].index].meter&&!score.measures[group[i].index].key
        && boundaryAt(score,group[i].index).style==='normal'&&!boundaryAt(score,group[i].index).fermata)i++;
      const count=i-first;
      const config=score.measures[group[first].index].foldSettings;
      if(count<(score.rules?.minRests??2))continue;
      for(let k=first;k<i;k++){
        const bar=group[k],width=(config?.width??52)/count+6,scale=width/bar.width;
        group[k]={...bar,fold:k===first?count:-1,width,centers:bar.centers.map(x=>x*scale),
          gaps:bar.gaps.map(g=>g*scale),additional:bar.additional.map(g=>({...g,width:g.width*scale}))};
      }
    }
  }
  function meterPreview(next:number) {
    const m=measures[next];
    if(!(score.measures[next]?.caution??score.rules?.cautionMeter) || !m || !score.measures[next].meter || m.meterHidden || m.meterAppearance?.visible===false)return 0;
    return meterWidthOf(meterNumerator(m.meter),m.meter.denominator)+8;
  }
  function systemAt(from: number, spacing: Spacing, marginLeft: number, right: number) {
    const candidate = (last: number) => {
      const shown = projection(from, last);
      const limit = Math.max(25, right - marginLeft - 60);
      const natural = labelGutter(measures[from].start, shown.names, shown.bracketWidth);
      const lastNote = horizontalEdges.some(gap => gap.edge === 'right-margin')
        ? diagramAt(last, spacing, shown).anchors.at(-1)?.[1].at : undefined;
      const offsets = horizontalEdges.length ? staffOffsets(shown, from, last) : new Map<string, number>();
      const edges = horizontalEdges.flatMap<EdgeGap>(gap => {
        if (gap.edge === 'right-margin') return lastNote === gap.from.at ? [{ gap, offset: 0 }] : [];
        const offset = offsets.get(gap.staff ?? 'staff-guide');
        return offset !== undefined && gap.from.at === measures[from].start ? [{ gap, offset }] : [];
      });
      const leftTargets = new Map<string, EdgeGap[]>();
      for (const item of edges) if (item.gap.edge === 'left-margin') {
        const key = item.gap.staff ?? 'staff-guide';
        const group = leftTargets.get(key) ?? [];
        group.push(item);
        leftTargets.set(key, group);
      }
      const leftValues = [...leftTargets.values()].map(group => ({ gap: activeGaps(group.map(item => item.gap)), offset: group[0].offset }))
        .filter(item => item.gap.participating);
      const safety = shown.names.length ? natural : shown.bracketWidth + 5;
      const left = marginLeft + Math.min(limit, leftValues.length ? Math.max(safety, ...leftValues.map(item => item.gap.value - item.offset)) : natural);
      const group = measures.slice(from, last + 1).map(bar => diagramAt(bar.index, spacing, shown, edges.filter(({ gap }) =>
        gap.edge === 'first-note' && bar.index === from || gap.edge === 'right-margin' && bar.index === last)));
      foldRests(group,shown);
      return { group, shown, left, edges, width: group.reduce((total, bar) => total + bar.width, left+meterPreview(last+1)) };
    };
    let accepted = candidate(from);
    let overflow = false;
    for (let index = from + 1; index < measures.length; index++) {
      if (rowObjects.get(measures[index].start)?.some(item => item.layout)) break;
      const action = lineBreakAt(index, restartFrom);
      if (action === 'explicit' || action === 'rule') break;
      const next = candidate(index);
      if (next.width > right && action !== 'keep') { overflow = true; break; }
      accepted = next;
    }
    return { ...accepted, overflow, overfull: accepted.width > right };
  }
  // A note owns its rhythm and accidental, but not the markings or lyrics it carries.
  const inkAt=new Map<string,number>();
  if(score.appearance)for(const token of tokens)if(!token.continuation)inkAt.set(token.note.id,token.at);
  const inheritedInk=(el:ElementSelection)=>{
    if(!score.appearance)return;
    if(el.kind==='extension'||el.kind==='rhythm-detail'&&!el.side||el.kind==='mark'&&el.field==='accidental'){
      const at=inkAt.get(el.id);
      const index=el.kind==='mark'?el.pitch??0:0;
      if(at!==undefined)return score.appearance[appearanceKey({kind:'pitch',id:el.id,at,index})]?.color;
    }
  };
  const wrap = (element: ElementSelection, shape: string, picked: boolean, attributes?: string) => {
    const look=appearance(element), ink=look?.color??inheritedInk(element);
    return `<g${ink?' color="'+ink+'" data-ink="'+ink+'"':''} class="score-element${picked ? ' picked' : ''}${look?.visible === false ? ' score-invisible' : ''}" data-element="${escape(JSON.stringify(element))}"${attributes ? ' ' + attributes : ''}>${shape}</g>`;
  };
  const heightCache = new WeakMap<PageObject, Map<number, number>>();
  const objectHeight = (item: PageObject, width = item.width) => {
    if (item.kind === 'image'||item.shape) return item.height;
    const widths = heightCache.get(item) ?? new Map<number, number>();
    if (!widths.has(width)) {
      widths.set(width, layoutPageText(item, width, metrics).height);
      heightCache.set(item, widths);
    }
    return widths.get(width)!;
  };
  const objectDrawing = (item: PageObject, x: number, y: number, width = item.width, height = item.height) => {
    const pick = { kind: 'page-object', id: item.id } as const;
    const shape = drawPageObject(item, x, y, width, height, metrics, editor);
    if (item.decoration) return `<g class="page-decoration" data-decoration="${item.decoration}">${shape}</g>`;
    return wrap(pick, shape, selection?.kind === pick.kind && selection.id === pick.id);
  };
  const gapDrawing = (gap: LayoutGap, x1: number, y1: number, x2: number, y2: number,
    resolved = resolveGapConstraints([gap]), position?: 'page-top' | 'page-bottom') => {
    if (!editor) return '';
    const horizontal = gap.axis === 'horizontal';
    const distance = horizontal ? x2 - x1 : y2 - y1;
    const disabled = !gapParticipates(gap);
    const reason = disabled ? '不参与排版' : fixedGapReason(gap, resolved, distance);
    if (gap.reverse && !gap.exact) { [x1, x2] = [x2, x1]; [y1, y2] = [y2, y1]; }
    const direction = gap.reverse && !gap.exact ? -1 : 1;
    const end = (x: number, y: number) => horizontal ? `M${x} ${y - 4}v8` : `M${x - 4} ${y}h8`;
    const tip = gap.exact ? end(x2, y2) : horizontal
      ? `M${x2 - 5 * direction} ${y2 - 3}L${x2} ${y2}l${-5 * direction} 3`
      : `M${x2 - 3} ${y2 - 5 * direction}L${x2} ${y2}l3 ${-5 * direction}`;
    const shape = `<path class="gap-ink" d="M${x1} ${y1}L${x2} ${y2}${end(x1, y1)}${tip}"/>` +
      line(x1, y1, x2, y2, 'line-hit');
    const handle = (x: number, y: number, endpoint: string) =>
      `<circle class="gap-handle" data-gap-axis="${horizontal ? 'horizontal' : 'vertical'}" data-gap-end="${endpoint}" cx="${x}" cy="${y}" r="5"/>`;
    return wrap({ kind: 'layout-gap', id: gap.id },
      `<title>${gap.exact ? '精确间距' : '最小间距'} · 设定 ${gap.value}，实际 ${distance.toFixed(1)}${reason ? ' · ' + reason : ''}</title>` +
      `<g class="layout-gap${disabled ? ' inactive' : reason ? ' unmet' : ''}" data-gap-distance="${distance}" data-gap-reason="${reason}" data-minimum="${resolved.minimum}" data-requested="${gap.value}" data-gap-points="${[x1,y1,x2,y2]}"${position ? ` data-gap-position="${position}"` : ''}>${shape}${!disabled && gap.exact ? handle(x1,y1,'start') : ''}${disabled ? '' : handle(x2,y2,'end')}</g>`,
      selection?.kind === 'layout-gap' && selection.id === gap.id);
  };
  const signature = (index: number, field: 'key' | 'meter', shape: string, title = false) => {
    const pick = { kind: 'signature', index, field, header: title ? true : undefined } as const;
    return `<g class="signature${appearance(pick)?.visible === false ? ' score-invisible' : ''}" data-signature="${index}" data-signature-kind="${field}"${title ? ' data-title-signature=""' : ''}>${shape}</g>`;
  };
  function keyInk(value: string) {
    const accidental = /[♭♯]$/.test(value) ? value.at(-1)! : '';
    const base = accidental ? value.slice(0, -1) : value;
    if (!metrics) return { base, accidental, shift: base.length * 10, width: base.length * 10 + (accidental ? 10 : 0) };
    metrics.save();
    metrics.font = '700 17px Arial, sans-serif';
    metrics.textAlign = 'left';
    const letters = metrics.measureText(base);
    const symbol = accidental ? metrics.measureText(accidental) : undefined;
    metrics.restore();
    if (!symbol) return { base, accidental, shift: 0, width: letters.width };
    const shift = letters.actualBoundingBoxRight + .9 + symbol.actualBoundingBoxLeft;
    return { base, accidental, shift, width: shift + symbol.actualBoundingBoxRight };
  }
  function keyShape(x: number, y: number, value: string) {
    const { base, accidental, shift } = keyInk(value);
    return text(x, y, base, 'signature-key', 'start') +
      (accidental ? text(x + shift, y, accidental, 'signature-key', 'start') : '');
  }
  function pageHeading(top: number, left: number, right: number) {
    const boxes: InkBox[] = [];
    const placeHeading = (element: ElementSelection, box: InkBox, shape: string) => {
      const p = placement(element);
      const dx = clamp(p.x ?? 0, left - box.left, right - box.right);
      const related = boxes.filter(other => intersectsX(other, box.left + dx, box.right + dx));
      const limit = top - box.top;
      const gaps = related.map(other => [other.top - box.bottom - 2, other.bottom - box.top + 2] as [number, number]);
      const wanted = Math.max(limit, p.y ?? 0);
      const dy = legalY(wanted, [...gaps, [-Infinity, limit]]);
      if (occupies(element)) boxes.push(offsetBox(box, dx, dy));
      return shift(shape, dx, dy);
    };
    const add = (field: Extract<ElementSelection, { kind: 'header' }>['field'], value: string, x: number, y: number, css: string, height: number) => {
      const element = { kind: 'header', field } as const;
      const face = appearance(element)?.text;
      const role = field === 'title' ? 'title' : 'credit';
      if (face) height = Math.max(height, measured(value, role, face).ascent + 4);
      const width = face ? measured(value, role, face).width : widthOf(value) * height / 14;
      const align = face?.align ?? (css === 'meta' ? 'start' : field === 'title' || field === 'subtitle' ? 'middle' : 'end');
      if (face?.align) x = align === 'start' ? left : align === 'end' ? right : (left + right) / 2;
      const start = align === 'start' ? x : align === 'end' ? x - width : x - width / 2;
      const box = { left: start, right: start + width, top: y - height + 4, bottom: y + 4 };
      const shape = formatted(element, x, y, value, css, align);
      return wrap(element, placeHeading(element, box, shape), !input && selection?.kind === 'header' && selection.field === field);
    };
    const title = score.title || '未命名乐谱';
    const titleElement = { kind: 'header', field: 'title' } as const;
    const titleAscent = measured(title, 'title', appearance(titleElement)?.text).ascent;
    let y = top + (occupies(titleElement) ? Math.max(25, style.title.size - 6, titleAscent + 1) : 0);
    const center = (left + right) / 2;
    let drawing = add('title', title, center, y, 'score-title', style.title.size);
    for (const field of ['subtitle', 'lyricist', 'composer', 'arranger', 'credit'] as const) if (score[field]) {
      const baseline = y + Math.max(20, style.credit.size + 6);
      drawing += add(field, score[field], field === 'subtitle' ? center : right, baseline, 'credit', style.credit.size);
      if (occupies({ kind: 'header', field })) y = baseline;
    }
    y += 32;
    const initial = measures[0];
    const initialKey = titleSignature(score, 'key');
    const initialMeter = titleSignature(score, 'meter');
    const keyLabel = keyCaption(score,initial.key);
    const meterLabel = meterNumerator(initial.meter);
    const keyWidth = initialKey ? keyInk(keyLabel).width : 0;
    const meterWidth = initialMeter ? meterWidthOf(meterLabel, initial.meter.denominator) : 0;
    const mark = score.tempoMarks?.find(mark => mark.at === 0 && !isSwing(mark));
    const swing = score.tempoMarks?.find(mark => mark.at === 0 && isSwing(mark));
    const tempoCaption = mark ? tempoLabel(mark) : `♩=${score.tempo}`;
    const tempoWidth = mark ? measured(tempoCaption, 'expression', mark.appearance?.text).width : widthOf(tempoCaption);
    const gap = 19;
    const meterX = left + (initialKey ? keyWidth + gap : 0);
    const wanted = meterX + (initialMeter ? meterWidth + gap : 0);
    const wrapTempo = wanted + tempoWidth > right;
    const tempoX = wrapTempo ? left : wanted;
    const tempoY = y + (wrapTempo ? 34 : 0);
    if (mark) {
      const pick = { kind: 'tempo-mark', id: mark.id } as const;
      const value = tempoLabel(mark), size = measured(value, 'expression', appearance(pick)?.text);
      drawing += wrap(pick, placeHeading(pick, { left: tempoX, right: tempoX + size.width, top: tempoY + 5 - size.ascent, bottom: tempoY + 5 + size.descent },
        formatted(pick, tempoX, tempoY + 5, value, 'tempo-text', 'start')), !input && !!selection && appearanceKey(selection) === appearanceKey(pick));
    } else drawing += add('tempo', tempoCaption, tempoX, tempoY + 5, 'meta', 15);
    if (swing) {
      const pick = { kind: 'tempo-mark', id: swing.id } as const;
      const value = tempoLabel(swing), size = measured(value, 'expression', appearance(pick)?.text);
      const lastX = tempoX + tempoWidth + gap;
      const wraps = lastX + size.width > right;
      const x = wraps ? left : lastX, baseline = tempoY + (wraps ? 39 : 5);
      drawing += wrap(pick, placeHeading(pick, { left: x, right: x + size.width, top: baseline - size.ascent, bottom: baseline + size.descent },
        formatted(pick, x, baseline, value, 'tempo-text', 'start')), !input && !!selection && appearanceKey(selection) === appearanceKey(pick));
    }
    const addSignature = (field: 'key' | 'meter', x: number, width: number, ascent: number, descent: number, shape: string) =>
      signature(0, field, placeHeading({ kind: 'signature', index: 0, field, header: true }, { left: x, right: x + width, top: y - ascent, bottom: y + descent }, shape), true);
    if (initialKey) drawing += addSignature('key', left, Math.max(1, keyWidth), 11, 6, keyShape(left, y + 5, keyLabel));
    if (initialMeter) drawing += addSignature('meter', meterX, meterWidth - 1, 16, 17, meterShape(meterX, y, meterWidth, meterLabel, initial.meter.denominator));
    return { drawing, bottom: Math.max(y, ...boxes.map(box => box.bottom - 4)) };
  }
  const warnings = new Set<string>();
  type VoiceBand = { start: number; end: number; lanes: Lane[] };
  type DivisiOffsets = Map<VoiceBand, Map<string, number>>;
  function drawSystem(group: Diagram[], spacing: Spacing, marginLeft: number, LEFT: number, rightEdge: number, shown: SystemProjection, edgesForGaps: EdgeGap[],
    local?: { bands: Map<string, VoiceBand[]>; offsets: DivisiOffsets }, arcRaises = new Map<string, number>(), arcRetries = 3) {

    const warnings = new Set<string>();
    const start = group[0].start;
    const end = group.at(-1)!.end;
    const active = shown.voice.visible;
    const pendingArcRaises = new Map(arcRaises);
    let needsArcRetry = false;
    const hasDivisi = active.some(lane => lane.parent);
    const mainLanes = shown.roots;
    const piano=shown.projected.find(({item})=>item.piano&&item.type==='brace')?.item;
    const groupSpace=(lane:string)=>piano?.top===lane?7:0;
    const groupLanes = new Map(mainLanes.map(parent => [parent.id, active.filter(lane => lane.parent === parent.id)]));
    const bands = local?.bands ?? new Map(mainLanes.map(parent => {
      const children = groupLanes.get(parent.id)!;
      const edges = [...new Set([start, end, ...children.flatMap(child => [Math.max(start, child.start!), Math.min(end, child.end!)])])]
        .sort((a, b) => a - b);
      return [parent.id, edges.slice(1).map((to, i): VoiceBand => {
        const from = edges[i];
        return { start: from, end: to, lanes: [...(shown.visible.has(parent.id) ? [parent] : []),
          ...children.filter(child => child.start! <= from && child.end! >= to)] };
      })] as const;
    }));
    const bandsFor = (lane: Lane) => bands.get(lane.parent ?? lane.id)!;
    const bandAt = (lane: Lane, tick: number, before = false) => {
      const slices = bandsFor(lane);
      if (tick <= start) return slices[0];
      if (tick >= end) return slices.at(-1)!;
      return slices.find(slice => before ? slice.start < tick && slice.end >= tick : slice.start <= tick && slice.end > tick)!;
    };
    const offset = (lane: Lane, tick: number, boundary = false) => {
      if (!local) return 0;
      const after = bandAt(lane, tick);
      if (!boundary) return local.offsets.get(after)?.get(lane.id) ?? 0;
      const before = bandAt(lane, tick, true);
      const continuing = after.lanes.filter(row => row.parent && row.start! < tick && tick < row.end!);
      if (!continuing.length) return 0;
      const offsets = local.offsets.get(tick === end ? before : after);
      if (!offsets) return 0;
      const center = ((offsets.get(lane.parent ?? lane.id) ?? 0) + (offsets.get(continuing.at(-1)!.id) ?? 0)) / 2;
      return (offsets.get(lane.id) ?? 0) - center;
    };
    const bracketed = mainLanes.length > 1;
    const localLinks = links.filter(link => (link.fromAt ?? link.from.at) < end && (link.toAt ?? link.to.at) >= start);
    const maximum = group.reduce((sum, measure) => sum + measure.width, 0);
    const width = rightEdge - LEFT;
    if (maximum > width) warnings.add('个别小节过密，当前已压缩横向间距。');
    const rigidBars = group.map(measure => measure.gaps.every((_, i) => measure.customGaps.has(i)));
    const rigidWidth = group.reduce((sum, measure, i) => sum + (rigidBars[i] ? measure.width : 0), 0);
    const flexibleWidth = maximum - rigidWidth;
    const effectiveRight = flexibleWidth ? rightEdge : Math.min(rightEdge, LEFT + rigidWidth);
    const ratio = width / maximum;
    const flexRatio = ratio >= 1 && flexibleWidth ? (width - rigidWidth) / flexibleWidth : ratio;
    const positions = new Map<number, number>();
    const lanePositions = new Map<string, Map<number, number>>();
    const columnSlack = new Map<string, { left: number; right: number }>();
    const columnLimits = new Map<string, [number, number]>();
    const barLimits = new Map<number, [number, number]>();
    const divisiPositions = new Map<string, { x: number; min: number; max: number }>();
    const horizontalGuides: { gap: LayoutGap; resolved: ReturnType<typeof resolveGapConstraints>; left: number; right: number }[] = [];
    const beatObjects: { item: PageObject; lane: string; x: number; y: number }[] = [];
    const anchoredObjects = group.flatMap(bar => beatObjectsByMeasure.get(bar.index) ?? []);
    const barPoints = [LEFT];
    for (const [i, measure] of group.entries()) barPoints.push(barPoints.at(-1)! +
      measure.width * (ratio >= 1 && rigidBars[i] ? 1 : flexRatio));
    barPoints[barPoints.length - 1] = effectiveRight;
    const factor = Math.min(1, ratio);
    const braceGap = 8;
    const braceInk = 6;
    let firstNoteX: number | undefined, lastNoteX: number | undefined;
    const barMinimums = group.map((measure, index) => {
      const edgeBraces = measure.braces.filter(brace => occupies(brace) &&
        (brace.side === 'start' ? brace.at === measure.start : brace.at === measure.end));
      if (!edgeBraces.length || !measure.anchors.length) return measure.width * factor;
      const last = measure.anchors.length + 1;
      const constraints = edgeBraces.flatMap(brace => {
        const head = brace.side === 'start';
        const slot = head ? 0 : last - 2;
        const at = measure.anchors[slot][1].at;
        const visibleInk = head ? measure.inset - spacing.bar : measure.rightSpace;
        const offset = Math.max(4, braceGap + (head ? 1 : -1) * (placement(brace).x ?? 0)) + visibleInk;
        return measure.anchors.flatMap(([, anchor], i) => anchor.at !== at ? [] : [head ?
          { from: 0, to: i + 1, width: offset + anchor.left * factor + braceInk } :
          { from: i + 1, to: last, width: offset + anchor.right * factor + braceInk }]);
      });
      const needed = columnGeometry(measure.gaps.map(gap => gap * factor), [
        ...measure.additional.map(gap => ({ ...gap, width: gap.width * factor })), ...constraints
      ]).width;
      return Math.min(needed, barPoints[index + 1] - barPoints[index]);
    });
    const barShifts = [0, ...group.map(measure => placement({ kind: 'barline', index: measure.index + 1 }).x)];
    const bars = moveColumns(barPoints, barMinimums, barShifts);
    const boundaries = bars.slice(1);
    let minimumBarDistance = 0;
    for (const [index, measure] of group.entries()) {
      minimumBarDistance += barMinimums[index];
      const point = barPoints[index + 1];
      const trailingMinimum = barMinimums.slice(index + 1).reduce((sum, item) => sum + item, 0);
      barLimits.set(measure.index + 1, [LEFT + minimumBarDistance - point, rightEdge - trailingMinimum - point]);
      const scale = (bars[index + 1] - bars[index]) / measure.width;
      const points = measure.centers.map(center => bars[index] + center * scale);
      const leftBar = bars[index], rightBar = bars[index + 1];
      const localConstraints = measure.additional.map(gap => ({ ...gap, width: gap.width * factor }));
      const lastColumn = points.length - 1;
      const ideals = [...points];
      for (const brace of measure.braces) {
        const previous = measure.anchors.map(([, anchor], i) => ({ anchor, column: i + 1 }))
          .filter(item => item.anchor.at < brace.at);
        const following = measure.anchors.map(([, anchor], i) => ({ anchor, column: i + 1 }))
          .filter(item => item.anchor.at >= brace.at);
        const before = previous.at(-1)?.anchor.at;
        const after = following[0]?.anchor.at;
        const left = previous.filter(item => item.anchor.at === before);
        const right = following.filter(item => item.anchor.at === after);
        const first = Math.abs(brace.at - measure.start) < 1e-7;
        const last = Math.abs(brace.at - measure.end) < 1e-7;
        let min = Math.max(leftBar + (first ? braceGap / 2 : braceGap), ...left.map(({ column, anchor }) =>
          leftBar + (measure.fromStart[column] + anchor.right) * factor + braceInk));
        let max = Math.min(rightBar - (last ? braceGap / 2 : braceGap), ...right.map(({ column, anchor }) =>
          rightBar - (measure.toEnd[column] + anchor.left) * factor - braceInk));
        // Boundary distance is measured from the ink of the adjacent bar or signature.
        const leftInk = leftBar + measure.inset - spacing.bar;
        const rightInk = rightBar - measure.rightSpace;
        if (first) min = Math.max(min, leftInk + braceGap / 2);
        if (last) max = Math.min(max, rightInk - braceGap / 2);
        if (min > max) min = max = (min + max) / 2;
        const beforeInk = Math.max(leftInk, ...left.map(({ column, anchor }) => points[column] + anchor.right * factor));
        const afterInk = Math.min(rightInk, ...right.map(({ column, anchor }) => points[column] - anchor.left * factor));
        const sharesBoundary = measure.braces.some(other => other.at === brace.at && other.side !== brace.side && other.lane === brace.lane);
        const natural = clamp(first ? leftInk + braceGap : last ? rightInk - braceGap :
          (beforeInk + afterInk) / 2 + (sharesBoundary ? brace.side === 'start' ? 5 : -5 : 0), min, max);
        const raw = placement(brace).x ?? 0;
        const x = clamp(natural + raw, min, max);
        divisiPositions.set(appearanceKey(brace), { x, min: min - natural, max: max - natural });
        if (!occupies(brace)) continue;
        for (const { column, anchor } of left)
          localConstraints.push({ from: column, to: lastColumn, width: rightBar - x + anchor.right * factor + braceInk });
        for (const { column, anchor } of right)
          localConstraints.push({ from: 0, to: column, width: x - leftBar + anchor.left * factor + braceInk });
        const delta = x - natural;
        const members = brace.side === 'start' ? following : previous;
        for (const { column } of members) {
          const distance = brace.side === 'start' ? (rightBar - points[column]) / Math.max(1, rightBar - natural) :
            (points[column] - leftBar) / Math.max(1, natural - leftBar);
          ideals[column] += delta * clamp(distance, 0, 1);
        }
        // Keep the edge notes close to the brace when fitting a system to the page.
        if (brace.side === 'start') for (const { column, anchor } of right)
          ideals[column] = Math.min(ideals[column], x + anchor.left * factor + braceInk + 1.5);
        else for (const { column, anchor } of left)
          ideals[column] = Math.max(ideals[column], x - anchor.right * factor - braceInk - 1.5);
      }
      const minimums = measure.gaps.map(gap => gap * factor);
      if (measure.customGaps.size && !measure.braces.length) {
        const required = columnGeometry(minimums, localConstraints).fromStart;
        const steps = required.slice(1).map((position, i) => position - required[i]);
        const free = steps.filter((_, i) => !measure.customGaps.has(i)).length;
        const slack = rightBar - leftBar - required.at(-1)!;
        if (slack >= 0 && free) for (let i = 0; i < steps.length; i++)
          ideals[i + 1] = ideals[i] + steps[i] + (measure.customGaps.has(i) ? 0 : slack / free);
      }
      const geometry = measure.relaxed || measure.braces.length ? columnGeometry(minimums, localConstraints) : undefined;
      if (geometry && measure.braces.length) for (let column = 1; column < lastColumn; column++) {
        const earliest = Math.max(...geometry.incoming[column].map(edge => ideals[edge.from] + edge.width));
        ideals[column] = clamp(ideals[column], earliest, rightBar - geometry.toEnd[column]);
      }
      const preferred = new Set(measure.customGaps.keys());
      const exact = new Set([...measure.customGaps].filter(([, gap]) => !!gap.fixed).map(([i]) => i));
      const manual = [0, ...measure.anchors.map(([, anchor]) => anchor.lane ? 0 : score.columns?.[anchor.at]), 0];
      const manualPositions = ideals.map((point, i) => point + (manual[i] ?? 0));
      const locked = measure.intervals.some(item => item.to > item.from + 1 && item.resolved.participating)
        ? fitLaneIntervals(leftBar, rightBar, minimums, localConstraints, measure.intervals.filter(item => item.resolved.participating).map(({ from, to, resolved }) =>
          ({ from, to, width: resolved.value, fixed: !!resolved.fixed })), manualPositions)
        : (preferred.size ? lockedColumns(leftBar, rightBar, minimums, localConstraints, preferred, manualPositions) : undefined) ??
          (exact.size && exact.size !== preferred.size ? lockedColumns(leftBar, rightBar, minimums, localConstraints, exact, manualPositions) : undefined);
      const moved = locked ?? [...moveColumns(ideals, minimums, manual, localConstraints)];
      const freeRange = (i: number) => [
        Math.max(...geometry!.incoming[i].map(edge => moved[edge.from] + edge.width)),
        Math.min(...geometry!.outgoing[i].map(edge => moved[edge.to] - edge.width))
      ] as const;
      measure.anchors.forEach(([, anchor], index) => {
        if (anchor.lane && !locked) {
          const column = index + 1;
          moved[column] = clamp(ideals[column] + (placement(rhythmPick(anchor.token, anchor.at)).x ?? 0), ...freeRange(column));
        }
      });
      measure.anchors.forEach(([key, { at, lane }], i) => {
        if (lane) {
          const own = lanePositions.get(lane) ?? new Map();
          own.set(at, moved[i + 1]);
          lanePositions.set(lane, own);
        } else positions.set(at, moved[i + 1]);
        const previous = geometry ? Math.max(...geometry.incoming[i + 1].map(edge => moved[edge.from] + edge.width)) : moved[i] + measure.gaps[i] * factor;
        const next = geometry ? Math.min(...geometry.outgoing[i + 1].map(edge => moved[edge.to] - edge.width)) : moved[i + 2] - measure.gaps[i + 1] * factor;
        columnSlack.set(key, {
          left: Math.max(0, (moved[i + 1] - previous) / factor),
          right: Math.max(0, (next - moved[i + 1]) / factor)
        });
        columnLimits.set(key, lane ? [previous - ideals[i + 1], next - ideals[i + 1]] :
          [bars[index] + (geometry?.fromStart[i + 1] ?? measure.fromStart[i + 1] * factor) - ideals[i + 1],
            bars[index + 1] - (geometry?.toEnd[i + 1] ?? measure.toEnd[i + 1] * factor) - ideals[i + 1]]);
      });
      if (index === 0 && measure.anchors.length) firstNoteX = moved[1];
      if (index === group.length - 1 && measure.anchors.length) lastNoteX = moved[lastColumn - 1];
      for (const { from, to, resolved } of measure.intervals) for (const gap of resolved.items)
        horizontalGuides.push({ gap, resolved, left: moved[from], right: moved[to] });
    }
    const barEdge = (measure: number, fallback = rightEdge) => boundaries[measure - group[0].index] ?? fallback;
    const makeHandle = (name: CurveHandle, x: number, y: number, maxY?: number) => {
      const half = name === 'height' ? 2.5 : 3.5;
      return `<rect class="span-handle${selectedEnd === name ? ' endpoint-picked' : ''}" data-endpoint="${name}" x="${x - half}" y="${y - half}" width="${half * 2}" height="${half * 2}" rx="1"${maxY === undefined ? '' : ` data-max-offset-y="${maxY}"`}/>`;
    };
    const lineEnds = (left: number, right: number, head: boolean, tail: boolean, p: Placement, minimum: number) => {
      const x1 = head ? clamp(left + (p.from ?? 0), LEFT, rightEdge - 1) : left;
      const x2 = tail ? clamp(right + (p.to ?? 0), LEFT + 1, rightEdge) : right;
      const min = Math.min(right - left, minimum);
      if (x2 - x1 >= min) return [x1, x2] as const;
      return p.edge === 'from' ? [x2 - min, x2] as const : [x1, x1 + min] as const;
    };
    const relative = (at: number, lane?: string) => {
      if (at >= end) return rightEdge;
      if (at < start) return LEFT;
      const exact = (lane && lanePositions.get(lane)?.get(at)) || positions.get(at);
      if (exact !== undefined) return exact;
      const before = [...positions].filter(([tick]) => tick < at).at(-1) ?? [start, LEFT];
      const after = [...positions].find(([tick]) => tick > at) ?? [end, rightEdge];
      return before[1] + (after[1] - before[1]) * (at - before[0]) / (after[0] - before[0]);
    };
    const measureEdges = new Map(group.map((measure, index) => [measure.start, bars[index]]));
    const measureEndEdges = new Map(group.map((measure, index) => [measure.end, boundaries[index]]));
    const bandEdge = (at: number) => at === end ? rightEdge : measureEdges.get(at) ?? relative(at) - digitHalf - 2;
    const rows = active.map(lane => {
      const items = byLane.get(lane.id)!.filter(item => item.at >= start && item.at < end && group[item.measure-group[0].index]?.fold!==-1);
      const spans = localLinks.filter(link => link.from.note.lane === lane.id);
      return { lane, items, spans };
    });
    const numbered = group.map((measure, index) => measure.fold!==-1 && score.measureNumbers !== 'hide' &&
      (measure.numberDisplay === 'show' || (score.rules?.numberEvery ? (measure.sequence-1)%score.rules.numberEvery===0 : !index) && measure.numberDisplay !== 'hide'));
    let systemDrawing = '';
    const endings = endingsWithTimes.filter(({ from, to }) => from < end && to > start);
    const endingBottom = 12;
    const endIndex = group.at(-1)!.index + 1;
    const manualBreak = boundaryAt(score, endIndex).break;
    if (manualBreak) systemDrawing += wrap({ kind: 'break', index: endIndex },
      shift(text(rightEdge - STROKE_RADIUS, 9, manualBreak === 'page' ? '⇥' : '↵', 'layout-mark'),
        placement({ kind: 'break', index: endIndex }).x, placement({ kind: 'break', index: endIndex }).y),
      selection?.kind === 'break' && selection.index === endIndex);
    const edgeOffsets = mainLanes.map(lane => {
      const band = bandAt(lane, start);
      const offsets = local?.offsets.get(band);
      const positions = band.lanes.map(l => offsets?.get(l.id) ?? 0);
      return { top: Math.min(0, ...positions) - 13, bottom: Math.max(0, ...positions) + 10 };
    });
    const staffBrackets = (edges: {top:number;bottom:number}[]) => {
      const profiles = shown.projected.map(bracket => {
        const pick = { kind: 'staff-bracket', id: bracket.item.id, first: group[0].index, last: group.at(-1)!.index } as const;
        return { pick, type: bracket.item.type, y1: edges[bracket.top].top, y2: edges[bracket.bottom].bottom,
          offset: clamp(placement(pick).x ?? 0, -3, 3), layout: occupies(pick) };
      });
      const xs = bracketPositions(profiles);
      return profiles.map((profile, i) => ({ ...profile, x: LEFT + xs[i] }));
    };
    const bracketTips = (x: number, y1: number, y2: number) => {
      const right = x + CHORAL_BRACKET_FLARE.width;
      return [{ left: x, right, top: y1 - CHORAL_BRACKET_FLARE.height, bottom: y1 + .5 },
        { left: x, right, top: y2 - .5, bottom: y2 + CHORAL_BRACKET_FLARE.height }];
    };
    const bracketInk = (brackets: ReturnType<typeof staffBrackets>): InkBox[] => brackets.flatMap(({ layout, type, x, y1, y2 }) =>
      layout && type === 'bracket' ? bracketTips(x, y1, y2) : []);
    // At stacking time the staff baselines are still unknown. Use the horizontal
    // layout's bracket slots and keep each tip relative to its own staff.
    const tips = mainLanes.map((): InkBox[] => []);
    if (shown.projected.some(b => b.item.type === 'bracket')) {
      const first = group[0].index, last = group.at(-1)!.index;
      const slots = staffOffsets(shown, first, last);
      for (const { item, top, bottom } of shown.projected) {
        if (item.type !== 'bracket' || !occupies({ kind: 'staff-bracket', id: item.id, first, last })) continue;
        const [upper, lower] = bracketTips(LEFT + slots.get(item.id)!, edgeOffsets[top].top, edgeOffsets[bottom].bottom);
        tips[top].push(upper);
        tips[bottom].push(lower);
      }
    }
    let rowStart = endingBottom + 4;
    const voiceRows: { lane: Lane; baseline: number; weight: number; drawing: string; lyrics: Map<number, string>;
      highlights: string; ink: InkBox[]; lyricStretch: number; stretchLyrics: boolean }[] = [];
    let weight = 0;
    for (const { lane, items, spans } of rows) {
      let drawing = '';
      let interactive = '';
      let lowest = lane.parent ? 14 + STROKE_RADIUS : bracketed ? 10 : 9;
      let lyricWeight = 0;
      const lyrics = new Map<number, string>();
      const minTick = Math.max(lane.start ?? start, start);
      const maxTick = Math.min(lane.end ?? end, end);
      const obstacles: InkBox[] = [];
      const reserve = (left: number, right: number, top: number, bottom = top + 8) => obstacles.push({ left, right, top, bottom });
      const root = laneMap.get(parentId(lane))!;
      if (shown.names.includes(root) && active.find(row => parentId(row) === root.id) === lane) {
        const element = nameAt(root, start);
        const name = labelText(root, start);
        const { width, ascent, descent } = measured(name, 'lane', appearance(element)?.text);
        const inkWidth = Math.min(width, labelWidth(root, start));
        const p = placement(element);
        const base = Math.min(LEFT, marginLeft + labelGutter(start, shown.names, shown.bracketWidth, false)) - 16 - shown.bracketWidth;
        const x = clamp(base + (p.x ?? 0), marginLeft + inkWidth, occupies(element) ? LEFT - 13 - shown.bracketWidth : rightEdge);
        const baseline = 5 + offset(root, start, true) + (p.y ?? 0);
        const label = formatted(element, x, baseline, name, 'lane-label', 'end');
        const shape = width > inkWidth ? label.replace('<text ', `<text textLength="${inkWidth}" lengthAdjust="spacingAndGlyphs" `) : label;
        const nameDrawing=wrap(element, shape, !input && !!selection && appearanceKey(selection) === appearanceKey(element));
        drawing += shown.centers.has(root.id)?'<g data-name-center="">'+nameDrawing+'</g>':nameDrawing;
        if (occupies(element)) reserve(x - inkWidth, x, baseline - ascent, baseline + descent);
      }
      const drawBar = (index: number, x: number, side: 'left' | 'right' | 'both', at: number) => {
        const dy = offset(lane, at, true);
        const globalStyle = boundaryAt(score, index).style;
        const local=score.boundaries?.[index]?.segments?.[lane.id];
        const style=(!startsRepeat(globalStyle)&&!endsRepeat(globalStyle)&&local?.style)||globalStyle;
        const head = side !== 'right' && startsRepeat(style);
        const tail = side !== 'left' && endsRepeat(style);
        const heavy = head || tail || style === 'final';
        const center = x === rightEdge ? x - (heavy ? 1 : STROKE_RADIUS) : x;
        const stroke = (x: number, heavy = false) => {
          const path=line(x,-13-(local?.top??0),x,9+(local?.bottom??0),heavy?'final':'');
          return local?.width?path.replace('<line ', '<line stroke-width="'+local.width*(heavy?2:1)+'" '):path;
        };

        let shape = style==='dashed'?`<g stroke-dasharray="3 2">${stroke(center)}</g>`:stroke(center, heavy);
        if (head) shape += stroke(center + 4) + dot(center + 8, -5) + dot(center + 8, 2);
        if (tail) shape += stroke(center - 4) + dot(center - 8, -5) + dot(center - 8, 2);
        if (!head && !tail && (style === 'double' || style === 'final')) shape += stroke(center - 4);
        if((local?.join??(piano?.top===lane.id)) && !local?.hidden){
          // Resolve against final baselines including vertical page justification.
          shape+='<g data-join-bar="'+index+'"/>';
        }
        if(local?.color&&/^#[a-f0-9]{6}$/i.test(local.color))shape='<g class="segment-color" color="'+local.color+'">'+shape+'</g>';
        if(local?.hidden)shape='<g class="score-invisible">'+shape+'</g>';
        if (!local?.hidden&&occupies({ kind: 'barline', index })) reserve(center - (tail ? 10 : side !== 'left' && ['double', 'final'].includes(style) ? 5 : 1),
          center + (head ? 10 : 1), dy - 13-(local?.top??0), dy + 9+(local?.bottom??0));
        const move = side === 'both' ? 'movable-boundary' : 'position-fixed';
        const limits = side === 'both' ? ` data-bar-move="${index}" data-limits="${barLimits.get(index)}"` : '';
        drawing += wrap({ kind: 'barline', index }, `<g class="${move}"${limits}>${shift(shape + line(x, -14-(local?.top??0), x, 10+(local?.bottom??0), 'line-hit'), 0, dy)}</g>`,
          !input && selection?.kind === 'barline' && selection.index === index);
      };
      const firstMeasure = group[0];
      if (minTick === start && startsRepeat(boundaryAt(score, firstMeasure.index).style) && (!lane.parent || lane.start! < start))
        drawBar(firstMeasure.index, LEFT, 'left', start);
      group.forEach((measure, index) => {
        if (group[index+1]?.fold!==-1 && measure.end > minTick && (lane.parent ? measure.end < maxTick || measure.end === end && lane.end! > end : measure.end <= maxTick))
          drawBar(measure.index + 1, boundaries[index], index === group.length - 1 ? 'right' : 'both', measure.end);
        if (measure.start < minTick || measure.start >= maxTick || !measure.keyWidth && !measure.meterWidth) return;
        let x = (boundaries[index - 1] ?? LEFT) + spacing.bar + (startsRepeat(boundaryAt(score, measure.index).style) ? 10 : 0);
        const dy = offset(lane, measure.start);
        if (measure.keyLabel && ((score.measures[measure.index]?.keyStyle?.keyPosition??score.rules?.keyPosition)!=='above'||lane===active[0])) {
          const inline=(score.measures[measure.index]?.keyStyle?.keyPosition??score.rules?.keyPosition)==='inline';
          const ky=dy-((score.measures[measure.index]?.keyStyle?.keyPosition??score.rules?.keyPosition)==='above'?24:0);
          if (measure.keyAppearance?.layout !== false) reserve(x, x + measure.keyWidth, ky - 9, ky + 5);
          drawing += signature(measure.index, 'key', keyShape(x, ky + 5, inline?keyCaption(score,measure.key,lane,measure.index):measure.keyLabel));
        }
        x += measure.keyWidth;
        if (measure.meterWidth) {
          if (measure.meterAppearance?.layout !== false) reserve(x, x + measure.meterWidth, dy - 14, dy + 16);
          drawing += signature(measure.index, 'meter', meterShape(x, dy, measure.meterWidth, measure.meterLabel, measure.meter.denominator));
        }
      });
      const preview=meterPreview(endIndex);
      if(preview && maxTick>=end){
        const bar=measures[endIndex],dy=offset(lane,end,true);
        drawing+=signature(endIndex,'meter',meterShape(rightEdge+4,dy,preview-8,meterNumerator(bar.meter),bar.meter.denominator));
        reserve(rightEdge,rightEdge+preview,dy-15,dy+16);
      }
      const caretPosition = (token: Token) => {
        const y = offset(lane, token.at);
        const x = relative(token.at, lane.id);
        const left = Math.min(x - 10, ...tokenGlyphs(token)!.filter(glyph => signAt(token, glyph.index, token.at===start)).map(glyph => {
          const ink = signInk(token,glyph.pitch,glyph.index,digitHalf);
          return x - 2 - ink.gap - ink.width + (placement(markOf(token, 'accidental', undefined, glyph.index)).x ?? 0);
        }));
        return [Math.max(LEFT + 1, left), y - 14, y + (tokenGlyphs(token)!.at(-1)?.y ?? 0) + 12];
      };
      const digitClearance = new Map<Token, number>();
      const picked = (element: ElementSelection) => !input && (element.kind !== 'pitch'
        ? !!selection && appearanceKey(element) === appearanceKey(selection)
        : cursor.lane === lane.id && (range?.lane === lane.id
          ? element.at >= Math.min(range.at, cursor.at) && element.at <= Math.max(range.at, cursor.at)
          : element.at === cursor.at && (selection
            ? selection.kind === 'pitch' && element.index === selection.index
            : element.index === (tokenGlyphs(items.find(token => token.at === element.at)!)?.[0]?.index ?? 0))));
      const label = (element: ElementSelection, shape: string, attributes?: string) =>
        wrap(element, shape, picked(element), attributes);
      const placed = (element: ElementSelection, shape: string, box: InkBox, right = rightEdge, reference = box, profile?: InkBox[], above = false) => {
        const p = placement(element);
        const dx = clamp(p.x ?? 0, marginLeft - reference.left, right - reference.right);
        const related = obstacles.filter(other => intersectsX(other, reference.left + dx, reference.right + dx));
        const dy = above ? Math.min(p.y ?? 0, ...related.map(other => other.top - box.bottom - 1.5))
          : p.x || p.y ? legalY(p.y ?? 0, related.map(other => [other.top - reference.bottom - 1, other.bottom - reference.top + 1])) : 0;
        const moved = offsetBox(box, dx, dy);
        const ink = profile ? profile.map(section => offsetBox(section, dx, dy)) : [moved];
        if (occupies(element)) obstacles.push(...ink);
        return { drawing: label(element, shift(shape, dx, dy)), dx, dy, box: moved, ink };
      };
      type StackOptions = { system?: boolean; ink?: InkBox[]; right?: number; ignores?: (box: InkBox) => boolean };
      type StackedMark = StackOptions & {
        element: ElementSelection; shape: string; box: InkBox; side: 'above' | 'below'; rank: number; gap: number;
        draw?: (box: InkBox, dx: number, dy: number, attributes: (shift?: number) => string, warning: string) => void;
      };
      const stacked: StackedMark[] = [];
      const stack = (layer: MarkLayer, element: ElementSelection, shape: string, box: InkBox, gap = 2,
        side: StackedMark['side'] = 'above', draw?: StackedMark['draw'], options?: StackOptions) => {
        const rank = appearance(element)?.stackOrder ?? layerOrder.indexOf(layer) - stacked.length * 1e-7;
        stacked.push({ element, shape, box, side, rank, gap, draw, ...options });
      };
      const pinned = new Set<InkBox>();
      const longArcs: { key: string; left: number; right: number; profile: InkBox[]; movable: boolean }[] = [];
      const staffTips = tips[mainLanes.indexOf(root)] ?? [];
      const drawStackedMark = (item: StackedMark, manual: boolean) => {
        const { element, box, gap, side, rank } = item;
        const p = placement(element);
        const dx = clamp(p.manualX ?? p.x ?? 0, marginLeft - box.left, rightEdge - (item.right ?? box.right));
        const left = box.left + dx, right = box.right + dx;
        const near = obstacles.filter(other => intersectsX(other, left, right) && !item.ignores?.(other));
        for (const tip of staffTips) if (intersectsX(tip, left - 1, right + 1)) near.push(tip);
        const arcs = side === 'above' && !item.system && !item.draw ? longArcs.flatMap(arc => {
          if (left < arc.left + 8 || right > arc.right - 8) return [];
          const bottom = Math.max(...arc.profile.filter(other => intersectsX(other, left, right)).map(other => other.bottom));
          return Number.isFinite(bottom) ? [{ arc, bottom }] : [];
        }) : [];
        const arc = arcs.sort((a, b) => b.bottom - a.bottom)[0];
        let dy = p.manualY ?? 0;
        if (!manual) {
          const spaces = near.flatMap(other => (item.ink ?? [box]).filter(part => intersectsX(other, part.left + dx, part.right + dx))
            .map(part => ({ pinned: pinned.has(other), gap: [other.top - part.bottom - gap, other.bottom - part.top + gap] as [number, number] })));
          const blockers = spaces.map(space => space.gap);
          const regular = spaces.filter(space => !space.pinned).map(space => space.gap);
          const automatic = side === 'above' ? Math.min(0, ...regular.map(([lo]) => lo))
            : Math.max(0, ...regular.map(([, hi]) => hi));
          dy = legalY(automatic + (p.y ?? 0), blockers);
          if (p.y === undefined && (side === 'above' ? dy > 0 : dy < 0)) dy = side === 'above'
            ? Math.min(0, ...blockers.map(([lo]) => lo)) : Math.max(0, ...blockers.map(([, hi]) => hi));
          if (arc && appearance(element)?.arcSide === 'outside') {
            const ceiling = Math.min(...arc.arc.profile.filter(other => intersectsX(other, left, right)).map(other => other.top)) - box.bottom - gap;
            dy = legalY(Math.min(dy, ceiling), [...blockers, [ceiling, Infinity]]);
          }
          if (arc && appearance(element)?.arcSide === 'inside') {
            const inner = near.filter(other => !arc.arc.profile.includes(other) && other.bottom > arc.bottom);
            const under = Math.min(0, ...inner.map(other => other.top - box.bottom - gap)) + Math.min(0, p.y ?? 0);
            const missing = arc.bottom + gap - (box.top + under);
            if (missing <= 0) dy = under;
            else if (arcRetries > 0 && arc.arc.movable && occupies(element)) {
              const more = Math.min(28, (arcRaises.get(arc.arc.key) ?? 0) + missing + 2);
              if (more > (pendingArcRaises.get(arc.arc.key) ?? 0)) {
                pendingArcRaises.set(arc.arc.key, more);
                needsArcRetry = true;
              }
            }
          }
        }
        const moved = offsetBox(box, dx, dy);
        const metadata = (shift = 0) => `data-stacked-mark="${[left, right, moved.top + shift, moved.bottom + shift, rank, side, Number(manual), Number(!!item.system)].join(',')}" data-mark-offset="${dx},${dy + shift}"${arc ? ' data-long-arc-placement=""' : ''}`;
        const clash = (manual || p.manualX !== undefined) && near.some(other => moved.top < other.bottom && moved.bottom > other.top);
        const warning = clash ? `<rect class="manual-mark-overlap" fill="none" x="${moved.left - .5}" y="${moved.top - .5}" width="${right - left + 1}" height="${moved.bottom - moved.top + 1}"/>` : '';
        if (item.draw) item.draw(moved, dx, dy, metadata, warning);
        else interactive += label(element, shift(item.shape, dx, dy) + warning, metadata());
        if (occupies(element)) {
          const ink = item.ink ? item.ink.map(section => offsetBox(section, dx, dy)) : [moved];
          obstacles.push(...ink);
          if (manual) for (const section of ink) pinned.add(section);
        }
      };
      const dragging = selection?.kind === 'span'
        && score.notes.find(note => note.id === score.spans[selection.index]?.from)?.lane === lane.id;
      if (dragging) {
        const span = score.spans[selection.index];
        if (span.kind === 'crescendo' || span.kind === 'diminuendo') {
          const first = Math.ceil(minTick / 24) * 24;
          const anchors = new Set([minTick, maxTick, ...items.flatMap(token => [token.at, ...token.tail])]);
          for (let at = first; at < maxTick; at += 24) anchors.add(at);
          for (const at of anchors) drawing += `<circle class="span-target" data-at="${at}" cx="${relative(at, lane.id)}" cy="${offset(lane, at)}" r="0"/>`;
        }
      }
      const topOf = (token: Token, glyph?: { y: number; octave: number }) => {
        const scale = tokenScale(token);
        const at = offset(lane, token.at) + (glyph?.y ?? 0);
        const ink = (5.5 - style.digit.size * .8) * scale;
        return glyph && glyph.octave > 0 ? Math.min(at + ink, at - 10 * scale - 4 * (glyph.octave - 1) - 1.48) : at + ink;
      };
      for (const token of items) {
        const columns = tokenGlyphs(token)!;
        const x = relative(token.at, lane.id);
        const dy = offset(lane, token.at);
        digitClearance.set(token, Math.min(...(columns.length ? columns.map(glyph => topOf(token, glyph)) : [topOf(token)])));
        for (const glyph of columns.length ? columns : [undefined]) {
          const bottom = dy + (glyph?.y ?? 0) + 6 * tokenScale(token);
          reserve(x - digitHalf, x + digitHalf, topOf(token, glyph), bottom);
        }
      }
      for (const token of items) for (const glyph of tokenGlyphs(token)!) {
        const sign = signAt(token, glyph.index, token.at===start);
        if (!sign) continue;
        const { scale, gap, width, raise, pair } = signInk(token,glyph.pitch,glyph.index,digitHalf);
        const x = relative(token.at, lane.id) - gap;
        const baseline = offset(lane, token.at) + glyph.y - raise;
        const element = markOf(token, 'accidental', undefined, glyph.index);
        const shape = pair ? `<g transform="translate(${x} ${baseline}) scale(${scale})">${text(-width/scale,0,pair[0],'accidental','start')}${accidentalShape(-4,0,sign,'accidental')}${text(0,0,pair[1],'accidental','end')}</g>` : scale === 1 ? accidentalShape(x, baseline, sign, 'accidental') :
          `<g transform="translate(${x} ${baseline}) scale(${scale})">${accidentalShape(0, 0, sign, 'accidental')}</g>`;
        const result = placed(element, shape, { left: x - width, right: x, top: baseline - 11 * scale, bottom: baseline + 2 * scale });
        interactive += result.drawing;
      }
      for (const token of items) for (const side of GRACE_SIDES) {
        const layout = graceLayout(token, side);
        if (!layout) continue;
        const { events, width, caret, dy } = layout;
        const at = side === 'before' ? token.at : token.tail.at(-1) ?? token.at;
        const x = relative(at, lane.id), y = offset(lane, at);
        const ink = group[token.measure - group[0].index].noteInk.get(token);
        const left = side === 'before' ? x - (ink?.graceLead ?? graceGap(side) + digitHalf) :
          x + (at === token.at ? ink?.graceTrail ?? graceGap(side) + digitHalf : graceGap(side) + 5);
        const baseline = y - graceSize * .95 + dy;
        let bottom = baseline + graceSize * .24;
        const centerOctave = notationOctaveCenter(lane, laneMap.get(lane.parent ?? ''), true)+(measures[token.measure].key.centerShift??0);
        const graceBeamShifts = new Map<string, number>();
        for (let i = 0; i < events.length;) {
          let j = i + 1;
          while (j < events.length && graceConnected(events[j - 1], events[j], 1)) j++;
          const run = events.slice(i, j);
          const shiftY = clamp(run.map(({event}) => placement(rhythmDetailPick(token, 'beam', side, event.id)).y).find(value => value !== undefined) ?? 0, -2, 40);
          for (const {event} of run) graceBeamShifts.set(event.id, shiftY);
          i = j;
        }
        const tops = new Map<string, number>();
        for (const [i, { event, picks, signs, center, left: inkLeft, right: inkRight, bars }] of events.entries()) {
          const cx = left + center;
          const beamShift = graceBeamShifts.get(event.id) ?? 0;
          const beamBase = baseline + engraving.graceBeamGap + beamShift;
          const everyPitch = event.pitches.map((pitch, index) => ({ pitch: pitchInMeasure(score, token, measures[token.measure].tonic, pitch, measures), index }))
            .sort((a, b) => sound(a.pitch, measures[token.measure].tonic) - sound(b.pitch, measures[token.measure].tonic));
          let itemTop = baseline;
          for (const [rank, { pitch, index }] of everyPitch.entries()) {
            const py = baseline - rank * (graceSize + 3);
            const octave = pitch.octave - centerOctave;
            const sign = signs[index];
            let shape = text(cx, py, pitch.degree, 'grace-digit');
            if (sign !== undefined) shape += accidentalShape(cx - graceSize * .39, py - 1.5, accidentalSign(sign), 'grace-accidental', graceSize * .83);
            itemTop = Math.min(itemTop, py - graceSize * .8 - Math.max(0, octave) * 3);
            for (let point = 0; point < Math.abs(octave); point++) {
              const dotY = octave > 0 ? py - graceSize * .87 - point * 3
                : Math.max(py + graceSize * .33, rank === 0 && bars ? beamBase + (bars - 1) * 2.05 : -Infinity) + 2.4 + point * 3;
              shape += `<circle cx="${cx}" cy="${dotY}" r="1"/>`;
              bottom = Math.max(bottom, dotY + 1);
            }
            if (rank === 0) {
              const dp = rhythmDetailPick(token, 'dot', side, event.id), bp = rhythmDetailPick(token, 'beam', side, event.id);
              const p = placement(dp);
              let dotsShape = '', beamShape = '';
              for (let count = 0; count < (event.dots ?? 0); count++) {
                const dx = cx + graceSize * .40 + count * 2.5 + (p.x ?? 0), dy = py - engraving.graceDotLift + (p.y ?? 0);
                dotsShape += `<circle class="grace-dot" cx="${dx}" cy="${dy}" r=".85"/>`;
                if (occupies(dp)) { reserve(dx - 1, dx + 1, dy - 1, dy + 1); bottom = Math.max(bottom, dy + 1); }
              }
              if (dotsShape) interactive += label(dp, dotsShape);
              for (let level = 0; level < bars; level++) {
                const previous = events[i - 1];
                const next = events[i + 1];
                const beam = beamBase + level * 2.05;
                const startX = previous && graceConnected(previous, events[i], level + 1) ? (left + previous.center + cx) / 2 : cx - graceSize * .37;
                const endX = next && graceConnected(events[i], next, level + 1) ? (left + next.center + cx) / 2 : cx + graceSize * .33;
                beamShape += line(startX, beam, endX, beam, 'grace-beam') + line(startX, beam, endX, beam, 'beam-hit');
                bottom = Math.max(bottom, beam + .5);
              }
              if (beamShape) interactive += label(bp, beamShape, `data-beam-shift="${beamShift}"`);
            }
            const metric = index === 0 ? `<g data-grace-metric="${center},${inkLeft},${inkRight}">${shape}</g>` : shape;
            interactive += label(picks[index], metric);
          }
          tops.set(event.id, itemTop);
          reserve(cx - inkLeft, cx + inkRight, itemTop, bottom);
        }
        const groupLinks = token.note.grace?.[side]?.links ?? [];
        for (const link of groupLinks) {
          const first = events.find(item => item.event.id === link.from), last = events.find(item => item.event.id === link.to);
          if (!first || !last) continue;
          const startX = left + first.center, endX = left + last.center;
          const startY = tops.get(link.from)! - 1.5, endY = tops.get(link.to)! - 1.5;
          const roof = Math.min(startY, endY, localCeiling(Infinity, startX + 1, endX - 1, obstacles) - 1) - (link.kind === 'tie' ? 2 : 3.5);
          const pick = { kind: 'grace-line', id: token.note.id, side, link: link.id } as const;
          const arc = arcGeometry([startX, startY], [endX, endY], appearance(pick)?.arcShape !== 'long', roof);
          interactive += label(pick, arcPath(pick,arc.path,'grace-arc grace-inner-'+link.kind,endX-startX) + path(arc.path, 'line-hit'));
          if (occupies(pick)) reserve(startX, endX, arc.top, Math.max(startY, endY));
        }
        for (const { event, picks, center, left:inkLeft } of events) {
          const cx = left + center;
          let markY = localCeiling(tops.get(event.id)! - 2, cx - 3, cx + 3, obstacles) - 1.4;
          let shape = '';
          if (event.staccato) { shape += `<path class="solid" d="M${cx - 1.5} ${markY - 4}h3L${cx} ${markY}Z"/>`; markY -= 5; }
          if (event.accent) { shape += path(`M${cx - 3} ${markY - 4}l6 2-6 2`, 'grace-beam'); markY -= 5; }
          if (event.tenuto) { shape += line(cx - 2.8, markY, cx + 2.8, markY, 'grace-beam'); markY -= 4; }
          if (event.fermata) { shape += `<g transform="translate(${cx} ${markY}) scale(.6)">${fermataShape(0, 0)}</g>`; markY -= 5; }
          if (event.breath) {
            const sign = { upbow: 'M-3 -3L0 0L3 -3', comma: 'M0 -3q3 0-1 4', tick: 'M-1 0L1 -4', salzedo: 'M-3 -3L0 0L3 -3M-2 -4H2' }[event.breath];
            shape += shift(path(sign, 'grace-beam'), cx, markY);
            markY -= 5;
          }
          if (shape) {
            interactive += label(picks[0], `<g class="grace-articulation">${shape}</g>`);
            reserve(cx - 4, cx + 4, markY, tops.get(event.id)!);
          }
          let under=bottom+2;
          for(const source of event.customMarks??[]){
            const pick={kind:'custom-symbol',id:source.id,note:token.note.id} as const;
            if(source.technique?.startsWith('roll-')){
              const x=cx-inkLeft+3.5,top=tops.get(event.id)!,h=Math.max(10,baseline-top+2);
              const symbol=rollShape(x,top,h,source.technique==='roll-up',source.size/20);
              interactive+=placed(pick,symbol,{left:x-3.5,right:x+3.5,top,bottom:top+h}).drawing;
              continue;
            }
            const mark={...source,size:source.size*.72}, w=symbolWidth(mark);
            const bx=cx-(mark.align==='center'?w/2:mark.align==='left'?w:0);
            const by=mark.side==='above'?localCeiling(markY,bx,bx+w,obstacles)-mark.size-1:under;
            const hit='<rect class="custom-symbol-hit" x="'+bx+'" y="'+by+'" width="'+w+'" height="'+mark.size+'" fill="transparent"/>';
            interactive+=placed(pick,symbolDrawing(mark,bx,by)+hit,{left:bx,right:bx+w,top:by,bottom:by+mark.size}).drawing;
            if(mark.side==='above')markY=by-1;else under+=mark.size+1;
          }
        }
        if (events.length) {
          const middle = left + (events[0].center + events.at(-1)!.center) / 2;
          const anchorY = bottom + 1.6;
          const finishX = side === 'before' ? left + 1 : left - 1;
          const finishY = y - 1;
          const reach = finishX - middle, drop = finishY - anchorY;
          const bend = .55228475;
          const shape = `M${middle} ${anchorY} C${middle} ${anchorY + drop * bend} ${finishX - reach * bend} ${finishY} ${finishX} ${finishY}`;
          const pick = { kind: 'grace-attach', id: token.note.id, side } as const;
          const p = placement(pick);
          interactive += label(pick, shift(arcPath(pick,shape,'grace-arc',24) + path(shape, 'line-hit'), p.x, p.y));
          if (occupies(pick)) reserve(Math.min(middle, finishX) + (p.x ?? 0), Math.max(middle, finishX) + (p.x ?? 0), Math.min(anchorY, finishY) + (p.y ?? 0), Math.max(anchorY, finishY) + .5 + (p.y ?? 0));
        }
        if (caret) {
          const last = events.at(-1);
          const cx = left + (events[caret.gap] ? events[caret.gap].center - events[caret.gap].left - 1 :
            last ? last.center + last.right : side === 'before' ? -width + 1 : 1);
          interactive += line(cx, baseline - graceSize, cx, Math.max(baseline + 5, bottom), 'input-cursor grace-caret');
        }
      }
      const tuplets = (score.tuplets ?? []).filter(group => group.lane === lane.id && group.at >= start && tickEnd(group) <= end)
        .map(group => {
          const members = items.filter(item => item.at >= group.at && item.at < tickEnd(group));
          return { group, first: members[0], last: members.at(-1), members };
        }).filter(entry => entry.first && entry.last);
      const tupletRoofs = new Map<string, { top: number }>();
      const tupletInk = new Map<InkBox, typeof tuplets[number]>();
      const innerRoofs: { from: number; to: number; top: number }[] = [];
      // If only one endpoint coincides, the longer curve goes outside the
      // tuplet. With both endpoints shared, keep the short arc inside.
      const encloses = (link: Link, entry: typeof tuplets[number]) =>
        link.from.at <= entry.first.at && link.to.at >= entry.last!.at &&
        (link.from.at < entry.first.at || link.to.at > entry.last!.at);
      const lastAnchor = (entry: typeof tuplets[number]) => entry.last!.tail.at(-1) ?? entry.last!.at;
      const internalWedge = (link: Link, entry: typeof tuplets[number]) =>
        (link.kind === 'crescendo' || link.kind === 'diminuendo') &&
        (link.fromAt ?? link.from.at) >= entry.first.at && (link.toAt ?? link.to.at) <= lastAnchor(entry);
      const emitTuplet = (entry: typeof tuplets[number]) => {
        if (tupletRoofs.has(entry.group.id)) return;
        const { group, first, last, members } = entry;
        const pick = { kind: 'tuplet', id: group.id } as const;
        const x1 = relative(first.at, lane.id) - 1.5;
        const x2 = relative(last!.tail.at(-1) ?? last!.at, lane.id) + 1.5;
        const children = tuplets.filter(item => item.group.parent === group.id);
        for (const child of children) emitTuplet(child);
        const top = Math.min(...members.map(item => digitClearance.get(item)!), ...innerRoofs
          .filter(ink => ink.from >= first.at && ink.to <= lastAnchor(entry)).map(ink => ink.top),
          ...children.map(child => tupletRoofs.get(child.group.id)!.top)) - 4 -
          (spans.some(link => internalWedge(link, entry)) ? 14 : 0);
        const parent = (score.tuplets ?? []).find(item => item.id === group.parent);
        const identity = Math.abs(group.length / tupletScale(parent) - tupletWritten(group)) < 1e-6;
        const caption = identity ? `${group.count}:${group.count}` : String(group.count);
        const {shape,mid,rise}=tupletBridge(x1,x2,top,measured(caption,'expression').width*.37);
        const box = { left: x1, right: x2, top: top - rise - 7, bottom: top + 1 };
        const result = placed(pick, path(shape, 'arc tuplet-arc') + path(shape, 'line-hit') +
          text(mid, top - rise + 3, caption, 'tuplet-number'), box);
        if (occupies(pick)) { tupletRoofs.set(group.id, { top: result.box.top }); tupletInk.set(result.box, entry); }
        else tupletRoofs.set(group.id, { top: Infinity });
        interactive += result.drawing;
      };
      const wedges: Link[] = [];
      const sortedSpans = [...spans].sort((first, second) =>
        (tuplets.length ? 0 : Number(first.kind !== 'tie') - Number(second.kind !== 'tie')) ||
        (first.to.at - first.from.at) - (second.to.at - second.from.at));
      const roofs: { start: number; end: number; y: number; from: number; to: number }[] = [];
      const endpointGlyph = (link: Link, head: boolean) => {
        const token = head ? link.from : link.to;
        const ordered = tokenGlyphs(token)!;
        const index = head ? link.pitch : link.targetPitch;
        return ordered.find(item => item.index === index) ?? ordered[0];
      };
      const anchor = (link: Link, head: boolean): { point: [number, number]; maxY: number } => {
        const token = head ? link.from : link.to;
        const glyph = endpointGlyph(link, head);
        const top = topOf(token, glyph);
        const y = Math.min(top - 2, offset(lane, token.at) + (glyph?.y ?? 0) - 12 * tokenScale(token));
        return { point: [relative(token.at, lane.id) + (glyph?.depth ? (head ? digitHalf : -digitHalf) : 0), y], maxY: top - y - .5 };
      };
      if (input && pendingSlur?.lane === lane.id) {
        const startToken = items.find(item => item.note.id === pendingSlur.id && item.at === pendingSlur.at &&
          !item.note.unpitched && item.note.pitches.length);
        if (startToken) {
          const [x, y] = anchor({ from: startToken, to: startToken, kind: 'slur', short: true }, true).point;
          const edge = Math.min(rightEdge - 1, x + 23);
          if (edge > x) {
            const roof = localCeiling(y - 5, x + 2, edge, obstacles);
            interactive += path(arcGeometry([x, y], [edge, roof], false, roof, true, false).path, 'arc pending-slur');
            reserve(x, edge, roof, y);
          }
        }
      }
      for (const link of sortedSpans) {
        const head = link.from.at >= start;
        const tail = link.to.at < end;
        if (link.kind === 'tie' || link.kind === 'slur') {
          const below = tuplets.filter(entry => encloses(link, entry));
          for (const entry of below) emitTuplet(entry);
          const headAnchor = head ? anchor(link, true) : undefined, tailAnchor = tail ? anchor(link, false) : undefined;
          const from: [number, number] = headAnchor?.point ?? [LEFT + 3, offset(lane, minTick) - 24];
          const to: [number, number] = tailAnchor?.point ?? [rightEdge - 4, offset(lane, Math.max(minTick, maxTick - 1)) - 24];
          for (const entry of below) {
            const y = tupletRoofs.get(entry.group.id)!.top - 2;
            if (link.from.at === entry.first.at) from[1] = Math.min(from[1], y);
            if (link.to.at === entry.last!.at) to[1] = Math.min(to[1], y);
          }
          const element = linkOf(link);
          const mode = appearance(element)?.arcShape;
          const short = mode ? mode === 'short' : link.short;
          const p = placement(element);
          const enclosed = items.filter(token => token.at >= link.from.at && token.at <= link.to.at);
          const innerTie = link.kind === 'tie' && !!endpointGlyph(link, true)?.depth && !!endpointGlyph(link, false)?.depth;
          const overlaps = roofs.filter(item => from[0] < item.end - .5 && to[0] > item.start + .5 &&
            (link.from.at !== item.to && link.to.at !== item.from));
          const initialFrom = [...from] as [number, number], initialTo = [...to] as [number, number];
          if (headAnchor) from[1] += Math.min(p.fromY ?? 0, headAnchor.maxY);
          if (tailAnchor) to[1] += Math.min(p.toY ?? 0, tailAnchor.maxY);
          [from[0], to[0]] = lineEnds(from[0], to[0], head, tail, p, short ? 5 : 6);
          const localCeiling = Math.min(offset(lane, Math.max(minTick, link.from.at)), offset(lane, Math.min(maxTick - 1, link.to.at))) - 9;
          const blockingDigits = enclosed.filter(token => token !== link.from && token !== link.to).map(token => digitClearance.get(token)! - 3);
          const blockingRoof = Math.min(...blockingDigits, ...overlaps.map(item => item.y - 4),
            ...below.map(entry => tupletRoofs.get(entry.group.id)!.top - 3));
          const roofAt = (a: typeof from, b: typeof to, height = 0) => {
            const room = [head ? a[1] : Infinity, tail ? b[1] : Infinity];
            const available = innerTie ? Infinity : blockingRoof;
            if (short) {
              const baseline = head && tail ? (a[1] + b[1]) / 2 : Math.min(localCeiling, ...room);
              return Math.min(baseline - Math.max(1, shortArcRise(b[0] - a[0], style.digit.size) + height), available);
            }
            const innerCeiling = offset(lane, minTick) + (endpointGlyph(link, true)?.y ?? 0) - 12 * tokenScale(link.from);
            const base = (innerTie ? Math.min(...(head || tail ? room : [innerCeiling])) :
              Math.min(localCeiling, ...room, ...enclosed.map(token => digitClearance.get(token)!))) - 8;
            return Math.min(base - height, available, ...room.map(y => y - .5));
          };
          const key = appearanceKey(element);
          const rise = link.kind === 'slur' && !short ? arcRaises.get(key) ?? 0 : 0;
          const roof = roofAt(from, to, (p.height ?? 0) + rise);
          const geometry = arcGeometry(from, to, short, roof, head, tail);
          const duration=Math.max(1e-6,link.to.at-link.from.at);
          const shape=arcPath(element,geometry.path,'arc '+link.kind,to[0]-from[0],head?0:(minTick-link.from.at)/duration,tail?1:(maxTick-link.from.at)/duration);
          const handles = picked(element) ? (head ? makeHandle('from', ...from, headAnchor?.maxY) : '') + (tail ? makeHandle('to', ...to, tailAnchor?.maxY) : '') +
            makeHandle('height', ...geometry.middle) : '';
          const referenceRoof = roofAt(initialFrom, initialTo);
          const reference = arcGeometry(initialFrom, initialTo, short, referenceRoof, head, tail);
          const points = [from[0], geometry.middle[0], to[0], ...Array.from(
            { length: Math.floor((to[0] - from[0]) / 5) }, (_, i) => from[0] + (i + 1) * 5)].sort((a, b) => a - b);
          const stroke = engraving.arc / 2;
          const profile = points.slice(1).map((x, i) => {
            const left = points[i], heights = [geometry.yAt(left), geometry.yAt(x), geometry.yAt((left + x) / 2)];
            return { left: left - stroke, right: x + stroke, top: Math.min(...heights) - stroke, bottom: Math.max(...heights) + stroke };
          });
          const result = placed(element, shape + path(geometry.path, 'line-hit') + handles,
            { left: from[0], right: to[0], top: geometry.top, bottom: Math.max(head ? from[1] : roof, tail ? to[1] : roof) }, rightEdge,
            { left: initialFrom[0], right: initialTo[0], top: reference.top, bottom: Math.max(head ? initialFrom[1] : referenceRoof, tail ? initialTo[1] : referenceRoof) }, profile);
          interactive += result.drawing;
          if (occupies(element)) {
            innerRoofs.push({ from: link.from.at, to: link.to.at, top: result.box.top });
            if (link.kind === 'slur' && !short) longArcs.push({ key, left: result.box.left, right: result.box.right,
              movable: !p.height && !p.y,
              profile: result.ink });
          }
          if (!innerTie && occupies(element)) {
            roofs.push({ start: result.box.left, end: result.box.right, y: result.box.top, from: link.from.at, to: link.to.at });
          }
        } else if (link.kind === 'slide' || link.kind === 'tremolo') {
          const element = linkOf(link);
          const p = placement(element);
          const left = head ? relative(link.from.at, lane.id) + 6 : LEFT + 3;
          const right = tail ? relative(link.to.at, lane.id) - 6 : rightEdge - 4;
          if (right <= left + 1) continue;
          const mid = (left + right) / 2;
          const roof = localCeiling(Math.min(head ? anchor(link, true).point[1] : Infinity,
            tail ? anchor(link, false).point[1] : Infinity, offset(lane, minTick) - 8), left, right, obstacles) - 1;
          const y = Number.isFinite(roof) ? roof : offset(lane, minTick) - 15;
          const up = sound(endpointGlyph(link, false)?.pitch ?? link.to.note.pitches[0], measures[link.to.measure].tonic) >=
            sound(endpointGlyph(link, true)?.pitch ?? link.from.note.pitches[0], measures[link.from.measure].tonic);
          const from: [number, number] = [clamp(left + (p.from ?? 0), marginLeft, right - 2), y - (up ? 0 : 5)];
          const to: [number, number] = [clamp(right + (p.to ?? 0), from[0] + 2, rightEdge), y - (up ? 5 : 0)];
          const stroke = link.kind === 'slide' ? line(...from, ...to, 'slide-mark') :
            Array.from({ length: link.strokes ?? 3 }, (_, i) => line(mid - 4, y - i * 2.8, mid + 4, y - 3 - i * 2.8, 'tremolo-mark')).join('');
          const handles = picked(element) ? (head ? makeHandle('from', ...from) : '') + (tail ? makeHandle('to', ...to) : '') : '';
          interactive += placed(element, stroke + line(...from, ...to, 'line-hit') + handles,
            { left: from[0], right: to[0], top: y - 12, bottom: y + 1 }, rightEdge, undefined, undefined, true).drawing;
        } else wedges.push(link);
      }
      for (const entry of tuplets) if (!spans.some(link => internalWedge(link, entry))) emitTuplet(entry);
      const beamFloors = new Map<Token, number>();
      const beamShifts = new Map<Token, number>();
      const articulations: (() => void)[] = [];
      const rhythmicBottom = new Map<VoiceBand, number>();
      for (let index = 0; index < items.length;) {
        if (!items[index].bars) { index++; continue; }
        let next = index + 1;
        while (next < items.length && connected(items[next - 1], items[next], 1) && offset(lane, items[next - 1].at) === offset(lane, items[next].at)) next++;
        const run = items.slice(index, next);
        const shiftY = clamp(run.map(token => placement(rhythmDetailPick(token, 'beam')).y).find(value => value !== undefined) ?? 0, -2, 50);
        const floor = Math.max(...run.map(token => (tokenGlyphs(token)!.at(-1)?.y ?? 0) + 8 * tokenScale(token))) + shiftY;
        for (const token of run) { beamFloors.set(token, floor); beamShifts.set(token, shiftY); }
        index = next;
      }
      for (const [index, token] of items.entries()) {
        const glyphs = tokenGlyphs(token)!;
        const base = beamFloors.get(token) ?? 0;
        const beam = token.bars ? base + (token.bars - 1) * 3 : -Infinity;
        const dy = offset(lane, token.at);
        const x = relative(token.at, lane.id);
        const next = items[index + 1];
        for (let level = 1; level <= token.bars; level++) {
          const right = next && connected(token, next, level) && offset(lane, next.at) === dy ? relative(next.at, lane.id) : x + 5;
          const top = dy + base + (level - 1) * 3;
          reserve(x - 5, right, top - .68, top + .68);
        }
        const bottom = dy + (glyphs.at(-1)?.y ?? 0);
        const dp = rhythmDetailPick(token, 'dot'), dotPlace = placement(dp);
        if (occupies(dp)) for (let dot = 0; dot < token.dots; dot++) reserve(x + 7.5 + dot * 4 + (dotPlace.x ?? 0), x + 10.5 + dot * 4 + (dotPlace.x ?? 0), bottom + .5 + (dotPlace.y ?? 0), bottom + 3.5 + (dotPlace.y ?? 0));
        for (const at of token.tail) {
          const dash = relative(at, lane.id), baseline = offset(lane, at) + 1;
          if (occupies({ kind: 'extension', id: token.note.id, at }))
            reserve(dash - 5, dash + 5, baseline - STROKE_RADIUS, baseline + STROKE_RADIUS);
        }
        let noteBottom = Math.max(beam + 0.675, (glyphs.at(-1)?.y ?? 0) + 6 * tokenScale(token));
        for (const glyph of glyphs) if (glyph.octave < 0) {
          const floor = glyph === glyphs.at(-1) && token.bars ? beam : glyph.y + 7 * tokenScale(token);
          noteBottom = Math.max(noteBottom, floor - glyph.octave * 4 + 1.48);
          reserve(x - 1.48, x + 1.48, dy + floor + 2.52, dy + floor - glyph.octave * 4 + 1.48);
        }
        lowest = Math.max(lowest, noteBottom);
        if (hasDivisi) {
          const slice = bandAt(lane, token.at);
          rhythmicBottom.set(slice, Math.max(rhythmicBottom.get(slice) ?? -Infinity, dy + noteBottom));
        }
      }
      const inlineInk: InkBox[] = [];
      for (const token of items) for (const { at, words, extension } of textAnchors(token)) {
        const leading = leadingText(token, words.interNoteText, extension);
        if (!leading) continue;
        const { pick, width, ascent, descent, align, value, side } = leading;
        const p = placement(pick);
        const layout = occupies(pick);
        const squeeze = layout ? factor : 1;
        const dy = offset(lane, at);
        const edge = side < 0 ? 'left' : 'right';
        const clearance = extension === undefined
          ? group[token.measure - group[0].index].noteInk.get(token)?.[edge] ?? digitHalf : Math.max(5, spacing.note);
        const slackKey = lanePositions.get(lane.id)?.has(at) ? JSON.stringify([lane.id, at]) : String(at);
        const slack = columnSlack.get(slackKey)?.[edge] ?? 0;
        const outward = layout ? clamp((p.x ?? 0) * side, 0, slack) * squeeze : (p.x ?? 0) * side;
        const near = relative(at, lane.id) + side * ((clearance + leadingGap) * squeeze + outward);
        const left = side < 0 ? near - width * squeeze : near;
        const right = left + width * squeeze;
        const y = dy + 1;
        const vertical = obstacles.filter(box => intersectsX(box, left, right));
        const nextY = y + (layout ? legalY(p.y ?? 0, vertical.map(box => [box.top - y - descent - 1, box.bottom - y + ascent + 1])) : p.y ?? 0);
        const x = right - (align === 'start' ? width : align === 'end' ? 0 : width / 2);
        const shape = formatted(pick, x, nextY, value, 'expression');
        const drawing = squeeze < 1 ? `<g transform="translate(${right} 0) scale(${squeeze} 1) translate(${-right} 0)">${shape}</g>` : shape;
        interactive += label(pick, layout ? `<g data-note-text-limits="${side < 0 ? [-slack, 1200] : [-1200, slack]}">${drawing}</g>` : drawing);
        if (layout) {
          const box = { left, right, top: nextY - ascent, bottom: nextY + descent };
          inlineInk.push(box);
          obstacles.push(box);
        }
      }
      const verseHeights = new Map<number, number>();
      for (const token of items) if (!token.continuation) for (const verse of noteVerses(token.note)) if (verse.text) {
        const pick = markOf(token, 'lyric', verse.number);
        if (!occupies(pick)) continue;
        const m = lyricLayout(verse.text, appearance(pick)?.text, verse.rhythm, verse.align);
        verseHeights.set(verse.number, Math.max(verseHeights.get(verse.number) ?? 0, m.ascent + m.descent));
      }
      const rhythmicFloor = lowest;
      const lyricBaseline = rhythmicFloor + spacing.lyric + Math.max(12, style.lyric.size - 2, ...verseHeights.values());
      const extending = (extensions.get(lane.id) ?? []).filter(extension => extension.at < end && extension.end > start);
      const verseRows = [...new Set([
        ...items.flatMap(token => token.continuation ? [] : noteVerses(token.note)
          .filter(verse => occupies(markOf(token, 'lyric', verse.number))).map(verse => verse.number)),
        ...extending.filter(extension => occupies({ kind: 'mark', field: 'lyric-extension', id: extension.id, verse: extension.verse }))
          .map(extension => extension.verse),
        ...(lyricEdit?.lane === lane.id && lyricEdit.at >= start && lyricEdit.at < end
          ? lyricEdit.rows ?? [lyricEdit.verse] : [])
      ])].sort((left, right) => left - right);
      const verseRow = (number: number) => verseRows.filter(verse => verse < number).length;
      const lyricGap = spacing.lyric + Math.max(12, style.lyric.size - 2, ...verseHeights.values());
      const verseFloors = new Map<VoiceBand, number>();
      for (const slice of bandsFor(lane)) if (hasDivisi && slice.lanes.includes(lane)) {
        verseFloors.set(slice, Math.max(offset(lane, slice.start) + (lane.parent ? 14.5 : bracketed ? 10 : 9),
          rhythmicBottom.get(slice) ?? -Infinity));
      }
      const verseY = (number: number, at: number) => lyricShift + (hasDivisi ? (verseFloors.get(bandAt(lane, at)) ?? rhythmicFloor) + lyricGap : lyricBaseline) +
        verseRows.filter(verse => verse < number).reduce((sum, verse) => sum + Math.max(style.lyric.size, verseHeights.get(verse) ?? 0) + 3, 0);
      const localLyricY = (baseline: number, left: number, right: number, ascent: number, descent: number) => {
        const nearby = inlineInk.filter(box => intersectsX(box, left, right)).sort((a, b) => a.top - b.top);
        for (const box of nearby) if (baseline + descent + 1 > box.top && baseline - ascent - 1 < box.bottom)
          baseline = box.bottom + ascent + 1;
        return baseline;
      };
      const addLyric = (number: number, shape: string, bottom?: number) => {
        const stretch = spacing.lyric + 3 * verseRow(number);
        lyrics.set(stretch, (lyrics.get(stretch) ?? '') + shape);
        if (bottom !== undefined && bottom >= lowest) {
          lowest = bottom;
          lyricWeight = stretch;
        }
      };
      const placedLyrics = new Map<string, { box: InkBox; at: number; verse: number; baseline: number }>();
      const lyricJobs: (()=>void)[]=[];
      for (const [index, token] of items.entries()) {
        const y = offset(lane, token.at);
        const scale = tokenScale(token);
        const x = relative(token.at, lane.id);
        const ordered = tokenGlyphs(token)!;
        const pitchBottom = y + (ordered.at(-1)?.y ?? 0);
        const beamY = y + (beamFloors.get(token) ?? 0);
        if(lyricEdit) lyricJobs.push(()=>{
        if (lyricEdit?.lane === lane.id && lyricEdit.at === token.at) {
          const baseline = localLyricY(verseY(lyricEdit.verse, token.at), x - 6, x + 6, style.lyric.size * .86, 4);
          addLyric(lyricEdit.verse, `<circle class="lyric-anchor" cx="${x}" cy="${baseline}" r="0"/>`, baseline + 4);
          if (hasDivisi) reserve(x - 2, x + 2, baseline - style.lyric.size, baseline + 4);
        }
        });
        if (!token.exact) warnings.add('谱中存在首版无法精确绘制的细分时值。');
        const localBar=token.measure-group[0].index;
        const run=group[localBar]?.fold;
        if(run){
          if(run>0&&token.at===group[localBar].start){
            const l=bars[localBar]+10,r=bars[localBar+run]-10;
            const style=score.measures[token.measure].foldSettings;
          const shape=`<g transform="translate(${Number(style?.x)||0} ${Number(style?.y)||0})" class="multi-rest" aria-label="${run} 小节休止"><path stroke="currentColor" stroke-width="1.3" d="M${l} -6v12 M${r} -6v12"/><path stroke="currentColor" stroke-width="${Number(style?.stroke)||4}" d="M${l} 0H${r}"/>${style?.count===false?'':`<text x="${(l+r)/2}" y="-6" text-anchor="middle" font-size="${Number(style?.size)||15}">${run}</text>`}</g>`;
            interactive+=label({kind:'pitch',id:token.note.id,at:token.at,index:0},shape);
            reserve(l,r,-20,8);
          }
          continue;
        }
        const caret = editor ? `data-caret-at="${token.at}" data-caret-position="${caretPosition(token).join(',')}"${token.bars ? ` data-guide-bottom="${beamY + (token.bars - 1) * 3 + .68}"` : ''}` : undefined;
        if (!ordered.length) {
          const digit = token.note.placeholder
            ? `<rect class="digit placeholder-digit" aria-label="待填音" x="${x - placeholderWidth / 2}" y="${y + 5.5 + placeholderTop}" width="${placeholderWidth}" height="${Math.max(1, placeholderHeight)}" fill="none" stroke="currentColor" stroke-width="${digitStroke}" pointer-events="all"/>`
            : text(x, y + 5.5, token.note.unpitched ? 'X' : '0', 'digit');
          interactive += label({ kind: 'pitch', id: token.note.id, at: token.at, index: 0 }, digit, caret);
        }
        for (const glyph of ordered) {
          const digitY = y + glyph.y;
          const element = { kind: 'pitch', id: token.note.id, at: token.at, index: glyph.index } as const;
          let shape = text(x, digitY + 5.5, glyph.pitch.degree, 'digit');
          if (scale !== 1) shape = `<g transform="translate(0 ${digitY * (1 - scale)}) scale(1 ${scale})">${shape}</g>`;
          for (let octave = 0; octave < Math.abs(glyph.octave); octave++) {
            const floor = glyph === ordered.at(-1) && token.bars ? beamY + (token.bars - 1) * 3 : digitY + 7 * scale;
            shape += dot(x, glyph.octave > 0 ? digitY - 10 * scale - octave * 4 : floor + 4 + octave * 4);
          }
          interactive += label(element, shape, glyph === ordered[0] ? caret : undefined);
        }
        if (token.dots) {
          const dp = rhythmDetailPick(token, 'dot'), p = placement(dp);
          const shape = (ordered.length ? ordered.map(g => y + g.y) : [pitchBottom]).map(base =>
            Array.from({length: token.dots}, (_, i) => dot(x + 9 + i * 4, base + 2)).join('')).join('');
          interactive += label(dp, shift(shape, p.x, p.y));
        }
        for (const at of token.tail) {
          const left = relative(at, lane.id) - 5, right = relative(at, lane.id) + 5, baseline = offset(lane, at) + 1;
          interactive += label({ kind: 'extension', id: token.note.id, at },
            line(left, baseline, right, baseline, 'extension') + line(left, baseline, right, baseline, 'line-hit'),
            editor ? `data-extension-caret="${at}" data-caret-position="${[left - 3, baseline - 13, baseline + 9].join(',')}"` : undefined);
        }
        let beamShape = '';
        for (let level = 1; level <= token.bars; level++) {
          const beam = beamY + (level - 1) * 3;
          const previous = items[index - 1];
          const next = items[index + 1];
          const left = previous && connected(previous, token, level) && offset(lane, previous.at) === y ? (relative(previous.at, lane.id) + x) / 2 : x - 5;
          const right = next && connected(token, next, level) && offset(lane, next.at) === y ? (relative(next.at, lane.id) + x) / 2 : x + 5;
          beamShape += line(left, beam, right, beam, 'beam') + line(left, beam, right, beam, 'beam-hit');
        }
        if (beamShape) interactive += label(rhythmDetailPick(token, 'beam'), beamShape, `data-beam-shift="${beamShifts.get(token) ?? 0}"`);
        if (!token.continuation) {
          articulations.push(() => {
            const markY = digitClearance.get(token)! - 2.5;
            for (const kind of ORNAMENT_KINDS) {
              const item = token.note.ornaments?.[kind];
              if (!item) continue;
              const element = { kind: 'mark', id: token.note.id, field: 'ornament', ornament: kind } as const;
              const until = token.tail.at(-1) ?? token.at;
              const waveEnd = item.wave ? Math.min(rightEdge - 3, Math.max(x + 16, relative(until, lane.id))) : x + 6;
            if(kind==='tremolo'&&score.rules){
              const strokes=item.strokes??3, tx=x+digitHalf+3, ty=Math.max(pitchBottom+8,beamY+token.bars*3+2);
              const strokesShape=Array.from({length:strokes},(_,i)=>line(tx,ty+i*3,tx+7,ty+i*3-3,'tremolo-mark')).join('');
              stack('ornament',element,strokesShape,{left:tx,right:tx+7,top:ty-3,bottom:ty+strokes*3},1,'below');
              continue;
            }
            const shape = kind === 'tremolo' ? Array.from({ length: item.strokes ?? 3 }, (_, i) => line(x - 4, markY - i * 3, x + 4, markY - i * 3 - 3, 'tremolo-mark')).join('') :
              shift(ornamentVector(kind, kind === 'trill' && item.wave ? waveEnd - x - 7 : 0), x, markY);
              const changes = [item.upper, item.lower].flatMap((value, i) => value === undefined ? [] :
                [text(score.rules?x:x + (i ? 8 : -8), score.rules?(i?markY+10:markY-11):markY-8, accidentalSign(value), 'ornament-text')]);
              stack('ornament', element, shape + changes.join(''), { left: x - 9, right: Math.max(x + 9, waveEnd + 2),
                top: markY - (changes.length ? 20 : 11), bottom: markY + (score.rules&&item.lower!==undefined?12:2) }, 2);
            }
            const mark = (field: 'staccato' | 'accent' | 'fermata' | 'tenuto', shape: string) => {
              const element = markOf(token, field);
              const width = { staccato: 2.5, accent: 5.5, tenuto: 4.5, fermata: 6.5 }[field];
              stack(field, element, shape, { left: x - width, right: x + width, top: markY - 7,
                bottom: markY + (field === 'fermata' ? .5 : 2) });
            };
            if (token.note.staccato) mark('staccato',softNotes.has(token.note.id)?`<circle class="solid" cx="${x}" cy="${markY-2.5}" r="1.85"/>`: `<path class="solid" d="M${x - 2.3} ${markY - 6}h4.6L${x} ${markY}Z"/>`);
            if (token.note.accent) mark('accent', path(`M${x - 5} ${markY - 5}l10 3-10 3`));
            if (token.note.tenuto) mark('tenuto', line(x - 4, markY - 1, x + 4, markY - 1, 'tenuto'));
            const breath = breathShape(token.note.breath);
            if (breath) {
              const next = items[index + 1];
              const half = breath === 'upbow' || breath === 'salzedo' ? 4.5 : 2.6;
              const breathX = Math.min(relative(token.at + token.length, lane.id) - half, next ? (x + relative(next.at, lane.id)) / 2 : rightEdge - half);
              const breathY = y - 7;
              const shape = { upbow: 'M-4 -7L0 0L4 -7', comma: 'M0 -7c3 0 2 4 -2 7 1 -2 2 -4 1 -5q-2 -1 1 -2Z',
                tick: 'M-2 -1L2 -7', salzedo: 'M-4 -7L0 0L4 -7M-2 -3H2' }[breath];
              const drawing = shift(path(shape, breath === 'comma' ? 'solid breath-comma' : 'breath-' + breath), breathX, breathY);
              stack('breath', markOf(token, 'breath'), drawing,
                { left: breathX - half, right: breathX + half, top: breathY - 8, bottom: breathY + .5 });
            }
            if (token.note.fermata) mark('fermata', fermataShape(x, markY));
          });
          if(token.note.verses?.length||token.note.lyric) lyricJobs.push(()=>{
          for (const verse of noteVerses(token.note)) if (verse.text) {
            const element = markOf(token, 'lyric', verse.number);
            const word = verse.text;
            const face = appearance(element)?.text;
            const sides = lyricLayout(word, face, verse.rhythm, verse.align);
            const { ascent, descent } = sides;
            const natural = verseY(verse.number, token.at);
            const prefix=verse.prefix??'', col=captionSpace(token,verse.number,sides.left,sides.right,face,verseRows);
        const before=x-col.before, left=before-col.prefixWidth, right=x+col.after;
          const baseline = localLyricY(natural,left,right,ascent,descent);
          let shape=sides.draw(element,x,baseline);
          const result=placed(element,shape,{left:x-sides.left,right:x+sides.right,top:baseline-ascent,bottom:baseline+descent});
        const caption=(part:'prefix'|'open'|'close')=>({kind:'lyric-hyphen',part,id:token.note.id,verse:verse.number} as const);
        if(prefix){
          const pick=caption('prefix'),font=col.font;
          const px=before-4+result.dx, py=baseline+result.dy;
          const info=measured(prefix,'lyric',font);
          const part=placed(pick,formatted(pick,px,py,prefix,'lyric','end',font),{left:px-info.width,right:px,top:py-info.ascent,bottom:py+info.descent});
          addLyric(verse.number,part.drawing,occupies(pick)?part.box.bottom:undefined);
        }
        for(const side of ['open','close'] as const){
          if(verse.brace!==side&&verse.brace!=='both')continue;
          const pick=caption(side),leftSide=side==='open',look=appearance(pick);
          const top=baseline-ascent+result.dy, requested=verse.rows??2,index=verseRows.indexOf(verse.number);
          const last=Math.min(verseRows.length-1,index+requested-1);
          const bottom=baseline+result.dy+descent+Math.max((requested-1)*(style.lyric.size+3),verseY(verseRows[last],token.at)-natural);
          const edge=(leftSide?x-col.openEdge:x+col.closeEdge)+result.dx, dir=leftSide?-1:1;
          const w=Math.max(3,Number(look?.braceWidth)||7),stroke=Number(look?.braceStroke)||1;
          const brace=`<g transform="translate(${edge} ${top}) scale(${dir*w/10} ${(bottom-top)/100})"><path class="solid" fill="currentColor" d="M0 0 C12 6 1 42 10 50 C1 58 12 94 0 100 C8 91 -2 58 8.6 50 C-2 42 8 9 0 0Z" stroke="currentColor" stroke-width="${stroke*.16}"/><rect x="0" y="0" width="10" height="100" fill="transparent"/></g>`;
          const part=placed(pick,brace,{left:edge-(leftSide?w:0),right:edge+(leftSide?0:w),top,bottom});
          addLyric(verse.number,part.drawing,occupies(pick)?part.box.bottom:undefined);
        }
            if (appearance(element)?.visible !== false) placedLyrics.set(appearanceKey(element), { box: result.box, at: token.at,
              verse: verse.number, baseline: baseline + result.dy });
            if (baseline > natural && occupies(element)) inlineInk.push(result.box);
            addLyric(verse.number, result.drawing, occupies(element) ? result.box.bottom : undefined);
          }
          });
        }
      }

      const dynamics: { element: ElementSelection; from?: number; to?: number; center: number;
        box: InkBox; draw: (center: number) => string; provisional?: InkBox; fixed?: boolean }[] = [];
      const dynamicWidths = new Map<number, number>();
      const anchored = [...(timeMarksByLane.get(lane.id) ?? []), ...(lane === active[0] ? globalComments : [])].filter(mark =>
        (mark.kind === 'symbol' && mark.end !== undefined ? mark.at < end && mark.end > start :
          mark.at >= start && (mark.at < end || mark.at === end && end === prepared.measures.at(-1)!.end &&
            mark.kind === 'symbol' && mark.symbol.anchor === 'barline')));
      const timedDynamics = new Map(anchored.flatMap(mark => mark.kind === 'dynamic' ? [[mark.at, mark] as const] : []));
      const dynamicEntries = [
        ...items.flatMap(token => !token.continuation && token.note.dynamic && !timedDynamics.has(token.at) ?
          [{ at: token.at, value: token.note.dynamic, pick: markOf(token, 'dynamic') as ElementSelection }] : []),
        ...[...timedDynamics.values()].map(mark => ({ at: mark.at, value: mark.text, pick: { kind: 'time-mark', id: mark.id } as const }))
      ];
      const below=score.rules?.dynamicsSide==='below'||score.rules?.dynamicsSide==='auto'&&laneMap.get(lane.parent??lane.id)?.instrument==='instrumental';
      const dynSide=below?'below':'above';
      for (const { at, value: dynamic, pick } of dynamicEntries) {
        const side=appearance(pick)?.notation??score.rules?.dynamicsSide;
        const below=side==='below'||side==='auto'&&laneMap.get(lane.parent??lane.id)?.instrument==='instrumental';
        const dynSide=below?'below':'above';
        const x = relative(at, lane.id);
        const size = measured(dynamic, 'dynamic', appearance(pick)?.text);
        const half = Math.max(7, size.width / 2);
        if (occupies(pick)) dynamicWidths.set(at, half);
        const baseline = offset(lane, at)+(below?22:-13);
        stack('dynamic', pick, '', { left: x - half, right: x + half, top: baseline - size.ascent, bottom: baseline + size.descent },
          2.5, dynSide, (box, dx, dy, metadata, warning) => {
            const center = (box.top + box.bottom) / 2;
            dynamics.push({ element: pick, from: at, to: at, center, box,
              fixed: placement(pick).manualY !== undefined, provisional: occupies(pick) ? box : undefined,
              draw: value => `<g ${metadata(value - center)}><g${value === center ? '' : ` transform="translate(0 ${value - center})"`}>` +
                `<rect class="dynamic-hit" x="${box.left}" y="${box.top}" width="${box.right - box.left}" height="${box.bottom - box.top}" fill="transparent"/>` +
                formatted(pick, x + dx, baseline + dy, dynamic, 'dynamic') + warning + '</g></g>' });
          });
      }
      for (const token of items) for (const { at, words, extension } of textAnchors(token)) {
        if (!words.text) continue;
        const x = relative(at, lane.id);
        const pick = textPick(token, 'text', extension);
        const size = measured(words.text, 'expression', appearance(pick)?.text);
        const half = size.width / 2;
        const baseline = offset(lane, at) - 11;
        stack('text', pick, formatted(pick, x, baseline, words.text, 'expression'),
          { left: x - half, right: x + half, top: baseline - size.ascent, bottom: baseline + size.descent }, 3);
      }
      for (const token of items) for (const { at, words, extension } of textAnchors(token)) {
        if (!words.rehearsal) continue;
        const x = relative(at, lane.id);
        const pick = textPick(token, 'rehearsal', extension);
        const size = measured(words.rehearsal, 'expression', appearance(pick)?.text);
        const half = Math.max(8, size.width / 2 + 4);
        const ascent = Math.max(13, size.ascent + 2);
        const baseline = offset(lane, at) - 14;
        stack('rehearsal', pick,
          `<rect class="rehearsal-box" x="${x - half}" y="${baseline - ascent}" width="${half * 2}" height="${ascent + 4}"/>` +
          formatted(pick, x, baseline, words.rehearsal, 'expression'),
          { left: x - half, right: x + half, top: baseline - ascent, bottom: baseline + 4 }, 3, 'above', undefined, { system: lane === active[0] });
      }
      for (const entry of tuplets) emitTuplet(entry);
      for (const mark of anchored) {
        if (mark.kind === 'dynamic') continue;
        const pick = { kind: 'time-mark', id: mark.id } as const;
        const at = Math.max(start, mark.at);
        const x = mark.kind === 'symbol' && mark.symbol.anchor === 'barline' ? measureEdges.get(at) ?? rightEdge : relative(at, lane.id);
        const baseline = offset(lane, Math.min(at, end - .001));
        if (mark.kind === 'comment') {
          const y = baseline - 26;
          const closed=editor&&!mark.explanation&&(mark.collapsed??!mark.printable);
          const format=mark.appearance?.text??{};
          let top=y-11,bottom=y+3,width=0,offset=0,svg='';
          if(!closed) for(const line of mark.text.split('\n')){
            const face={...format,runs:format.runs?.filter(r=>r.to>offset&&r.from<offset+line.length)
              .map(r=>({...r,from:Math.max(0,r.from-offset),to:Math.min(line.length,r.to-offset)}))};
            const size=Math.max(face.size??13,...(face.runs??[]).map(r=>r.face.size??0));
            const base=offset?bottom+size:y;
            if(!offset)top=y-size;
            bottom=base+size*.3;
            width=Math.max(width,measured(line,'expression',face).width);
            svg+=formatted(pick,x,base,line,'expression','start',face);
            offset+=line.length+1;
          }
          const left=x-width*(format.align==='middle'?.5:format.align==='end'?1:0);
          const icon=editor&&!mark.explanation?`<g class="comment-toggle" data-fold="${escape(mark.id)}" transform="translate(${left-16} ${y-11})"><rect x="-3" y="-3" width="20" height="20" fill="transparent"/><rect width="14" height="14" rx="2" fill="${mark.resolved?'#486957':'#305e8b'}"/><path transform="translate(1 1)" stroke="white" stroke-width="1.6" fill="none" d="${mark.resolved?'M2 6l3 3 5-6':closed?'M2 6h8M6 2v8':'M2 6h8'}"/></g>`:'';
          stack('text',pick,`<g class="${mark.printable?'printable-comment':'editor-comment'}"><title>${escape(mark.text)}</title>${icon}${svg}</g>`,
            {left:left-(icon?16:0),right:left+width,top,bottom},4);
          continue;
        }
        const definition = mark.symbol;
        const width = symbolWidth(definition);
        const y = definition.side === 'above' ? baseline - 18 - definition.size : baseline + 11;
        if (mark.end === undefined) {
          const left = x - (definition.align === 'right' ? width : definition.align === 'left' ? 0 : width / 2);
          const hit = `<rect class="custom-symbol-hit" x="${left}" y="${y}" width="${width}" height="${definition.size}" fill="transparent"/>`;
          stack('custom', pick, symbolDrawing(definition, left, y) + hit,
            { left, right: left + width, top: y, bottom: y + definition.size }, 3, definition.side);
          continue;
        }
        const right = Math.max(x + 2, relative(Math.min(mark.end, end), lane.id));
        const length = right - x;
        const middle = y + definition.size / 2;
        const mode = definition.lineMode ?? 'start';
        const hit = `<rect class="custom-symbol-hit" x="${x}" y="${y}" width="${length}" height="${definition.size}" fill="transparent"/>`;
        if(definition.technique && definition.anchor==='line'){
          const above=definition.side==='above';
          const cap=mark.at<start?'('+(definition.text??'')+')':definition.text??'';
          const cx=mark.at<start?LEFT:x-4, cy=middle+ (above?-2:2);
          const labelWidth=definition.size*cap.length*.52;
          const lineLeft=Math.min(right,cx+labelWidth+3);
          const stop=mark.end<=end?`M${right} ${cy}v${above?6:-6}`:'';
          const ink=`<text x="${cx}" y="${middle+definition.size*.32}" font-size="${definition.size}" font-style="italic">${escape(cap)}</text><path stroke="currentColor" d="M${lineLeft} ${cy}H${right}" stroke-dasharray="4 3" fill="none"/><path stroke="currentColor" d="${stop}" fill="none"/>`;
          stack('custom',pick,ink+hit,{left:cx,right:Math.max(right,cx+labelWidth),top:y,bottom:y+definition.size},3,definition.side);
          continue;
        }
        const shape = mode === 'stretch' ? `<g transform="translate(${x} 0) scale(${length / width} 1)">${symbolDrawing(definition, 0, y)}</g>` :
          mode === 'repeat' ? Array.from({ length: Math.min(140, Math.max(1, Math.floor(length / (width + 3)))) },
            (_, index) => symbolDrawing(definition, x + index * (width + 3), y)).join('') :
            (mark.at >= start ? symbolDrawing(definition, x, y) : '') +
            `<path d="M${Math.min(right, x + (mark.at >= start ? width + 3 : 0))} ${middle}H${right}" stroke="currentColor" fill="none" stroke-dasharray="3 3"/>`;
        stack('custom', pick, shape + hit, { left: x, right, top: y, bottom: y + definition.size }, 3, definition.side);
      }
      for (const token of items) if (!token.continuation) for (const mark of token.note.customMarks ?? []) {
        const element = { kind: 'custom-symbol', id: mark.id, note: token.note.id } as const;
        const width = symbolWidth(mark);
        const anchor = relative(token.at, lane.id);
        if(mark.technique?.startsWith('roll-')){
          const up=mark.technique==='roll-up';
          const glyphs=tokenGlyphs(token)!;
          const ink=group[token.measure-group[0].index].noteInk.get(token);
          const left=anchor-(ink?.graceLead??digitHalf+12)+graceGap('before');
          const top= Math.min(0,...glyphs.map(g=>g.y-4*Math.max(0,g.octave)));
          const bottom=Math.max(0,...glyphs.map(g=>g.y-4*Math.min(0,g.octave)));
          const y=offset(lane,token.at)+top+8-style.digit.size*chordScale*.52,h=Math.max(13,bottom-top+style.digit.size*chordScale+2);
          const shape=rollShape(left+5,y-8,h,up,mark.size/14);
          interactive+=placed(element,shape,{left,right:left+10,top:y-8,bottom:y-8+h}).drawing;
          continue;
        }
        const x = clamp(anchor - (mark.align === 'right' ? 0 : mark.align === 'left' ? width : width / 2), LEFT, rightEdge - width);
        const baseline = offset(lane, token.at);
        const y = mark.side === 'above' ? baseline - 16 - mark.size : baseline + 11;
        const hit = `<rect class="custom-symbol-hit" x="${x}" y="${y}" width="${width}" height="${mark.size}" fill="transparent"/>`;
        stack('custom', element, symbolDrawing(mark, x, y) + hit, { left: x, right: x + width, top: y, bottom: y + mark.size }, 3, mark.side);
      }
      for (const symbol of score.chordSymbols ?? []) if (symbol.lane === lane.id && symbol.at >= start && symbol.at < end) {
        const element = { kind: 'chord-symbol', id: symbol.id } as const;
        const value = symbol.text;
        const { width, ascent, descent } = measured(value, 'expression', appearance(element)?.text);
        const x = clamp(relative(symbol.at, lane.id) - width / 2, LEFT, rightEdge - width);
        const y = offset(lane, symbol.at) - 17 - descent;
        stack('chord', element, formatted(element, x, y, value, 'chord-symbol', 'start'),
          { left: x, right: x + width, top: y - ascent, bottom: y + descent }, 4);
      }
      if (lane === active[0]) {
        for (const bar of group) for (const mark of score.measures[bar.index].route ?? []) {
          const element = { kind: 'route', id: mark.id, index: bar.index } as const;
          const head = routeAtStart(mark);
          const at = head ? bar.start : bar.end;
          const caption = head ? (mark.kind === 'segno' ? '𝄋' : '𝄌') + (mark.target === '1' ? '' : ' ' + mark.target) : routeCaption(mark);
          const { width, ascent, descent } = measured(caption, 'expression', appearance(element)?.text);
          const x = clamp(head ? barEdge(bar.index) + 4 : barEdge(bar.index + 1) - width - 4, LEFT, rightEdge - width);
          const under=(appearance(element)?.notation?appearance(element)?.notation==='below':score.rules?.routeBelow)&&!head;
          const y = offset(lane, head ? at : at - .01)+(under?21+ascent:-21-descent);
          stack('route', element, formatted(element, x, y, caption, 'route-mark', 'start'),
            { left: x, right: x + width, top: y - ascent, bottom: y + descent }, 5, under?'below':'above', undefined, { system: true });
        }
        const fermatas = group.map((measure, i) => ({ index: measure.index + 1, x: boundaries[i], at: measure.end }));
        if (!group[0].index && startsRepeat(boundaryAt(score, 0).style)) fermatas.unshift({ index: 0, x: LEFT, at: start });
        for (const { index, x, at } of fermatas) if (boundaryAt(score, index).fermata) articulations.push(() => {
          const y = localCeiling(offset(lane, at, true) - 13, x - 7, x + 7, obstacles) - 5;
          interactive += placed({ kind: 'bar-fermata', index }, fermataShape(x, y), { left: x - 7, right: x + 7, top: y - 7, bottom: y + .5 },
            pageWidth, undefined, undefined, true).drawing;
        });
        for (const mark of score.tempoMarks ?? []) if (mark.at && mark.at >= start && mark.at < end) {
          const element = { kind: 'tempo-mark', id: mark.id } as const;
          const value = tempoLabel(mark);
          const { width, ascent, descent } = measured(value, 'expression', appearance(element)?.text);
          const x = clamp(relative(mark.at) - 2, LEFT, rightEdge - width);
          const y = offset(lane, mark.at) - 18 - descent;
          stack('tempo', element, formatted(element, x, y, value, 'tempo-text', 'start'),
            { left: x, right: x + width, top: y - ascent, bottom: y + descent }, 5, 'above', undefined, { system: true });
        }
      }
      if (lane === active[0]) for (const { ending, index, from, to } of endings) {
        const head = from >= start, tail = to <= end;
        const element = { kind: 'ending', index } as const;
        const p = placement(element);
        const startX = !head ? LEFT : ending.fromAt === undefined ? barEdge(ending.start - 1, LEFT) : relative(from);
        const endX = !tail ? rightEdge : ending.toAt === undefined ? barEdge(ending.end) : relative(to);
        const [left, right] = lineEnds(startX, endX, head, tail, p, head ? ending.passes.length * 10 + 12 : 4);
        const y = offset(lane, Math.max(start, from)) - 28;
        let shape = line(left, y, right, y) + line(left, y, right, y, 'line-hit');
        if (head) shape += line(left, y, left, y + 13)
          + text(left + 5, y + 10, ending.passes.map(n=>(appearance(element)?.notation?appearance(element)?.notation==='roman':score.rules?.houseRoman)&&n<=20?'X'.repeat(Math.floor(n/10))+['','I','II','III','IV','V','VI','VII','VIII','IX'][n%10]:n).join(',') + '.', 'ending-pass-number', 'start');
        if (tail && !ending.open) shape += line(right, y, right, y + 13);
        if (picked(element)) shape += (head ? makeHandle('from', left, y) : '') + (tail ? makeHandle('to', right, y) : '');
        stack('ending', element, shape, { left, right, top: y - 1, bottom: y + 14 }, 3, 'above', undefined, { system: true });
      }
      for (const { line: tempo, to } of tempoLines) if ((tempo.lane ? tempo.lane === lane.id : lane === active[0]) && tempo.from < end && to > start) {
        const element = { kind: 'tempo-line', id: tempo.id } as const;
        const p = placement(element);
        const head = tempo.from >= start, tail = to <= end;
        const caption = head ? tempo.label || tempo.kind : '';
        const { width, ascent, descent } = measured(caption, 'expression', appearance(element)?.text);
        const fromX = head ? relative(tempo.from) - 1 : LEFT + 2;
        const toX = tail ? measureEdges.get(to) ?? relative(to) : rightEdge - 2;
        const [left, right] = lineEnds(fromX, toX, head, tail, p, 5);
        const labelRight = left + width;
        const dashStart = head ? labelRight + 4 : left;
        const dash = right > dashStart + 1;
        const layoutDash = dash && tempo.dashLayout !== false;
        const y = offset(lane, Math.max(start, tempo.from)) - 14;
        let shape = caption ? formatted(element, left, y, caption, 'tempo-text', 'start') : '';
        if (dash) shape += `<g${tempo.dashVisible === false ? ' class="score-invisible"' : ''}>${line(dashStart, y - 2, right, y - 2, 'tempo-dashes')}${line(dashStart, y - 2, right, y - 2, 'line-hit')}</g>`;
        if (picked(element)) shape += (head ? makeHandle('from', left, y - 2) : '') + (tail ? makeHandle('to', right, y - 2) : '');
        const ink = [
          ...(caption ? [{ left, right: labelRight, top: y - ascent, bottom: y + descent }] : []),
          ...(layoutDash ? [{ left: dashStart, right, top: y - 2.6, bottom: y - 1.4 }] : [])
        ];
        stack('tempo-line', element, shape, { left, right: Math.max(labelRight, layoutDash ? right : left),
          top: Math.min(y - 2.6, ...ink.map(box => box.top)), bottom: Math.max(y - 1.4, ...ink.map(box => box.bottom)) }, 5,
          'above', undefined, { system: !tempo.lane, ink, right: Math.max(labelRight, right) });
      }
      for (const draw of articulations) draw();
      for (const link of wedges) {
        const from = link.fromAt ?? link.from.at;
        const to = link.toAt ?? link.to.at;
        const head = from >= start;
        // An explicit end at a barline belongs to the closing measure, even at a system break.
        const stopEdge = link.toAt === undefined ? undefined : measureEndEdges.get(to) ??
          [...measureEndEdges].find(([at]) => Math.abs(to - at) <= 2e-8)?.[1];
        if (to <= start + 2e-8) continue;
        const tail = stopEdge !== undefined || to < end;
        const baseLeft = head ? relative(from, lane.id) + 3 + (dynamicWidths.get(from) ?? 0) : LEFT + 3;
        const baseRight = stopEdge !== undefined ? stopEdge - 2 :
          tail ? relative(to, lane.id) - 2 - (dynamicWidths.get(to) ?? 0) : rightEdge - 3;
        if (baseRight <= baseLeft) continue;
        const element = linkOf(link);
        const dynamicText = link.source === undefined ? undefined : score.spans[link.source].dynamicText;
        const p = placement(element);
        const [left, right] = lineEnds(baseLeft, baseRight, head, tail, p, 9);
        const opening = (at: number) => {
          const fraction = clamp((at - from) / (to - from), 0, 1);
          return 4.5 * (link.kind === 'crescendo' ? fraction : 1 - fraction);
        };
        const caption = head ? dynamicText ?? '' : '';
        const size = measured(caption, 'dynamic');
        const first = dynamicText === undefined ? Math.max(!head && link.kind === 'diminuendo' ? engraving.continuation / 2 : 0, opening(head ? from : start)) : 0;
        const last = dynamicText === undefined ? Math.max(!tail && link.kind === 'crescendo' ? engraving.continuation / 2 : 0, opening(tail ? to : end)) : 0;
        const center = offset(lane, Math.max(start, from))+(below?16:-13);
        const half = dynamicText === undefined ? Math.max(first, last) : caption ? (size.ascent + size.descent) / 2 : .6;
        const box = { left, right: Math.max(right, left + size.width), top: center - half, bottom: center + half };
        const draw = (y: number) => {
          const handles = picked(element) ? (head ? makeHandle('from', left, y) : '') + (tail ? makeHandle('to', right, y) : '') : '';
          if (dynamicText !== undefined) {
            const dashStart = left + (caption ? size.width + 4 : 0);
            return (caption ? formatted(element, left, y + (size.ascent - size.descent) / 2, caption, 'dynamic', 'start') : '') +
              (dashStart < right ? line(dashStart, y, right, y, 'tempo-dashes') + line(dashStart, y, right, y, 'line-hit') : '') + handles;
          }
          const geometry = `M${left} ${y - first}L${right} ${y - last}M${left} ${y + first}L${right} ${y + last}`;
          return path(geometry, 'wedge') + path(geometry, 'line-hit') + handles;
        };
        stack('dynamic-line', element, '', box, 5, dynSide, (moved, dx, dy, metadata) => {
          const y = center + dy;
          dynamics.push({ element, from: head ? from : undefined, to: tail ? to : undefined, center: y, box: moved,
            draw: adjusted => `<g ${metadata(adjusted - y)}>${shift(draw(adjusted), dx, 0)}</g>`,
            fixed: placement(element).manualY !== undefined, provisional: occupies(element) ? moved : undefined });
        }, { ignores: other => {
          const entry = tupletInk.get(other);
          if (!entry) return false;
          const inside = (at: number) => at > entry.first.at && at < lastAnchor(entry);
          const outside = (at: number) => at < entry.first.at || at > lastAnchor(entry);
          return internalWedge(link, entry) || inside(from) && outside(to) || inside(to) && outside(from);
        } });
      }
      for (const item of stacked) if (placement(item.element).manualY !== undefined) drawStackedMark(item, true);
      // Manual marks reserve their final ink before automatic lyric placement.
      let lyricShift=0;
      if(verseRows.length) for(const box of pinned){
        if(box.bottom>rhythmicFloor) lyricShift=Math.max(lyricShift,box.bottom-rhythmicFloor+2);
      }
      for (const extension of extending) {
        const edge = (id: string, text: string, rhythm: LyricRhythm | undefined, side: 'left' | 'right') => {
          const pick = {kind:'mark', field:'lyric', id, verse:extension.verse} as const;
          const note = items.find(item => item.note.id === id)?.note;
          const w = lyricLayout(text, appearance(pick)?.text, rhythm, note?.verses?.find(v => v.number === extension.verse)?.align);
          return (placement(pick).x ?? 0) + (side === 'right' ? w.right : -w.left);
        };
        const left = extension.at >= start ? relative(extension.at, lane.id) + edge(extension.id,extension.text,extension.rhythm,'right') + 3 : LEFT;
        const right = extension.end >= end
          ? rightEdge - 3 : extension.beforeText ? relative(extension.end, lane.id) + edge(extension.beforeId!,extension.beforeText,extension.beforeRhythm,'left') - 3
            : relative(extension.end, lane.id) - 3;
        const element = { kind: 'mark', field: 'lyric-extension', id: extension.id, verse: extension.verse } as const;
        const segments = hasDivisi ? bandsFor(lane).filter(slice => slice.lanes.includes(lane)).map(slice =>
          ({ left: Math.max(left, bandEdge(slice.start)), right: Math.min(right, bandEdge(slice.end)), at: slice.start }))
          : [{ left, right, at: extension.at }];
        for (const segment of segments) if (segment.right > segment.left) {
          const baseline = localLyricY(verseY(extension.verse, segment.at), segment.left, segment.right, 1.5, 0);
          const result = placed(element, line(segment.left, baseline - 1, segment.right, baseline - 1, 'lyric-extension') +
            line(segment.left, baseline - 1, segment.right, baseline - 1, 'line-hit'),
            { left: segment.left, right: segment.right, top: baseline - 1.5, bottom: baseline - 0.5 });
          addLyric(extension.verse, `<g data-lyric-end="${extension.end}">${result.drawing}</g>`, occupies(element) ? result.box.bottom : undefined);
        }
      }
      for(const run of lyricJobs) run();
      const lyricAt = new Map([...placedLyrics.values()].map(word => [`${word.verse}:${word.at}`, word]));
      for (const [key, word] of placedLyrics) {
        const at = nextSyllable.get(key);
        if (at === undefined) continue;
        const next = lyricAt.get(`${word.verse}:${at}`);
        const right = next?.box.left ?? (at >= end ? rightEdge : word.box.right);
        if (right - word.box.right < hyphenRoom - 4) continue;
        const x = (word.box.right + right) / 2;
        const y = (word.baseline + (next?.baseline ?? word.baseline)) / 2;
        const pick = { kind: 'lyric-hyphen', id: String(JSON.parse(key)[1]), verse: word.verse } as const;
        const p = placement(pick);
        addLyric(word.verse, label(pick, `<g data-lyric-end="${at}">${shift(text(x, y, '-', 'lyric lyric-hyphen'), p.x, p.y)}</g>`));
      }
      for (const side of ['above', 'below'] as const) {
        const items = stacked.filter(item => item.side === side && placement(item.element).manualY === undefined);
        for (const item of items.sort((a, b) => (a.rank - b.rank) * (side === 'above' ? -1 : 1))) drawStackedMark(item, false);
      }
      const ranks = new Map<number, number>();
      let currentRank = -1;
      for (const [i, token] of items.entries()) {
        if (token.note.id !== items[i - 1]?.note.id) currentRank++;
        ranks.set(token.at, currentRank);
      }
      const rank = (at: number) => ranks.get(at) ?? ranks.get(items.find(token => token.at <= at && at < token.at + token.length)?.at ?? -1) ?? -1;
      const eligible = dynamics.filter(item => {
        const flags = appearance(item.element);
        return flags?.alignDynamics !== false && flags?.visible !== false && flags?.layout !== false;
      });
      const groups = new Map(dynamics.map(item => [item, new Set([item])]));
      for (const a of eligible) for (const b of eligible) {
        if (a === b || a.to === undefined || b.from === undefined || b.from < a.to) continue;
        const last = rank(a.to), next = rank(b.from);
        if (a.to !== b.from && (last < 0 || next < last || next > last + 1)) continue;
        const group = groups.get(a)!;
        if (group === groups.get(b)) continue;
        for (const member of groups.get(b)!) { group.add(member); groups.set(member, group); }
      }
      const provisional = new Set(dynamics.flatMap(item => item.provisional ? [item.provisional] : []));
      for (let i = obstacles.length - 1; i >= 0; i--) if (provisional.has(obstacles[i])) obstacles.splice(i, 1);
      const printed = new Set<typeof dynamics[number]>();
      for (const item of dynamics) {
        if (printed.has(item)) continue;
        const group = [...groups.get(item)!];
        const shared = group.length > 1;
        const id = shared ? `${lane.id}:${start}:${dynamics.indexOf(item)}` : '';
        const wanted = (below?Math.max:Math.min)(...group.map(member => member.center));
        const gaps = shared ? group.flatMap(member => obstacles
          .filter(box => intersectsX(box, member.box.left, member.box.right))
          .map(box => [box.top - (member.box.bottom - member.center) - 1.5,
            box.bottom + (member.center - member.box.top) + 1.5] as [number, number])) : [];
        const center = group.find(member => member.fixed)?.center ?? legalY(wanted, gaps);
        for (const member of group) {
          printed.add(member);
          const y = member.fixed ? member.center : center;
          const shape = member.draw(y);
          interactive += label(member.element, shared ? `<g data-dynamic-group="${escape(id)}">${shape}</g>` : shape);
          if (occupies(member.element)) obstacles.push(offsetBox(member.box, 0, y - member.center));
        }
      }
      if (input && cursor.lane === lane.id) {
        const token = items.find(item => item.at === cursor.at);
        if (token) {
          const [x, top, bottom] = caretPosition(token);
          drawing += line(x, top, x, bottom, 'input-cursor');
        }
      }
      const scoreInk = [...obstacles];
      for (const item of anchoredObjects) if (item.at >= minTick && item.at < maxTick &&
        (item.lane ? item.lane === lane.id : lane === active[0])) {
        const x = relative(item.at, lane.id) + item.x;
        const height = objectHeight(item);
        const wanted = offset(lane, item.at) + item.y - (item.layout ? height : 0);
        const y = item.layout ? legalY(wanted, scoreInk.filter(box => intersectsX(box, x, x + item.width))
          .map(box => [box.top - height - 2, box.bottom + 2])) : wanted;
        beatObjects.push({ item, lane: lane.id, x, y });
        if (item.layout) reserve(x, x + item.width, y, y + height);
      }
      const obstacleBottom = Math.max(-Infinity, ...obstacles.map(box => box.bottom));
      if (obstacleBottom > lowest) { lowest = obstacleBottom; lyricWeight = 0; }
      const highest = Math.min(lane.parent ? -17 : -13, ...obstacles.map(box => box.top));
      const prior = voiceRows.at(-1);
      if (prior) {
        const gap = voiceGap(prior.lane.id, lane.id, start, end);
        const inkGap = rowStart - prior.baseline - highest;
        rowStart += gap?.participating ? Math.max(0, gap.value - inkGap) : spacing.voice+groupSpace(lane.id);
        if (gap?.participating) {
          weight -= prior.lyricStretch;
          prior.stretchLyrics = false;
        } else weight += spacing.voice;
      }
      const baseline = rowStart - highest;
      let highlights = '';
      for (const [index, measure] of group.entries()) {
        const style = Object.hasOwn(measure.highlights ?? {}, lane.id) ? measure.highlights![lane.id] : undefined;
        if (!style || measure.end <= minTick || measure.start >= maxTick) continue;
        const from = Math.max(measure.start, minTick), to = Math.min(measure.end, maxTick);
        const cuts = [...new Set([from, to, ...(groupLanes.get(lane.id) ?? []).flatMap(child => [child.start!, child.end!])])]
          .filter(at => at >= from && at <= to).sort((a, b) => a - b);
        for (let part = 1; part < cuts.length; part++) {
          const first = cuts[part - 1], last = cuts[part];
          const x = first === measure.start ? bars[index] : relative(first) - digitHalf - 2;
          const right = last === measure.end ? bars[index + 1] : relative(last) - digitHalf - 2;
          const y = offset(lane, first);
          if (right > x) highlights += `<rect class="measure-highlight" data-highlight-lane="${escape(lane.id)}" data-highlight-measure="${measure.index}" x="${x + 1}" y="${y - 13}" width="${Math.max(0, right - x - 2)}" height="25" rx="2" fill="${escape(style.color)}" fill-opacity="${style.opacity / 100}"/>`;
        }
      }
      const ink = [...obstacles];
      for (const slice of bandsFor(lane)) if (slice.lanes.includes(lane)) {
        const dy = offset(lane, slice.start);
        ink.push({ left: bandEdge(slice.start), right: bandEdge(slice.end), top: dy - 13, bottom: dy + (lane.parent ? 14.5 : 10) });
      }
      voiceRows.push({ lane, baseline, weight, drawing: drawing + interactive, lyrics, highlights, ink, lyricStretch: lyricWeight, stretchLyrics: true });
      rowStart = baseline + lowest;
      weight += lyricWeight;
    }
    if (needsArcRetry) return drawSystem(group, spacing, marginLeft, LEFT, rightEdge, shown, edgesForGaps, local, pendingArcRaises, arcRetries - 1);
    const inkByLane = new Map(voiceRows.map(row => [row.lane.id, row.ink]));
    if (!local && hasDivisi) {
      const offsets: DivisiOffsets = new Map();
      for (const slices of bands.values()) for (const slice of slices) {
        const baseline = [0];
        const left = bandEdge(slice.start), right = bandEdge(slice.end);
        for (let index = 1; index < slice.lanes.length; index++) {
          const upper = inkByLane.get(slice.lanes[index - 1].id)!;
          const lower = inkByLane.get(slice.lanes[index].id)!;
          const clearance = verticalClearance(upper, lower, left, right);
          const gap = voiceGap(slice.lanes[index - 1].id, slice.lanes[index].id, slice.start, slice.end);
          baseline.push(baseline[index - 1] + (gap?.participating ? Math.max(23, clearance, gap.value) : Math.max(23, clearance) + spacing.voice));
        }
        const middle = baseline.at(-1)! / 2;
        offsets.set(slice, new Map(slice.lanes.map((lane, index) => [lane.id, baseline[index] - middle])));
      }
      return drawSystem(group, spacing, marginLeft, LEFT, rightEdge, shown, edgesForGaps, { bands, offsets }, arcRaises, arcRetries);
    }
    if (local) {
      rowStart = endingBottom + 4;
      weight = 0;
      let above: { ink: InkBox[]; baseline: number; lane: string } | undefined;
      for (const [index, parent] of mainLanes.entries()) {
        const members = voiceRows.filter(row => row.lane === parent || row.lane.parent === parent.id);
        const ink = members.flatMap(row => row.ink);
        const top = Math.min(...ink.map(box => box.top));
        const bottom = Math.max(...ink.map(box => box.bottom));
        const gap = above && members[0] && voiceGap(above.lane, members[0].lane.id, start, end);
        const clearance = above ? Math.max(23, verticalClearance(above.ink, ink, marginLeft, rightEdge)) : 0;
        const baseline = above ? above.baseline + (gap?.participating ? Math.max(clearance, gap.value) : clearance + spacing.voice+groupSpace(parent.id)) : endingBottom + 4 - top;
        if (index && !gap?.participating) weight += spacing.voice;
        for (const row of members) {
          row.baseline = baseline;
          row.weight = weight;
        }
        rowStart = Math.max(rowStart, baseline + bottom);
        above = { ink, baseline, lane: members.at(-1)!.lane.id };
      }
    }
    const rootRows = mainLanes.map(root => voiceRows.filter(row => parentId(row.lane) === root.id));
    const topRows = rootRows[0];
    const staffEdges = (extra: number) => rootRows.map(([row], i) => {
      const center = row.baseline + row.weight * extra;
      return {top:center+edgeOffsets[i].top,bottom:center+edgeOffsets[i].bottom,center};
    });
    const initialBracketInk = bracketInk(staffBrackets(staffEdges(0)));
    rowStart = Math.max(rowStart, ...initialBracketInk.map(box => box.bottom));
    const numbers = (extra: number, brackets: InkBox[]) => {
      const ink = [...brackets, ...voiceRows.flatMap(row => row.ink.map(box => offsetBox(box, 0, row.baseline + row.weight * extra)))];
      return group.flatMap((measure, i) => {
        if (!numbered[i]) return [];
        const pick = { kind: 'measure-number', index: measure.index } as const;
        const p = placement(pick);
        const label = String(measure.number);
        const { width, ascent, descent } = measured(label, 'measureNumber');
        const x = clamp(bars[i] + (p.x ?? 0), marginLeft, rightEdge - width);
        const nearest = topRows.flatMap(row => row.ink.filter(box => intersectsX(box, x - 2, x + width + 2))
          .map(box => box.top + row.baseline + row.weight * extra));
        const reference = Math.min(topRows[0].baseline - 13, ...nearest);
        const related = ink.filter(box => intersectsX(box, x - 2, x + width + 2));
        const automatic = Math.min(reference, ...related.map(box => box.top)) - 3 - descent;
        const y = p.y ? legalY(Math.min(rowStart - descent, automatic + p.y),
          related.map(box => [box.top - descent - 2, box.bottom + ascent + 2])) : automatic;
        if (occupies(pick)) ink.push({ left: x, right: x + width, top: y - ascent, bottom: y + descent });
        const frame=appearance(pick)?.notation??score.rules?.numberFrame;
        const pad=frame==='hex'?4:0, h=(ascent+descent)/2+1;
        const border=frame && frame!=='none'?path(`M${x-2} ${y-ascent-1}h${width+4}l${pad} ${h}l${-pad} ${h}h${-width-4}l${-pad} ${-h}Z`,'wedge'):'';
        return [{ inkTop: occupies(pick) ? y - ascent - (border?2:0) : 0, drawing: wrap(pick, border+text(x, y, label, 'measure-number', 'start'),
          !input && selection?.kind === 'measure-number' && selection.index === measure.index) }];
      });
    };
    const inset = Math.max(0, ...initialBracketInk.map(box => 2 - box.top), ...numbers(0, initialBracketInk).map(number => 2 - number.inkTop));
    const draw = (top: number, extra: number, systemGuides = ''): string => {
      const height = rowStart + weight * extra;
      const baselines = new Map(voiceRows.map(row => [row.lane.id, row.baseline + row.weight * extra]));
      const playback = group.map((measure, index) => {
        const left = boundaries[index - 1] ?? LEFT;
        return `<rect class="play-measure" data-play-measure="${measure.index}" hidden="" x="${left}" y="12" width="${boundaries[index] - left}" height="${Math.max(0, height - 12)}"/>`;
      }).join('');
      const rows = voiceRows.map((row,rowIndex) => {
        let staffDrawing=row.drawing;
        const last=shown.centers.get(parentId(row.lane));
        if(last&&staffDrawing.includes('data-name-center=')){
          const lower=voiceRows.find(v=>parentId(v.lane)===last.id);
          if(lower){
            const dy=(baselines.get(lower.lane.id)!-baselines.get(row.lane.id)!+offset(lower.lane,start,true)-offset(row.lane,start,true))/2;
            staffDrawing=staffDrawing.replace('data-name-center=""',`transform="translate(0 ${dy})"`);
          }
        }
        if(staffDrawing.includes('data-join-bar='))staffDrawing=staffDrawing.replace(/<g data-join-bar="(\d+)"\/>/g,(_,raw)=>{
          const index=Number(raw),pos=group.findIndex(m=>m.index+1===index);
          const at=pos<0?group[0].start:group[pos].end;
          const next=voiceRows.slice(rowIndex+1).find(other=>!other.lane.parent||other.lane.start!<=at&&other.lane.end!>=at);
          if(!next)return '';
          const a=score.boundaries?.[index]?.segments?.[row.lane.id],b=score.boundaries?.[index]?.segments?.[next.lane.id];
          if(b?.hidden||a?.join===undefined&&next.lane.id!==piano?.bottom)return '';
          const x=pos<0?LEFT:boundaries[pos];
          const delta=baselines.get(next.lane.id)!-baselines.get(row.lane.id)!+offset(next.lane,at,true)-offset(row.lane,at,true);
          return line(x,9+(a?.bottom??0),x,delta-13-(b?.top??0)).replace('<line ','<line stroke-width="'+(a?.width??1)+'" ');
        });
        const lyrics = [...row.lyrics].map(([weight, drawing]) =>
          extra && !local && row.stretchLyrics ? `<g transform="translate(0 ${weight * extra})">${drawing}</g>` : drawing).join('');
        const guideData = editor ? ` data-guide-bands="${escape(JSON.stringify(bandsFor(row.lane).map(band => [band.start, band.end, offset(row.lane, band.start)])))}" data-guide-columns="${escape(JSON.stringify([...(lanePositions.get(row.lane.id) ?? [])]))}"` : '';
        return `<g class="voice-row" transform="translate(0 ${baselines.get(row.lane.id)})" data-lane="${escape(row.lane.id)}"${guideData}>${staffDrawing}${lyrics}</g>`;
      }).join('');
      const highlights = voiceRows.map(row => shift(row.highlights, 0, baselines.get(row.lane.id))).join('');
      const edges = staffEdges(extra);
      const brackets = staffBrackets(edges);
      const metadata = `data-system-first="${group[0].index}" data-system-last="${group.at(-1)!.index}"`;
      const guide = { kind: 'staff-guide', index: group[0].index } as const;
      const guideOffset = placement(guide);
      const guideX = LEFT - 2 + (guideOffset.x ?? 0);
      let brace = mainLanes.length > 1 ? wrap(guide,
        shift(line(guideX, edges[0].top, guideX, edges.at(-1)!.bottom, 'choral-bracket-guide') +
          line(guideX, edges[0].top, guideX, edges.at(-1)!.bottom, 'line-hit'), 0, guideOffset.y),
        selection?.kind === 'staff-guide' && selection.index === guide.index, `data-spacing-x="${guideX}"`) : '';
      brace += edges.map((edge, i) => `<circle data-staff-target="${escape(mainLanes[i].id)}" cx="${guideX}" cy="${edge.center}" r="0"/>`).join('');
      for (const { pick, type, x, y1, y2 } of brackets) {
        const selected = !input && selection?.kind === 'staff-bracket' && appearanceKey(selection) === appearanceKey(pick);
        const middle = (y1 + y2) / 2;
        const shape = type === 'brace' ? path(curlyBrace(x, y1, middle, y2, 1, 2.3), 'solid staff-brace')
          : type === 'square' ? path(`M${x + 5} ${y1}H${x}V${y2}H${x + 5}`, 'staff-square')
          : path(choralBracket(x, y1, y2), 'solid choral-bracket');
        const handles = selected ? ['top', 'bottom'].map((edge, i) =>
          `<rect class="span-handle staff-handle" data-staff-end="${edge}" x="${x - 3.5}" y="${(i ? y2 : y1) - 3.5}" width="7" height="7" rx="1"/>`).join('') : '';
        brace += wrap(pick, shape + line(x, y1, x, y2, 'line-hit') + handles, selected, `data-spacing-x="${x}"`);
      }
      for (const parent of mainLanes) {
        const subsets = voiceRows.filter(row => row.lane.parent === parent.id);
        const endpoints = new Set(subsets.flatMap(({ lane }) => [lane.start!, lane.end!]).filter(at => at >= start && at <= end));
        for (const at of endpoints) for (const side of ['start', 'end'] as const) {
          const relevant = subsets.filter(row => row.lane[side] === at);
          if (!relevant.length || side === 'start' && at === end || side === 'end' && at === start) continue;
          const slice = bandAt(parent, at, side === 'end');
          const centers = slice.lanes.map(lane => baselines.get(lane.id)! + (local?.offsets.get(slice)?.get(lane.id) ?? 0));
          if (centers.length < 2) continue;
          const middle = (Math.max(...centers) + Math.min(...centers)) / 2;
          const half = (Math.max(...centers) - Math.min(...centers)) / 2 + 12;
          const top = middle - half, bottom = middle + half;
          const d = side === 'start' ? 1 : -1;
          const element = { kind: 'divisi-brace', lane: parent.id, at, side } as const;
          const position = divisiPositions.get(appearanceKey(element));
          if (!position) continue;
          const { x, min, max } = position;
          const geometry = curlyBrace(x, top, middle, bottom, d, engraving.divisi);
          const shape = `<g data-brace-move="" data-brace-x="${x}" data-limits="${min},${max}">${path(geometry, 'divisi-bracket')}${line(x, top, x, bottom, 'line-hit')}</g>`;
          brace += wrap(element, shape, !input && !!selection && appearanceKey(selection) === appearanceKey(element));
        }
      }
      const columns = [...columnLimits].map(([at, limits]) => `<g data-column-move="${escape(at)}" data-limits="${limits}"/>`).join('');
      const anchors = new Map([[start, LEFT], [end, rightEdge]]);
      for (const [at, x] of positions) anchors.set(at, Math.max(LEFT, x - digitHalf - 2));
      const marks = escape(JSON.stringify([...anchors].sort(([a], [b]) => a - b)));
      const guideData = editor ? ` data-guide-columns="${escape(JSON.stringify([...new Map([[start, LEFT], [end, rightEdge], ...positions])].sort(([a], [b]) => a - b)))}" data-guide-boundaries="${escape(JSON.stringify([...measureEdges, [end, rightEdge]]))}"` : '';
      const playhead = `<line class="playhead" hidden="" data-play-anchors="${marks}"${guideData} x1="0" x2="0" y1="${edges[0].top - 3}" y2="${edges.at(-1)!.bottom + 3}"/>`;
      const activeGaps = new Set([...horizontalGuides.map(({ gap }) => gap.id), ...edgesForGaps.map(({ gap }) => gap.id)]);
      const edgeGroups = new Map<string, LayoutGap[]>();
      for (const { gap } of edgesForGaps) {
        const key = [gap.edge, gap.staff].join(':');
        const list = edgeGroups.get(key) ?? [];
        list.push(gap);
        edgeGroups.set(key, list);
      }
      const edgeGuides = editor ? [...edgeGroups.values()].map(items => {
        const resolved = resolveGapConstraints(items.filter(gapParticipates));
        return items.map((gap, index) => {
          if (gap.axis !== 'horizontal') return '';
          const bracket = brackets.find(item => item.pick.id === gap.staff);
          const staffX = bracket?.x ?? LEFT - 2;
          const lane = voiceRows.find(row => row.lane.id === gap.lane) ?? voiceRows[0];
          const y = gap.edge === 'right-margin' ? baselines.get(lane.lane.id)! + offset(lane.lane, gap.from.at) - 7 :
            (bracket?.y1 ?? edges[0].top) + 6;
          const x1 = gap.edge === 'left-margin' ? marginLeft : gap.edge === 'first-note' ? staffX : lastNoteX;
          const x2 = gap.edge === 'left-margin' ? staffX : gap.edge === 'first-note' ? firstNoteX : rightEdge;
          return x1 === undefined || x2 === undefined ? '' :
            gapDrawing(gap, x1, y - index * 8, x2, y - index * 8, resolved);
        }).join('');
      }).join('') : '';
      const inactive = (gap: LayoutGap, x: number, y: number) => wrap({ kind: 'layout-gap', id: gap.id },
        '<title>局部间距 · 暂停：两端当前不相邻</title>' +
        '<g class="layout-gap inactive"><path class="gap-ink" d="M' + x + ' ' + y + 'h16"/>' +
        line(x, y, x + 16, y, 'line-hit') + '</g>',
        selection?.kind === 'layout-gap' && selection.id === gap.id);
      const dormantHorizontal = editor ? gapsByAxis.horizontal.filter(gap => !activeGaps.has(gap.id) &&
        gap.from.at >= start && gap.from.at < end).map(gap => inactive(gap, relative(gap.from.at), edges[0].top - 11)).join('') : '';
      const guides = editor ? horizontalGuides.map(({ gap, resolved, left, right }) => {
        const anchor = gap.axis === 'horizontal' ? (gap.reverse ? gap.to : gap.from).at : start;
        const lane = voiceRows.find(row => gap.axis === 'horizontal' && row.lane.id === gap.lane &&
          bandAt(row.lane, anchor).lanes.includes(row.lane)) ?? voiceRows[0];
        const sameLine = resolved.items.filter(item => item.axis === 'horizontal' && (item.lane ?? voiceRows[0].lane.id) === lane.lane.id);
        const y = baselines.get(lane.lane.id)! + offset(lane.lane, anchor) - 7 - Math.max(0, sameLine.indexOf(gap)) * 8;
        return gapDrawing(gap, left, y, right, y, resolved);
      }).join('') +
        gapsByAxis.voice.filter(gap => gap.at >= start && gap.at < end).map(gap => {
          const visible = voiceRows.filter(row => bandAt(row.lane, gap.at).lanes.includes(row.lane));
          const i = visible.findIndex(row => row.lane.id === gap.upper);
          if (i < 0 || visible[i + 1]?.lane.id !== gap.lower) return inactive(gap, marginLeft + 5, edges[0].top - 11);
          const sameParent = (visible[i].lane.parent ?? visible[i].lane.id) === (visible[i + 1].lane.parent ?? visible[i + 1].lane.id);
          const slice = bandAt(visible[i].lane, gap.at);
          const resolved = voiceGap(gap.upper, gap.lower, sameParent ? slice.start : start, sameParent ? slice.end : end)!;
          const samePosition = resolved.items.filter(item => item.at === gap.at);
          const x = Math.max(marginLeft + 5, relative(gap.at) - 12) + Math.max(0, samePosition.indexOf(gap)) * 8;
          const y1 = baselines.get(gap.upper)! + offset(visible[i].lane, gap.at);
          const y2 = baselines.get(gap.lower)! + offset(visible[i + 1].lane, gap.at);
          return gapDrawing(gap, x, y1, x, y2, resolved);
        }).join('') : '';
      return `<g class="score-system" ${metadata} data-system-visible="${escape(JSON.stringify([...shown.visible]))}" data-system-conflicts="${shown.conflicts.length}" data-system-fallback="${escape(shown.voice.fallback?.id ?? '')}" data-system-inset="${inset}" data-system-height="${height + inset}" data-left-margin="${marginLeft}" data-right-margin="${rightEdge}" data-page-height="${pageHeight}" data-first-note-x="${firstNoteX ?? ''}" data-last-note-at="${group.at(-1)?.anchors.at(-1)?.[1].at ?? ''}" transform="translate(0 ${top})"><g transform="translate(0 ${inset})">${columns}${highlights}${playback}${systemDrawing}${numbers(extra, bracketInk(brackets)).map(item => item.drawing).join('')}${rows}${brace}${playhead}${guides}${edgeGuides}${dormantHorizontal}</g>${systemGuides ? `<g transform="translate(0 ${-top})">${systemGuides}</g>` : ''}</g>`;
    };
    const media = (top: number, extra: number) => beatObjects.map(entry => {
      const row = voiceRows.find(row => row.lane.id === entry.lane)!;
      return { ...entry, y: entry.y + top + inset + row.baseline + row.weight * extra };
    });
    return { height: rowStart + inset, weight, draw, warnings, media, start };
  }

  const reuse = !folding && editor && input && cursor.at === -1 && !selection && !range && !lyricEdit && !selectedEnd && !graceCaret && !pendingSlur
    ? cache?.begin(score, prepared, byMeasure, [display && [display.showLyrics, display.showDynamics, display.showNames],
        score.rules, layerOrder, [...extensions], [...nextSyllable], [...followsHyphen]]) : undefined;
  function layoutSystem(first: number, spacing: Spacing, marginLeft: number, right: number) {
    const context = reuse ? JSON.stringify([spacing, marginLeft, right, previousSolo, [...seenNames], restartFrom]) : '';
    const hit = reuse?.find(first, context);
    const compute = () => {
      const plan = systemAt(first, spacing, marginLeft, right);
      const layout = drawSystem(plan.group, spacing, marginLeft, plan.left, right-meterPreview(plan.group.at(-1)!.index+1), plan.shown, plan.edges);
      return { ...plan, layout };
    };
    if (!hit) {
      const result = compute();
      if (!reuse || result.group.some(bar => beatObjectsByMeasure.has(bar.index))) return result;
      const { layout, overflow, overfull, group } = result;
      const { height, weight, warnings, draw } = layout;
      layout.draw = (top, extra, guides = '') => {
        const svg = draw(top, extra, guides);
        reuse.keep(first, { context, count: group.length, height, weight, warnings, overflow, overfull, top, extra, guides, svg });
        return svg;
      };
      return result;
    }

    const { count, height, weight, warnings, overflow, overfull } = hit;
    const group = measures.slice(first, first + count);
    const shown = projection(first, first + count - 1);
    const names = new Set(seenNames), solo = previousSolo, restart = restartFrom;
    const draw = (top: number, extra: number, guides = '') => {
      if (top === hit.top && extra === hit.extra && guides === hit.guides) {
        reuse!.keep(first, hit);
        return hit.svg;
      }
      // Pagination and justification are always recalculated. If the row moved,
      // rebuild it using the naming and wrapping state at the start of the row.
      const current = { seenNames, previousSolo, restartFrom };
      let fresh: ReturnType<typeof drawSystem>;
      try {
        seenNames = names; previousSolo = solo; restartFrom = restart;
        fresh = compute().layout;
      } finally {
        ({ seenNames, previousSolo, restartFrom } = current);
      }
      const svg = fresh.draw(top, extra, guides);
      reuse!.keep(first, { ...hit, top, extra, guides, svg });
      return svg;
    };
    return { group, shown, overflow, overfull, layout: { height, weight, warnings, start: group[0].start, media: () => [], draw } };
  }

  const content: EngravedPage[] = [];
  for (let index = 0; index < measures.length;) {
    const number = content.length + 1;
    const { spacing, justifyBottom } = pageLayout(score, number);
    const marginLeft = spacing.marginLeft / scale;
    const right = pageWidth - spacing.marginRight / scale;
    const marginTop = spacing.marginTop / scale;
    const marginBottom = spacing.marginBottom / scale;
    const displayFolio = score.folio !== false && (number > 1 || score.folio?.first !== false);
    const topFolio = score.folio && score.folio.position === 'top';
    const copyright = { kind: 'header', field: 'copyright' } as const;
    const copyrightSpace = number === 1 && score.copyright && occupies(copyright) ? Math.max(18, style.credit.size + 7) : 0;
    const bottom = pageHeight - Math.max(displayFolio && !topFolio ? 24 : 14, marginBottom) - copyrightSpace;
    const contentTop = Math.max(marginTop, displayFolio && topFolio ? 24 : 0);
    const heading = number === 1 ? pageHeading(contentTop, marginLeft, right) : undefined;
    const start = heading?.bottom ?? contentTop;
    const leading = heading ? 13 : 0;
    const fixedObjects = objects.filter(item => item.mode === 'page' && !item.decoration && item.page === number);
    const obstacles = fixedObjects.filter(item => item.layout && item.x < right && item.x + item.width > marginLeft)
      .map(item => ({ top: item.y, bottom: item.y + objectHeight(item) + 2 })).sort((a, b) => a.top - b.top);
    const systems: { layout: ReturnType<typeof drawSystem>; top: number; weight: number; gap?: ReturnType<typeof activeGaps>;
      outgoing: ReturnType<typeof systemSide>; blocks: { item: PageObject; y: number }[] }[] = [];
    let used = start;
    let weight = 0;
    while (index < measures.length) {
      if (systems.length && boundaryAt(score, index).break === 'page') break;
      const { group, shown, layout, overflow, overfull } = layoutSystem(index, spacing, marginLeft, right);
      const firstAt = group[0].start, lastAt = group.at(-1)!.end;
      const incoming = systemSide(firstAt, lastAt, 'top');
      const outgoing = systemSide(firstAt, lastAt, 'bottom');
      const systemGaps = orderedGaps(systems.at(-1)?.outgoing ?? [], incoming);
      const customGap = systemGaps.length ? activeGaps(systemGaps) : undefined;
      const gap = systems.length ? customGap?.participating ? customGap.value : spacing.system :
        customGap?.participating ? Math.max(leading, customGap.value - used) : leading;
      const weightGap = customGap?.participating ? 0 : gap;
      let top = used + gap;
      const blocks: { item: PageObject; y: number }[] = [];
      for (const bar of group) for (const item of rowObjects.get(bar.start) ?? []) {
        const blockWidth = Math.min(item.width, right - marginLeft);
        blocks.push({ item, y: top + item.y });
        if (item.layout) top += objectHeight(item, blockWidth) + 5;
      }
      let shiftForPictures = 0;
      for (const obstacle of obstacles) if (used + gap + shiftForPictures < obstacle.bottom && top + shiftForPictures + layout.height > obstacle.top)
        shiftForPictures = obstacle.bottom - (used + gap);
      top += shiftForPictures;
      for (const block of blocks) block.y += shiftForPictures;
      if (!systems.length && customGap?.participating && top + layout.height > bottom) {
        const reduce = Math.min(gap - leading, top + layout.height - bottom);
        top -= reduce;
        for (const block of blocks) block.y -= reduce;
      }
      if (top + layout.height > bottom && (systems.length || heading)) break;
      if (top + layout.height > bottom) warnings.add('某系统超过一页可印高度，请减少同屏声部或调整断行。');
      for (const issue of layout.warnings) warnings.add(issue);
      if (overfull && group.length > 1) warnings.add(`锁定谱行超出可用页宽（小节 ${group[0].index + 1}–${group.at(-1)!.index + 1}），已压缩排版。`);
      systems.push({ layout, top, weight: weight + weightGap, gap: customGap, outgoing, blocks });
      for (const lane of shown.roots) seenNames.add(lane.id);
      previousSolo = shown.roots.length === 1 ? shown.roots[0].id : undefined;
      used = top + layout.height;
      weight += weightGap + layout.weight;
      index += group.length;
      if (overflow) restartFrom = index;
    }
    const lastGap = activeGaps(systems.at(-1)?.outgoing ?? []);
    const alignTo = lastGap.participating ? Math.min(bottom, pageHeight - lastGap.value) : bottom;
    const slack = (justifyBottom || lastGap.participating) && !obstacles.length ? Math.max(0, alignTo - used) : 0;
    const extra = weight ? slack / weight : 0;
    const shift = weight || systems[0]?.gap?.participating ? 0 : slack;
    const systemTops = systems.map(system => system.top + system.weight * extra + shift);
    const systemGuides = systems.map(() => '');
    const pageMedia = fixedObjects.map(item => ({ item, x: item.x, y: item.y, width: item.width }));
    for (const [i, system] of systems.entries()) {
      for (const entry of system.layout.media(systemTops[i], extra)) pageMedia.push({ ...entry, width: entry.item.width });
      for (const { item, y } of system.blocks) pageMedia.push({
        item, x: marginLeft + item.x, y: y + system.weight * extra + shift, width: Math.min(item.width, right - marginLeft)
      });
      if (system.gap) {
        const above = systems[i - 1]?.layout;
        const top = above ? systemTops[i - 1] + above.height + above.weight * extra : 0;
        for (const [j, gap] of system.gap.items.entries()) {
          const x = marginLeft - 8 + j * 8;
          systemGuides[i] += gapDrawing(gap, x, top, x, systemTops[i], system.gap, above ? undefined : 'page-top');
        }
      }
      if (editor && i === systems.length - 1 && lastGap.items.length) {
        const y = systemTops[i] + system.layout.height + system.layout.weight * extra;
        for (const [j, gap] of lastGap.items.entries()) {
          const x = marginLeft - 8 + j * 8;
          systemGuides[i] += gapDrawing(gap, x, y, x, pageHeight, lastGap, 'page-bottom');
        }
      }
    }
    const drawing = systems.map((system, i) => system.layout.draw(systemTops[i], extra, systemGuides[i]));
    pageMedia.sort((a, b) => a.item.layer - b.item.layer);
    const media = (behind: boolean) => pageMedia.filter(({ item }) => (item.layer < 0) === behind)
      .map(({ item, x, y, width }) => objectDrawing(item, x, y, width)).join('');
    const decorations = (kind: 'background' | 'watermark') => objects.filter(item => item.decoration === kind &&
      (item.scope === 'all' || number === (item.scope === 'first' ? 1 : item.page))).map(item => {
      if (kind === 'background') return objectDrawing(item, 0, 0, pageWidth, pageHeight);
      const width = Math.min(item.width, pageWidth - 24), height = objectHeight(item, width);
      return objectDrawing(item, (pageWidth - width) / 2 + item.x, (pageHeight - height) / 2 + item.y, width, height);
    }).join('');
    const outside = score.folio && score.folio.align === 'outside';
    const pageNumber = number + ((score.folio && score.folio.start) || 1) - 1;
    const rightSide = pageNumber % 2 === 1;
    const x = outside ? rightSide ? Math.min(right, pageWidth - 6) : Math.max(6, marginLeft) : pageWidth / 2;
    const folioY = topFolio ? Math.max(13, marginTop / 2 + 4) : pageHeight - Math.max(6, marginBottom / 2 - 4);
    const folioPick = {kind: 'folio', index: number} as const, folioPlacement = placement(folioPick);
    const folio = displayFolio ? wrap(folioPick, formatted(folioPick, x + (folioPlacement.x ?? 0), folioY + (folioPlacement.y ?? 0),
      score.pageLayouts?.[number]?.folioLabel ?? String(pageNumber), 'folio',
      outside ? rightSide ? 'end' : 'start' : 'middle'), !input && selection?.kind === 'folio' && selection.index === number) : '';
    const credit = number === 1 && score.copyright ? wrap(copyright,
      formatted(copyright, (marginLeft + right) / 2 + (placement(copyright).x ?? 0), bottom + 16 + (placement(copyright).y ?? 0), score.copyright, 'credit'),
      selection?.kind === 'header' && selection.field === 'copyright') : '';
    const svg = `<svg class="sheet" viewBox="0 0 ${paper.pixelWidth} ${paper.pixelHeight}" xmlns="http://www.w3.org/2000/svg" data-page="${number}" aria-label="第 ${number} 页">`;
    const before = svg + (scale === 1 ? '' : `<g class="score-scale" transform="scale(${scale})">`) +
      decorations('background') + media(true) + (heading?.drawing ?? '') + (editor ? '<g class="score-systems">' : '');
    const after = (editor ? '</g>' : '') + credit + folio + media(false) + decorations('watermark') + (scale === 1 ? '' : '</g>') + '</svg>';
    content.push({ before, systems: drawing, after });
  }
  reuse?.finish();
  return {
    get pages() { return content.map(page => page.before + page.systems.join('') + page.after).join(''); },
    pageMarkup: content, warnings: [...warnings], count: content.length
  };
}

function widthOf(text: string) {
  return Array.from(text).reduce((sum, char) => sum + (/[^\x00-\x7F]/.test(char) ? 14 : 8), 0);
}

function lyricExtensions(prepared: ReturnType<typeof notation>) {
  const result = new Map<string, { id: string; at: number; end: number; text: string; verse: number; rhythm?: LyricRhythm; beforeText?: string; beforeId?: string; beforeRhythm?: LyricRhythm }[]>();
  for (const [lane, tokens] of prepared.byLane) {
    const active = new Map<number, NonNullable<ReturnType<typeof result.get>>[number]>();
    const spans: NonNullable<ReturnType<typeof result.get>> = [];
    for (const token of tokens) if (!token.continuation) for (const verse of noteVerses(token.note)) {
      const previous = active.get(verse.number);
      if (verse.text && previous && verse.extend !== 'stop' && verse.extend !== 'continue') {
        if (previous.end === token.at) {
          previous.beforeText = verse.text;
          previous.beforeId = token.note.id;
          previous.beforeRhythm = verse.rhythm;
        }
        active.delete(verse.number);
      }
      if (verse.extend === 'start') {
        const extension = { id: token.note.id, at: token.at, end: token.note.at + token.note.length, text: verse.text ?? '', verse: verse.number, rhythm: verse.rhythm };
        active.set(verse.number, extension);
        spans.push(extension);
      } else if (previous && verse.extend) {
        previous.end = token.note.at + token.note.length;
        if (verse.extend === 'stop') active.delete(verse.number);
      }
    }
    result.set(lane, spans);
  }
  return result;
}
