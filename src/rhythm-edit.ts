import { dotted, measureTable, pitchAtSound, pruneTies, sound, tupletAt, tupletScale, uid, VALUES, tick, tickEnd } from './score.js';
import type { Note, Score, Tuplet } from './score.js';

interface Attack { notes: Note[]; at: number; end: number }
interface Slot { at: number; length: number; value?: number; dots?: number }
export interface RhythmClipboard { length: number; attacks: Slot[]; rests: Slot[]; tuplets: Tuplet[] }

const sounds = (note: Note) => !!note.pitches.length || !!note.unpitched;

function attacks(score: Score, lane: string) {
  const events = score.notes.filter(note => note.lane === lane && sounds(note)).sort((a, b) => a.at - b.at);
  const links = new Map<string, Map<string, Set<number>>>();
  for (const span of score.spans) if (span.kind === 'tie') {
    const source = links.get(span.from) ?? new Map<string, Set<number>>();
    const indexes = source.get(span.to) ?? new Set<number>();
    indexes.add(span.pitch!);
    source.set(span.to, indexes);
    links.set(span.from, source);
  }
  const groups: Attack[] = [];
  for (const note of events) {
    const group = groups.at(-1), prior = group?.notes.at(-1);
    const follows = prior && tickEnd(prior) === note.at && (prior.unpitched ? note.unpitchedContinuation :
      note.pitches.length === prior.pitches.length && links.get(prior.id)?.get(note.id)?.size === prior.pitches.length);
    if (group && follows) { group.notes.push(note); group.end = tickEnd(note); }
    else groups.push({ notes: [note], at: note.at, end: tickEnd(note) });
  }
  return groups;
}

export function copyRhythm(score: Score, lane: string, start: number, end: number): RhythmClipboard {
  const included = attacks(score, lane).filter(group => group.at < end && group.end > start);
  if (included.some(group => group.at < start || group.end > end)) throw Error('请完整选择同音线连接的音符。');
  const groups = (score.tuplets ?? []).filter(group => group.lane === lane && group.at < end && tickEnd(group) > start);
  if (groups.some(group => group.at < start || tickEnd(group) > end)) throw Error('请完整选择多连音组。');
  const rests = score.notes.filter(note => note.lane === lane && !sounds(note) && note.at < end && tickEnd(note) > start)
    .map(note => ({ at: Math.max(start, note.at) - start, length: Math.min(end, tickEnd(note)) - Math.max(start, note.at),
      value: note.at < start || tickEnd(note) > end ? undefined : note.value, dots: note.dots }));
  return { length: tick(end - start), attacks: included.map(group => ({ at: group.at - start, length: group.end - group.at,
    value: group.notes.length === 1 ? group.notes[0].value : undefined, dots: group.notes.length === 1 ? group.notes[0].dots : undefined })),
    rests, tuplets: groups.map(group => ({ ...group, at: group.at - start })) };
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

export function pasteRhythm(score: Score, lane: string, at: number, clip: RhythmClipboard) {
  const { bounds, bars } = meterAt(score, lane, at);
  const following = attacks(score, lane).filter(group => group.end > at);
  if (following[0]?.at < at) throw Error('请从同音线连接的第一个音开始粘贴。');
  const targets = following.slice(0, clip.attacks.length);
  if (targets.length !== clip.attacks.length) throw Error('目标声部后方的音符数量不足。');
  if (!targets.length && following[0]?.at === at) throw Error('纯休止节奏需要粘贴到休止位置。');
  const end = tick(at + clip.length);
  const last = Math.max(end, targets.at(-1)?.end ?? at);
  if (end > (following[targets.length]?.at ?? Infinity) || last > (bounds.end ?? bars.at(-1)!.end))
    throw Error('节奏超出空位或目标声部边界。');
  const groups = (score.tuplets ?? []).filter(group => group.lane === lane && group.at < last && tickEnd(group) > at);
  if (groups.some(group => group.at < at || tickEnd(group) > last)) throw Error('粘贴不能切开已有多连音。');
  const ids = new Map(clip.tuplets.map(group => [group.id, uid()]));
  const replacements = clip.tuplets.map(group => ({ ...group, id: ids.get(group.id)!, parent: group.parent ? ids.get(group.parent) : undefined,
    at: tick(at + group.at), lane }));
  if (replacements.some(group => !bars.some(bar => bar.start <= group.at && tickEnd(group) <= bar.end)))
    throw Error('多连音不能跨小节粘贴。');
  const occupied = new Set(targets.flatMap(group => group.notes));
  const coveredRests = score.notes.filter(note => note.lane === lane && !sounds(note) && note.at < last && tickEnd(note) > at);
  if (coveredRests.some(note => note.text || note.interNoteText || note.rehearsal || note.dynamic || note.extensionText || note.fermata))
    throw Error('目标休止上有记号，请先移动记号再粘贴节奏。');
  for (const note of score.notes) if (note.lane === lane && sounds(note) && note.at < last && tickEnd(note) > at && !occupied.has(note))
    throw Error('粘贴会覆盖其他音符。');
  const rests = new Set(coveredRests);
  score.notes = score.notes.filter(note => !rests.has(note));
  for (const note of coveredRests) {
    if (note.at < at) score.notes.push({ ...note, length: tick(at - note.at), value: undefined, dots: undefined });
    if (tickEnd(note) > last) score.notes.push({ ...note, id: note.at < at ? uid() : note.id, at: last,
      length: tick(tickEnd(note) - last), value: undefined, dots: undefined });
  }
  const remapped = new Map<string, { oldAt: number; at: number; length: number }>();
  for (const [index, target] of targets.entries()) {
    const slot = clip.attacks[index];
    const first = tick(at + slot.at), ratio = slot.length / (target.end - target.at);
    for (const note of target.notes) {
      const oldAt = note.at;
      const next = tick(first + (oldAt - target.at) * ratio), until = tick(first + (tickEnd(note) - target.at) * ratio);
      if (until <= next) throw Error('同音线内的分段过短。');
      const oldBar = bars.find(item => item.start <= note.at && note.at < item.end)!;
      const newBar = bars.find(item => item.start <= next && next < item.end)!;
      preservePitch(note, oldBar.tonic, newBar.tonic);
      remapped.set(note.id, { oldAt, at: next, length: until - next });
      note.at = next;
      note.length = tick(until - next);
      note.value = target.notes.length === 1 ? slot.value : undefined;
      note.dots = target.notes.length === 1 ? slot.dots : undefined;
      if (note.extensionText && Object.keys(note.extensionText).some(offset => Number(offset) >= note.length))
        throw Error('缩短时会覆盖增时线文字，请先移动文字。');
      delete note.beams;
      delete note.xmlBeams;
    }
  }
  for (const span of score.spans) {
    for (const [side, field] of [['from', 'fromAt'], ['to', 'toAt']] as const) {
      const change = remapped.get(span[side]);
      if (change && span[field] !== undefined) span[field] = tick(change.at + Math.min(change.length, Math.max(0, span[field]! - change.oldAt)));
    }
  }
  if (score.appearance) score.appearance = Object.fromEntries(Object.entries(score.appearance).map(([key, value]) => {
    const fields = JSON.parse(key);
    const change = remapped.get(fields[1]);
    if (change && ['pitch', 'extension', 'generated-tie'].includes(fields[0])) fields[2] = tick(change.at + fields[2] - change.oldAt);
    return [JSON.stringify(fields), value];
  }));
  for (const rest of clip.rests) score.notes.push({ id: uid(), lane, at: tick(at + rest.at), length: rest.length,
    value: rest.value, dots: rest.dots, pitches: [] });
  if (groups.length || replacements.length) score.tuplets = [...(score.tuplets ?? []).filter(group => !groups.includes(group)), ...replacements];
  score.notes.sort((a, b) => a.at - b.at);
  pruneTies(score);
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
  const notation = VALUES.flatMap(value => [0, 1, 2].map(dots => ({ value, dots })))
    .find(item => Math.abs(dotted(item.value, item.dots) * scale - nextLength) < 1e-7);
  if (group && !notation) throw Error('补齐后的时值无法在此多连音内表示。');
  Object.assign(note, { length: tick(end - note.at), value, dots });
  Object.assign(next, { at: end, length: nextLength, value: notation?.value, dots: notation?.dots });
  if (next.extensionText) next.extensionText = Object.fromEntries(Object.entries(next.extensionText)
    .map(([offset, text]) => [tick(Number(offset) + oldEnd - end), text]));
  if (score.appearance) score.appearance = Object.fromEntries(Object.entries(score.appearance).map(([key, look]) => {
    const fields = JSON.parse(key);
    if (fields[1] === next.id && ['pitch', 'extension', 'generated-tie'].includes(fields[0]) && fields[2] === oldEnd) fields[2] = end;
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
