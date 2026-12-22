import { boundedOctave, beatStarts, dotted, measureTable, tick, tupletAt, tupletScale, VALUES, type Pitch, noteAt, tonicAt, tickEnd, type Note, type Score, type Cursor } from './score.js';
import { rhythmUnits } from './rhythm-edit.js';
import { pitchOrder, type Token } from './notation.js';

export const isPitched = (note: Note) => note.pitches.length > 0 && !note.unpitched;
export function pitchInputTarget(score: Score, cursor: Cursor, repitchSegment: boolean) {
  const current = noteAt(score, cursor);
  if (current?.placeholderContinuation && !repitchSegment)
    return rhythmUnits(score, current.lane, current.at, tickEnd(current)).find(unit => unit.notes.includes(current))?.notes[0] ?? current;
  if (current && (isPitched(current) || current.placeholder)) return current;
  return score.notes.find(note => note.lane === cursor.lane && note.at >= cursor.at && (isPitched(note) || note.placeholder));
}
export function topEntryIndex(score: Score, note?: Note) {
  return note ? pitchOrder(note, tonicAt(score, note.at))[0]?.index ?? 0 : 0;
}
export function entryPitchTarget(score: Score, cursor: Cursor, tokens: Token[], current: Token | undefined, repitchSegment: boolean, repitchIndex: number) {
  const token = current ?? (repitchSegment ? tokens.find(item => item.tail.includes(cursor.at)) : undefined);
  const target = token && isPitched(token.note) ? token : tokens.find(item => tickEnd(item) === cursor.at && isPitched(item.note));
  if (!target) return undefined;
  const index = target.note.pitches[repitchIndex] ? repitchIndex : topEntryIndex(score, target.note);
  return { token: target, index };
}

export function pitchChain(score: Score, note: Note, index: number, direction: 'from' | 'to', includePlaceholders = false) {
  const end = direction === 'from' ? 'to' : 'from';
  const slot = direction === 'from' ? 'pitch' : 'targetPitch';
  const nextSlot = direction === 'from' ? 'targetPitch' : 'pitch';
  const seen = new Set<string>();
  while (!seen.has(note.id)) {
    seen.add(note.id);
    const link = score.spans.find(span => span.kind === 'tie' && span[direction] === note.id && span[slot] === index);
    const next = link && score.notes.find(item => item.id === link[end]);
    if (!link || !next || next.placeholder && !includePlaceholders) return { note, index };
    note = next;
    index = link[nextSlot] ?? 0;
  }
  return {note, index};
}


export function nearestOctave(previous: Pitch, degree: number) {
  const step = degree - previous.degree;
  return boundedOctave(previous.octave + (step > 3 ? -1 : step < -3 ? 1 : 0));
}

// Search the written grid (including tuplets). Prefer fewer attacks, then aligned starts.
export function beatFill(score: Score, cursor: Cursor, measures = measureTable(score)) {
  const {lane, at} = cursor;
  const bar = measures.find(m => m.start <= at && at < m.end);
  if (!bar) throw Error('请先选择小节内的录入点。');
  const group = tupletAt(score,lane,at);
  const starts = beatStarts(score,bar);
  let end = Math.min(starts.find(t=>t>at) ?? bar.end, score.lanes.find(l=>l.id===lane)?.end ?? Infinity,
    group ? tickEnd(group) : Infinity);
  for (const t of score.tuplets ?? []) if (t.lane===lane && t.at>at) end=Math.min(end,t.at);
  for (const note of score.notes) if (note.lane===lane && tickEnd(note)>at && note.at<end &&
    (note.pitches.length || note.unpitched || note.placeholder)) end=Math.min(end,note.at);
  if(end<=at) throw Error('这里已有音符，请在空余拍位补拍。');
  const scale=tupletScale(group);
  const origin=group?.at ?? starts.filter(t=>t<=at).at(-1) ?? bar.start;
  const total=Math.round((end-at)*8/scale);
  if(Math.abs(total*scale/8-(end-at))>1e-6) throw Error('当前拍位无法准确补齐。');
  const values=VALUES.flatMap(value=>[0,1,2,3].map(dots=>({value,dots,size:dotted(value,dots)*8})));
  const costs=new Map<number,number>([[total,0]]);
  const choice=new Map<number,typeof values[number]>();
  // The shortest base value is 6 ticks. In eighths of a tick even a triple dot stays on this grid.
  for(let pos=total-6;pos>=0;pos-=6) for(const item of values){
    const rest=costs.get(pos+item.size);
    if(rest===undefined)continue;
    const off=Math.round((at-origin)*8/scale)+pos;
    // With equal alignment counts, prefer landing on the next subdivision early.
    const cost=rest+1000+(off%(item.value*8) ? 10 : 0)+item.dots+(pos===0 ? item.size/10000 : 0);
    if(cost<(costs.get(pos)??Infinity)){costs.set(pos,cost);choice.set(pos,item);}
  }
  const result=[];
  for(let pos=0;pos<total;){
    const item=choice.get(pos);
    if(!item)throw Error('剩余时值无法用当前音符补齐。');
    result.push(item);
    pos+=item.size;
  }
  return result;
}
