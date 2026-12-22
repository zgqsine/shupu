import { isNoteFragment, isNoteAttachment, keyFields } from './element-keys.js';
import { dotted, eraseInterval, measureNoteHasContent, measureTable, pitchAtSound, pruneTies, sound, tupletAt, tupletScale, uid, VALUES, tick, tickEnd } from './score.js';
import type { Note, Score, Span, Tuplet } from './score.js';

type Unit = { notes: Note[]; at: number; end: number; rest: boolean };
type Part = { splitBeats?: boolean; at: number; length: number; value?: number; dots?: number };
type Slot = Part & { rest: boolean; parts?: Part[] };
type CopiedArc = Pick<Span, 'use'|'appearance' | 'lyricFlow'> & { kind: 'tie' | 'slur'; from: number; to: number };
export interface RhythmClipboard { length: number; slots: Slot[]; tuplets: Tuplet[]; arcs: CopiedArc[] }

const sounds = (note: Note) => !!(note.pitches.length || note.unpitched || note.placeholder);

export function rhythmUnits(score: Score, lane: string, from?: number, to?: number): Unit[] {
  const bounds = score.lanes.find(item => item.id === lane);
  if (!bounds) return [];
  let at = bounds.start ?? 0;
  const limit = bounds.end ?? measureTable(score).at(-1)!.end;
  const ties = new Map<string, Set<number>>();
  for (const span of score.spans) if (span.kind === 'tie') {
    const key = JSON.stringify([span.from, span.to]);
    if (!ties.has(key)) ties.set(key, new Set());
    ties.get(key)!.add(span.pitch!);
  }
  const units: Unit[] = [];
  const rest = (end: number, note?: Note) => {
    if (end <= at) return;
    const last = units.at(-1);
    if (last?.rest && last.end === at) {
      last.end = end;
      if (note) last.notes.push(note);
    } else units.push({ at, end, notes: note ? [note] : [], rest: true });
    at = end;
  };
  for (const note of score.notes.filter(note => note.lane === lane).sort((a, b) => a.at - b.at)) {
    rest(note.at);
    if (!sounds(note)) { rest(tickEnd(note), note); continue; }
    const group = units.at(-1);
    const prior = group?.notes.at(-1);
    const follows = prior && group!.end === note.at && (prior.placeholder ? note.placeholderContinuation : prior.unpitched
      ? note.unpitchedContinuation
      : prior.pitches.length > 0 && note.pitches.length === prior.pitches.length &&
        ties.get(JSON.stringify([prior.id, note.id]))?.size === prior.pitches.length);
    at = tickEnd(note);
    if (group && !group.rest && follows) { group.notes.push(note); group.end = at; }
    else units.push({ at: note.at, end: at, notes: [note], rest: false });
  }
  rest(limit);
  return units.filter(unit => unit.end > (from ?? 0) && unit.at < (to ?? Infinity));
}

export function copyRhythm(score: Score, lane: string, start: number, end: number): RhythmClipboard {
  const units = rhythmUnits(score, lane, start, end);
  if (units.some(unit => !unit.rest && (unit.at < start || unit.end > end))) throw Error('请完整选择同音线连接的音符。');
  const groups = (score.tuplets ?? []).filter(group => group.lane === lane && group.at < end && tickEnd(group) > start);
  if (groups.some(group => group.at < start || tickEnd(group) > end)) throw Error('请完整选择多连音组。');
  const slots = units.map(unit => {
    const at = Math.max(start, unit.at);
    const until = Math.min(end, unit.end);
    const note = unit.notes.length === 1 && unit.notes[0].at === at && tickEnd(unit.notes[0]) === until ? unit.notes[0] : undefined;
    const parts = !unit.rest && unit.notes.length > 1 ? unit.notes.map(part => ({
      splitBeats:part.splitBeats, at: tick(part.at - start), length: part.length, value: part.value, dots: part.dots
    })) : undefined;
    return { at: tick(at - start), length: tick(until - at), rest: unit.rest, value: note?.value, dots: note?.dots, ...(note?.splitBeats?{splitBeats:true}:{}), parts };
  });
  const positions = new Map(units.filter(unit => !unit.rest).flatMap(unit => unit.notes.map(note => [note.id, tick(note.at - start)] as const)));
  const arcs: CopiedArc[] = [];
  const seen = new Set<string>();
  for (const span of score.spans) {
    if (span.kind !== 'tie' && span.kind !== 'slur') continue;
    const from = positions.get(span.from), to = positions.get(span.to);
    if (from === undefined || to === undefined) continue;
    const key = JSON.stringify([span.kind, from, to]);
    if (seen.has(key)) continue;
    seen.add(key);
    arcs.push({ kind: span.kind, from, to, appearance: structuredClone(span.appearance), ...(span.use?{use:span.use}:{}), lyricFlow: span.lyricFlow });
  }
  return { length: tick(end - start), slots, arcs, tuplets: groups.map(group => ({ ...group, at: tick(group.at - start) })) };
}

function meterAt(score: Score, lane: string, at: number) {
  const bounds = score.lanes.find(item => item.id === lane);
  const bars = measureTable(score);
  const bar = bars.find(item => item.start <= at && at < item.end);
  if (!bounds || !bar || at < (bounds.start ?? 0) || at >= (bounds.end ?? Infinity)) throw Error('请先选择有效的音符位置。');
  return { bounds, bars, bar };
}

function preservePitch(note: Note, oldTonic: number, newTonic: number) {
  if (oldTonic === newTonic) return;
  const transpose = (pitch: Note['pitches'][number]) => {
    const spelling = pitchAtSound(sound(pitch, oldTonic), newTonic, pitch.alter < 0);
    Object.assign(pitch, spelling, { signStyle: undefined, natural: undefined });
  };
  note.pitches.forEach(transpose);
  for (const grace of Object.values(note.grace ?? {})) grace.notes.forEach(event => event.pitches.forEach(transpose));
}

function pasteGroups(score: Score, lane: string, at: number, until: number, clip: RhythmClipboard, bars: ReturnType<typeof measureTable>) {
  const groups = (score.tuplets ?? []).filter(group => group.lane === lane && group.at < until && tickEnd(group) > at);
  if (groups.some(group => group.at < at || tickEnd(group) > until)) throw Error('粘贴不能切开已有多连音。');
  const ids = new Map(clip.tuplets.map(group => [group.id, uid()]));
  const replacements = clip.tuplets.map(group => ({ ...group, id: ids.get(group.id)!, parent: group.parent ? ids.get(group.parent) : undefined,
    at: tick(at + group.at), lane }));
  if (replacements.some(group => !bars.some(bar => bar.start <= group.at && tickEnd(group) <= bar.end)))
    throw Error('多连音不能跨小节粘贴。');
  return groups.length || replacements.length ? [...(score.tuplets ?? []).filter(group => !groups.includes(group)), ...replacements] : score.tuplets;
}

export function pasteRhythm(score: Score, lane: string, at: number, clip: RhythmClipboard) {
  const { bounds, bars } = meterAt(score, lane, at);
  const following = rhythmUnits(score, lane, at);
  if (following[0] && !following[0].rest && following[0].at < at) throw Error('请从同音线连接的第一个音开始粘贴。');
  const targets = following.slice(0, clip.slots.length);
  if (targets.length !== clip.slots.length) throw Error('目标后方的音符和连续休止单元数量不足。');
  const end = tick(at + clip.length);
  const next = following[targets.length];
  const room = next?.rest ? next.notes[0]?.at ?? next.end : next?.at ?? bounds.end ?? bars.at(-1)!.end;
  if (end > room)
    throw Error('新节奏会覆盖后面未参与粘贴的音符或休止。');
  // Only consume as much of the trailing silence as needed. Its remaining length has no effect on later beats.
  const tail = targets.at(-1);
  const last = Math.max(end, tail && !tail.rest ? tail.end : end);
  const tuplets = pasteGroups(score, lane, at, last, clip, bars);
  const appearances = new Map(Object.entries(score.appearance ?? {}).map(([key, value]) => [key, { key: keyFields(key), value }]));
  const decorated = new Set([...appearances.values()].filter(item => Object.keys(item.value).length).map(item => item.key?.[1]));
  const attachments = new Map<string, Score['spans']>();
  for (const span of score.spans) for (const id of new Set([span.from, span.to])) {
    if (!attachments.has(id)) attachments.set(id, []);
    attachments.get(id)!.push(span);
  }
  const internalTies = new Set<Score['spans'][number]>();
  const removed = new Set<string>();
  const remapped = new Map<string, { oldAt: number; at: number; length: number }>();
  const written: Note[] = [];
  const links: typeof score.spans = [];
  for (const [index, target] of targets.entries()) {
    const slot = clip.slots[index];
    const first = tick(at + slot.at);
    const selected = target.notes.filter(note => !target.rest || note.at < last && tickEnd(note) > at);
    const ids = new Set(selected.map(note => note.id));
    const internal = (span: Score['spans'][number]) => span.kind === 'tie' && ids.has(span.from) && ids.has(span.to);
    for (const note of selected) for (const span of attachments.get(note.id) ?? [])
      if (internal(span)) internalTies.add(span);
    const referenced = (note: Note) => decorated.has(note.id) || attachments.get(note.id)?.some(span => !internal(span));
    if (target.rest) {
      const marked = selected.filter(note => measureNoteHasContent(note) || referenced(note));
      if (marked.length > 1 || marked.some(note => note.at !== target.at || note.at < at || tickEnd(note) > last || note.extensionText))
        throw Error('连续休止中有独立的记号，请先移动记号再粘贴节奏。');
      const base = marked[0] ?? selected.find(note => note.at >= at);
      for (const note of selected) {
        removed.add(note.id);
        if (note.at < at) written.push({ ...note, length: tick(at - note.at), value: undefined, dots: undefined });
        if (tickEnd(note) > last) written.push({ ...note, id: uid(), at: last, length: tick(tickEnd(note) - last), value: undefined, dots: undefined });
      }
      const note = { ...base, id: base?.id ?? uid(), lane, at: first, length: slot.length, pitches: [], value: slot.value, dots: slot.dots };
      written.push(note);
      if (base) remapped.set(base.id, { oldAt: base.at, at: first, length: slot.length });
      continue;
    }
    const anchors = selected.filter((note, i) => i === 0 || referenced(note) ||
      measureNoteHasContent({ ...note, pitches: [], unpitched: undefined, placeholder: undefined }));
    const preserveChain = anchors.length > 1;
    const offsets = anchors.map(note => tick(note.at - target.at));
    if (offsets.at(-1)! >= slot.length) throw Error('新节奏放不下同音链内部的记号或连线端点。');
    for (const note of selected) removed.add(note.id);
    const intervals: Note[] = [];
    for (const [i, original] of anchors.entries()) {
      const note = structuredClone(original);
      const next = tick(first + offsets[i]);
      const length = tick((offsets[i + 1] ?? slot.length) - offsets[i]);
      const oldBar = bars.find(bar => bar.start <= original.at && original.at < bar.end)!;
      const newBar = bars.find(bar => bar.start <= next && next < bar.end)!;
      preservePitch(note, oldBar.tonic, newBar.tonic);
      remapped.set(note.id, { oldAt: original.at, at: next, length });
      Object.assign(note, { at: next, length, value: preserveChain ? undefined : slot.value, splitBeats:preserveChain?note.splitBeats:slot.splitBeats,dots: preserveChain ? undefined : slot.dots });
      if (note.extensionText && Object.keys(note.extensionText).some(offset => Number(offset) >= length))
        throw Error('缩短时会覆盖增时线文字，请先移动文字。');
      delete note.beams;
      delete note.xmlBeams;
      intervals.push(note);
    }
    for (let i = 1; i < intervals.length; i++) {
      const from = intervals[i - 1], to = intervals[i];
      const fromTonic = bars.find(bar => bar.start <= from.at && from.at < bar.end)!.tonic;
      const toTonic = bars.find(bar => bar.start <= to.at && to.at < bar.end)!.tonic;
      const used = new Set<number>();
      from.pitches.forEach((pitch, index) => {
        const next = to.pitches.findIndex((target, at) => !used.has(at) &&
          sound(pitch, fromTonic) === sound(target, toTonic));
        if (next >= 0) { used.add(next); links.push({ kind: 'tie', from: from.id, to: to.id, pitch: index, targetPitch: next }); }
      });
    }
    written.push(...intervals);
  }
  const retained = new Set(written.map(note => note.id));
  score.notes = [...score.notes.filter(note => !removed.has(note.id)), ...written].sort((a, b) => a.at - b.at);
  score.spans = score.spans.filter(span => ![span.from, span.to].some(id => removed.has(id) && !retained.has(id)) &&
    !internalTies.has(span));
  score.spans.push(...links);
  for (const span of score.spans) {
    for (const [side, field] of [['from', 'fromAt'], ['to', 'toAt']] as const) {
      const move = remapped.get(span[side]);
      if (move && span[field] !== undefined) span[field] = tick(move.at + Math.min(move.length, Math.max(0, span[field]! - move.oldAt)));
    }
  }
  if (score.appearance) score.appearance = Object.fromEntries([...appearances].flatMap(([raw, {key, value}]) => {
    if (!key || typeof key[1] !== 'string' || !isNoteFragment(key[0]) && !isNoteAttachment(key[0])) return [[raw, value]];
    if (removed.has(key[1]) && !retained.has(key[1])) return [];
    const move = remapped.get(key[1]);
    if (move && isNoteFragment(key[0]) && typeof key[2] === 'number') {
      const offset = tick(key[2] - move.oldAt);
      if (offset >= move.length) return [];
      key[2] = tick(move.at + offset);
    }
    return [[JSON.stringify(key), value]];
  }));
  score.tuplets = tuplets;
  pruneTies(score);
}

export function layRhythm(score: Score, lane: string, at: number, clip: RhythmClipboard) {
  if (!clip.slots.some(slot => !slot.rest)) throw Error('节奏型没有可填写音高的位置。');
  const { bounds, bars } = meterAt(score, lane, at);
  const end = tick(at + clip.length);
  if (end > (bounds.end ?? bars.at(-1)!.end)) throw Error('节奏型超出声部范围。');
  const tuplets = pasteGroups(score, lane, at, end, clip, bars);
  const previous = new Map(score.notes.filter(note => note.lane === lane).map(note => [note.id, note]));
  const crossing = score.spans.filter(span => {
    if (span.kind !== 'tie' && span.kind !== 'slur') return false;
    const from = previous.get(span.from), to = previous.get(span.to);
    if (!from || !to) return false;
    const inside = (note: Note) => note.at >= at && tickEnd(note) <= end;
    return inside(from) !== inside(to);
  }).map(span => ({ ...span }));
  eraseInterval(score, lane, at, end);
  score.tuplets = tuplets;
  const written = new Map<number, Note>();
  for (const slot of clip.slots) for (const [index, part] of (slot.parts ?? [slot]).entries()) {
    const note: Note = { id: uid(), lane, at: tick(at + part.at), length: part.length, value: part.value,
      dots: part.dots, splitBeats:part.splitBeats, pitches: [], placeholder: slot.rest ? undefined : true, placeholderContinuation: index ? true : undefined };
    written.set(part.at, note);
    score.notes.push(note);
  }
  const addArc = (arc: Pick<Span, 'kind' | 'use' | 'appearance' | 'lyricFlow' | 'pitch' | 'targetPitch'>, from: Note, to: Note) => {
    if (score.spans.some(span => span.kind === arc.kind && span.from === from.id && span.to === to.id)) return;
    score.spans.push({ ...arc, from: from.id, to: to.id,
      pitch: arc.kind === 'tie' ? from.placeholder ? 0 : arc.pitch : undefined,
      targetPitch: arc.kind === 'tie' ? to.placeholder ? 0 : arc.targetPitch : undefined });
  };
  for (const arc of clip.arcs) {
    const from = written.get(arc.from), to = written.get(arc.to);
    if (from?.placeholder && to?.placeholder)
      addArc({ kind: arc.kind, use:arc.use, appearance: structuredClone(arc.appearance), lyricFlow: arc.lyricFlow }, from, to);
  }
  for (const slot of clip.slots) if (slot.parts) for (const [i, part] of slot.parts.entries()) {
    if (i) addArc({ kind: 'tie' }, written.get(slot.parts[i - 1].at)!, written.get(part.at)!);
  }
  const survivors = new Map(score.notes.map(note => [note.id, note]));
  for (const span of crossing) {
    const from = survivors.get(span.from) ?? written.get(tick(previous.get(span.from)!.at - at));
    const to = survivors.get(span.to) ?? written.get(tick(previous.get(span.to)!.at - at));
    if (from && to && (from.placeholder || to.placeholder))
      addArc({ kind: span.kind, appearance: span.appearance, lyricFlow: span.lyricFlow, pitch: span.pitch, targetPitch: span.targetPitch }, from, to);
  }
  score.notes.sort((a, b) => a.at - b.at);
  pruneTies(score);
  return tick(at + clip.slots.find(slot => !slot.rest)!.at);
}

export function shortenIntoNext(score: Score, note: Note, value: number, dots: number) {
  const { bar } = meterAt(score, note.lane, note.at);
  const group = tupletAt(score, note.lane, note.at);
  const scale = tupletScale(group);
  const oldEnd = tickEnd(note), end = tick(note.at + dotted(value, dots) * scale);
  if (end >= oldEnd) return false;
  const next = score.notes.find(item => item.lane === note.lane && item.at === oldEnd && sounds(item));
  if (!next || oldEnd >= bar.end || tickEnd(next) > bar.end)
    throw Error('本小节内没有紧接的音符可补齐。');
  if (group !== tupletAt(score, note.lane, next.at) || (score.tuplets ?? []).some(item => item.lane === note.lane && item.at > note.at && item.at < tickEnd(next)))
    throw Error('补齐会跨过多连音组边界。');
  if (note.extensionText && Object.keys(note.extensionText).some(offset => Number(offset) >= end - note.at))
    throw Error('缩短时会覆盖增时线文字，请先移动文字。');
  const nextLength = tick(tickEnd(next) - end);
  const notation = VALUES.flatMap(value => [0, 1, 2, 3].map(dots => ({ value, dots })))
    .find(item => Math.abs(dotted(item.value, item.dots) * scale - nextLength) < 1e-7);
  if (group && !notation) throw Error('补齐后的时值无法在此多连音内表示。');
  Object.assign(note, { length: tick(end - note.at), value, dots });
  Object.assign(next, { at: end, length: nextLength, value: notation?.value, dots: notation?.dots });
  if (next.extensionText) next.extensionText = Object.fromEntries(Object.entries(next.extensionText)
    .map(([offset, text]) => [tick(Number(offset) + oldEnd - end), text]));
  if (score.appearance) score.appearance = Object.fromEntries(Object.entries(score.appearance).map(([key, look]) => {
    const fields = keyFields(key);
    if (!fields) return [key, look];
    if (fields[1] === next.id && isNoteFragment(fields[0]) && fields[2] === oldEnd) fields[2] = end;
    return [JSON.stringify(fields), look];
  }));
  for (const span of score.spans) {
    if (span.from === next.id && span.fromAt === oldEnd) span.fromAt = end;
    if (span.to === next.id && span.toAt === oldEnd) span.toAt = end;
  }
  score.notes.sort((a, b) => a.at - b.at);
  pruneTies(score);
  return true;
}
