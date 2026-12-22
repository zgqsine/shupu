import { continuesRhythm, octaveOffsets, instrumentShift, softAttackNotes } from './score.js';
import { beatStarts, boundaryAt, dotted, DYNAMIC_STEPS, endingRange, endsRepeat, GRACE_SIDES, measureTable, QUARTER, sound, startsRepeat, tickEnd, tupletAt } from './score.js';
import type { Note, Score } from './score.js';
import type { tempoClock } from './tempo.js';
import { expression, isSwing } from './tempo.js';
import { factorySoundsReady, scheduleVoices, scorePlaybackGain } from './instruments.js';
import { notation } from './notation.js';
import type { Ornament, OrnamentKind } from './score.js';

export interface Tone { lane: string; midi: number; start: number; end: number; level: number; levels?: { at: number; level: number }[]; percussion?: boolean; bendTo?: number; detached?: boolean; clickWeight?: Click['weight'] }
export interface MixChannel { pan?:number; volume: number; muted: boolean; solo: boolean; sound?: string }
export interface PlaybackRange { start: number; end: number; loop: boolean; loopStart?: number }
export interface Click { at: number; weight: 0 | 1 | 2 }
export function setMasterDynamics(node:DynamicsCompressorNode){
  node.threshold.value=-6;
  node.knee.value=6;
  node.ratio.value=12;
  node.attack.value=.003;
  node.release.value=.12;
  return node;
}
const CLICK_LANE = '__metronome';
// Keep the original metric accent when starting mid-bar or playing a pickup.
function clickWeight(groups:number[], unit:number): Click['weight'] {
  if (unit === 0) return 2;
  if (groups.every(size => size === 1)) return groups.length === 4 && unit === 2 ? 1 : 0;
  let start = 0;
  for (const size of groups) {
    start += size;
    if (start === unit) return 1;
  }
  return 0;
}

// Three non-periodic attacks. A brighter snap on the downbeat carries over
// sustained voices even at modest click levels. Match energy across rates.
export function clickSamples(rate:number, weight:Click['weight']) {
  const samples = new Float32Array(Math.ceil(.035 * rate));
  const pole = Math.exp(-2 * Math.PI * [1650,3100,5200][weight] / rate);
  const decay = [ .0038, .0055, .007 ][weight];
  let seed = 73, low = 0, body = 0, energy = 0;
  for (let i = 0; i < samples.length; i++) {
    seed = seed * 16807 % 2147483647;
    const noise = seed / 1073741824 - 1, time = i / rate;
    low = low * pole + noise * (1 - pole);
    body = body * pole + low * (1 - pole);
    // Muffled tap, open tap, then a sharp clack with a short reflected attack.
    const tap = weight === 0 ? body : weight === 1 ? .6 * low + .4 * body : low;
    const snap = weight === 2 ? (noise - body) * (.7 * Math.exp(-time / .002)
      + (time >= .006 ? .45 * Math.exp(- (time - .006) / .003) : 0)) : 0;
    const x = samples[i] = tap * Math.exp(-time / decay) + snap;
    energy += x * x;
  }
  const scale = [.085, .135, .21][weight] * Math.sqrt(samples.length / energy);
  for (let i = 0; i < samples.length; i++) samples[i] *= scale;
  return samples;
}
export function metronome(score: Score, segments: { start: number; end: number; at: number }[], subdivisions: boolean) {
  const measures = measureTable(score);
  return segments.flatMap(segment => measures.filter(bar => bar.start < segment.end && bar.end > segment.start).flatMap(bar => {
    const meter = bar.pickup ? bar.meter : bar.actualMeter ?? bar.meter;
    const points = beatStarts(score, bar);
    const unit = QUARTER * 4 / meter.denominator;
    const start = bar.pickup ? bar.end - meter.numerator * unit : bar.start;
    const beats = subdivisions ? Array.from({ length: meter.numerator }, (_, index) => start + index * unit) : points;
    return beats.filter(at => at >= Math.max(bar.start, segment.start) && at < Math.min(bar.end, segment.end))
      .map(at => ({ at: segment.at + at - segment.start,
        weight: clickWeight(meter.groups, (at-start)/unit) }));
  }));
}
export function preCount(meter: ReturnType<typeof measureTable>[number]['meter'], bars: number, bpm: number, subdivisions: boolean) {
  const unit = 240 / meter.denominator / bpm;
  const groupStarts: number[] = [];
  let offset = 0;
  for (const size of meter.groups) { groupStarts.push(offset); offset += size; }
  const points = subdivisions ? Array.from({ length: meter.numerator }, (_, i) => i) : groupStarts;
  return { seconds: unit * meter.numerator * bars, clicks: Array.from({ length: bars }, (_, bar) => points.map(at => ({
    at: (bar * meter.numerator + at) * unit, weight: clickWeight(meter.groups, at)
  }))).flat() };
}
const dynamics: Record<string, number> = {
  pppp:.05,ppp:.09,pp:.16,p:.27,mp:.43,mf:.67,f:1,ff:1.35,fff:1.68,ffff:2,
  sfz:1.4,fp:.27,sf:1.2,sfp:.27,sfpp:.16,fz:1.2,rf:1.2,rfz:1.4,sffz:1.68,sfzp:.27
};
const emphasis=(strong:boolean,percent=expression.accents)=>Math.pow(strong?2:1.55,percent/100);
const dynamicMark = (value?: string) => (value ?? '').trim().toLowerCase().split(/\s+/).reverse()
  .find(mark => Object.hasOwn(dynamics, mark));
type DynamicEvent = { at: number; level: number; end?: number; target?: number; attackEnd?: number };
function playsMark(score: Score, note: Note, name: string, ornament?: string) {
  return score.appearance?.[JSON.stringify(['mark', note.id, name, null, null, ...(ornament ? [ornament] : [])])]?.playback !== false;
}
function dynamicPlan(score: Score, notes: Map<string, Note>) {
  const byLane = new Map<string, DynamicEvent[]>();
  for (const lane of score.lanes) {
    const marks = new Map<number, DynamicEvent>();
    for (const note of score.notes) if (note.lane === lane.id) {
      const mark = playsMark(score, note, 'dynamic') ? dynamicMark(note.dynamic) : undefined;
      if (mark) marks.set(note.at, {
        at: note.at, level: dynamics[mark],
        attackEnd: ['fp','sfp','sfpp','sfzp'].includes(mark) ? note.at + Math.min(QUARTER / 4, note.length / 3) : undefined
      });
    }
    for (const event of score.timeMarks ?? []) if (event.kind === 'dynamic' && event.lane === lane.id && event.appearance?.playback !== false) {
      const mark = dynamicMark(event.text);
      if (!mark) continue;
      const onset = score.notes.find(note => note.lane === lane.id && note.at === event.at && note.pitches.length);
      marks.set(event.at, { at: event.at, level: dynamics[mark],
        attackEnd: ['fp','sfp','sfpp','sfzp'].includes(mark) && onset ? event.at + Math.min(QUARTER / 4, onset.length / 3) : undefined });
    }
    const ramps = score.spans.flatMap(span => {
      if (span.appearance?.playback === false || span.kind !== 'crescendo' && span.kind !== 'diminuendo') return [];
      const from = notes.get(span.from), to = notes.get(span.to);
      if (from?.lane !== lane.id || !to) return [];
      return [{ at: span.fromAt ?? from.at, end: span.toAt ?? to.at, span }];
    });
    const events = [...new Set([...marks.keys(), ...ramps.map(ramp => ramp.at)])].sort((a, b) => a - b);
    const curve: NonNullable<ReturnType<typeof byLane.get>> = [];
    for (const at of events) {
      const prior = curve.at(-1);
      const { level, attackEnd } = marks.get(at) ?? { level: prior ? sampleDynamic(prior, at) : .72 };
      const ramp = ramps.find(item => item.at === at && item.end > at);
      if (!ramp) { curve.push({ at, level, attackEnd }); continue; }
      const steps = ["pppp",...DYNAMIC_STEPS,"ffff"].map(mark => dynamics[mark]);
      const nearest = steps.reduce((best, step, index) => Math.abs(step - level) < Math.abs(steps[best] - level) ? index : best, 0);
      const index = nearest + (ramp.span.kind === 'crescendo' ? 1 : -1);
      const auto = steps[Math.max(0, Math.min(steps.length - 1, index))];
      curve.push({ at, level, attackEnd, end: ramp.end,
        target: (ramp.span.dynamicTarget ? dynamics[ramp.span.dynamicTarget] : marks.get(ramp.end)?.level) ?? auto });
    }
    byLane.set(lane.id, curve);
  }
  return byLane;
}
function sampleDynamic(event: DynamicEvent, at: number) {
  const level = event.end === undefined || event.target === undefined ? event.level :
    event.level + (event.target - event.level) * Math.max(0, Math.min(1, (at - event.at) / (event.end - event.at)));
  if (event.attackEnd === undefined || at >= event.attackEnd) return level;
  const remaining = (event.attackEnd - at) / (event.attackEnd - event.at);
  return level + (dynamics.f - level) * remaining;
}
const tremoloUnit = (strokes = 3) => QUARTER / 2 ** strokes;
function attackSeries(tone: Tone, unit: number, pitches: number[], limit = Math.ceil((tone.end - tone.start) / unit)) {
  const count = Math.max(1, Math.min(256, limit));
  const step = (tone.end - tone.start) / count;
  return Array.from({ length: count }, (_, i) => ({ ...tone,
    midi: pitches[i % pitches.length], start: tone.start + i * step, end: tone.start + (i + 1) * step }));
}
function ornamentTones(tone: Tone, kind: OrnamentKind, item: Ornament, upper: number, lower: number): Tone[] {
  if (kind === 'tremolo') return attackSeries(tone, tremoloUnit(item.strokes), [tone.midi]);
  if (kind === 'trill') {
    const pair = item.fromUpper ? [upper, tone.midi] : [tone.midi, upper];
    return attackSeries(tone, QUARTER / 8, pair);
  }
  const mordent = kind.endsWith('mordent');
  const notes = mordent ? [tone.midi, kind === 'upper-mordent' ? upper : lower, tone.midi] :
    [kind === 'turn' ? upper : lower, tone.midi, kind === 'turn' ? lower : upper, tone.midi];
  const length = Math.min((tone.end - tone.start) / 2, QUARTER / 3);
  const start = item.delayed ? tone.start + (tone.end - tone.start) / 2 : tone.start;
  const attacks = attackSeries({ ...tone, start, end: start + length }, 1, notes, notes.length);
  attacks.at(-1)!.end = tone.end;
  if (start > tone.start) attacks.unshift({ ...tone, end: start });
  return attacks;
}

export function graceBudgets(note: Note, beforeAllowed = true, afterAllowed = true) {
  const amount = (side: 'before' | 'after', allowed: boolean) => {
    const group = note.grace?.[side];
    if (!allowed || !group?.notes.length) return 0;
    return group.borrow === undefined ? Math.min(note.length / 2, QUARTER / 16 * group.notes.length) : note.length * group.borrow / 100;
  };
  const before = amount('before', beforeAllowed), after = amount('after', afterAllowed);
  const maximum = note.grace?.before?.borrow !== undefined || note.grace?.after?.borrow !== undefined ? .95 : .5;
  const ratio = before + after > note.length * maximum ? note.length * maximum / (before + after) : 1;
  return { before: before * ratio, after: after * ratio };
}

function swingPairs(score: Score, measures: ReturnType<typeof measureTable>) {
  const marks = (score.tempoMarks ?? []).filter(mark => mark.appearance?.playback !== false && isSwing(mark)).sort((a, b) => a.at - b.at);
  const result = new Map<string, { start: number; unit: number; middle: number }[]>();
  if (!marks.some(mark => mark.kind === 'swing')) return result;
  const groups = new Map<string, Map<number, Note>>();
  for (const note of score.notes) {
    const byTime = groups.get(note.lane) ?? new Map<number, Note>();
    byTime.set(note.at, note);
    groups.set(note.lane, byTime);
  }
  for (const [lane, byTime] of groups) {
    const pairs = [];
    let bar = 0, index = -1;
    for (const note of [...byTime.values()].sort((a, b) => a.at - b.at)) {
      const start = note.at;
      while (bar + 1 < measures.length && start >= measures[bar].end) bar++;
      while (marks[index + 1]?.at <= start) index++;
      const mark = marks[index];
      if (mark?.kind !== 'swing') continue;
      const unit = mark.swingUnit, end = start + 2 * unit;
      const next = byTime.get(start + unit);
      if (start < measures[bar].start || (start - measures[bar].start) % (2 * unit) ||
        end > measures[bar].end || marks[index + 1]?.at < end || note.length !== unit || next?.length !== unit ||
        tupletAt(score, lane, start) || tupletAt(score, lane, start + unit)) continue;
      pairs.push({ start, unit, middle: 2 * unit * mark.ratio / (mark.ratio + 1) });
    }
    if (pairs.length) result.set(lane, pairs);
  }
  return result;
}

export function scoreTones(score: Score): Tone[] {
  const soft=softAttackNotes(score);
  const measures = measureTable(score);
  const notes = new Map(score.notes.map(note => [note.id, note]));
  const incoming = new Map<string, string>();
  const outgoing = new Map<string, string>();
  const pitchKey = (id: string, index: number) => id + ':' + index;
  for (const span of score.spans) if (span.kind === 'tie' && span.appearance?.playback !== false) {
    const from = notes.get(span.from);
    const to = notes.get(span.to);
    if (from && to && !from.unpitched && !to.unpitched && from.lane === to.lane && tickEnd(from) === to.at &&
      from.pitches[span.pitch!] && to.pitches[span.targetPitch!]) {
      const first = pitchKey(from.id, span.pitch!);
      const last = pitchKey(to.id, span.targetPitch!);
      if (!outgoing.has(first) && !incoming.has(last)) {
        outgoing.set(first, last);
        incoming.set(last, first);
      }
    }
  }
  const byPitch = new Map<string, Tone>();
  const instructions = new Map<string, { note: Note; index: number }>();
  const withOrnaments = score.notes.some(note => note.ornaments && Object.keys(note.ornaments).length);
  const context = withOrnaments ? notation(score) : undefined;
  const before = new Map(context?.tokens.filter(token => !token.continuation).map(token => [token.note.id, context.accidentals.before.get(token)]));
  const slides = new Map(score.spans.filter(span => span.kind === 'slide' && span.appearance?.playback !== false).map(span => [pitchKey(span.from, span.pitch ?? 0), span]));
  const pairs = new Map(score.spans.filter(span => span.kind === 'tremolo' && span.appearance?.playback !== false).map(span => [pitchKey(span.from, 0), span]));
  const seconds = new Set([...pairs.values()].map(span => pitchKey(span.to, 0)));
  const volume = dynamicPlan(score, notes);
  const graces: Tone[] = [];
  const priorNote = new Map<string, Note>();
  let measure = 0;
  for (const note of [...score.notes].sort((left, right) => left.at - right.at)) {
    while (measure + 1 < measures.length && note.at >= measures[measure].end) measure++;
    const previous = priorNote.get(note.lane);
    priorNote.set(note.lane, note);
    if (note.unpitched && !continuesRhythm(previous, note)) {
      const hit = { lane: note.lane, midi: 38, start: note.at, end: tickEnd(note), percussion: true, level: .7 };
      const tremolo = playsMark(score, note, 'ornament', 'tremolo') ? note.ornaments?.tremolo : undefined;
      const hits = tremolo ? attackSeries(hit, tremoloUnit(tremolo.strokes), [38]) : [hit];
      graces.push(...hits.map(tone => ({ ...tone, end: tone.start + Math.min(tone.end - tone.start, QUARTER / 12) })));
    }
    const budget = graceBudgets(note, note.unpitched || note.pitches.some((_, index) => !incoming.has(pitchKey(note.id, index))),
      note.unpitched || note.pitches.some((_, index) => !outgoing.has(pitchKey(note.id, index))));
    for (const side of GRACE_SIDES) {
      const group = note.grace?.[side];
      const events = group?.notes;
      if (!events?.length || !budget[side]) continue;
      const written = events.reduce((sum, event) => sum + dotted(event.value, event.dots ?? 0), 0);
      let start = side === 'before' ? note.at : tickEnd(note) - budget.after;
      const ties = (group?.links ?? []).filter(link => link.kind === 'tie' &&
        score.appearance?.[JSON.stringify(['grace-line', note.id, side, link.id])]?.playback !== false);
      const previous = new Map<string, Tone>();
      for (const event of events) {
        const end = start + budget[side] * dotted(event.value, event.dots ?? 0) / written;
        event.pitches.forEach((pitch, index) => {
          const midi = sound(pitch, measures[measure].tonic);
          const link = ties.find(link => link.to === event.id && link.toPitch === index);
          const continued = link && previous.get(pitchKey(link.from, link.fromPitch));
          const next = ties.some(link => link.from === event.id && link.fromPitch === index);
          if (continued && continued.midi === midi) {
            continued.end = end;
            previous.set(pitchKey(event.id, index), continued);
          } else {
            const look = score.appearance?.[JSON.stringify(['grace', note.id, side, event.id, index])];
            const effects = look?.playback !== false;
            const active=(tech:string)=>event.customMarks?.find(m=>m.technique===tech&&score.appearance?.[JSON.stringify(['custom-symbol',note.id,m.id])]?.playback!==false);
          const roll=active('roll-up')?1:active('roll-down')?-1:0;
          const delay=roll?event.pitches.filter(p=>roll*(sound(p,0)-sound(event.pitches[index],0))<0).length*(end-start)*.35/event.pitches.length:0;
          const detached = effects && !!event.staccato && !next;
            const strong=active('marcato');
            const gate=(look?.gatePercent??expression.staccatoPercent)/100;
            const tone = { lane: note.lane, midi, start:start+delay, end: detached ? start+delay+(end-start-delay)*gate : end,
              level: strong?emphasis(true,score.appearance?.[JSON.stringify(['custom-symbol',note.id,strong.id])]?.accentPercent)
                : effects && event.accent ? emphasis(false,look?.accentPercent) : 1, detached };
            graces.push(tone);
            previous.set(pitchKey(event.id, index), tone);
          }
        });
        start = end;
      }
    }
    const technique=(name:string)=>note.customMarks?.find(m=>m.technique===name &&
      score.appearance?.[JSON.stringify(['custom-symbol',note.id,m.id])]?.playback!==false);
    const strong=technique('marcato');
    const markLook=(field:string)=>score.appearance?.[JSON.stringify(['mark',note.id,field,null,null])];
    const breath=note.breath&&playsMark(score,note,'breath') ? markLook('breath')?.breathPercent??expression.breathPercent : 0;
    const gate=note.staccato ? (markLook('staccato')?.gatePercent??(soft.has(note.id)?expression.softPercent:expression.staccatoPercent))/100 : 1;
    const roll=technique('roll-up')?1:technique('roll-down')?-1:0;
    const order=roll?note.pitches.map((p,i)=>({i,key:sound(p,0)})).sort((a,b)=>roll*(a.key-b.key)).map(item=>item.i):[];
    if (!note.unpitched) note.pitches.forEach((pitch, index) => {
      const key = pitchKey(note.id, index);
      instructions.set(key, { note, index });
      const held = outgoing.has(key) || incoming.has(key);
      const spread=roll && !held ? order.indexOf(index)*Math.min(QUARTER/18, (note.length-budget.before-budget.after)/3/order.length):0;
      const start = note.at + (incoming.has(key) ? 0 : budget.before+spread);
      const breathe=breath>0&&!outgoing.has(key);
      const naturalEnd = tickEnd(note) - (outgoing.has(key) ? 0 : budget.after);
      const end = naturalEnd - (breathe ? Math.min(QUARTER*breath/100,(naturalEnd-start)*.36) : 0);
      const detached = !!note.staccato && playsMark(score, note, 'staccato') && !held;
      byPitch.set(key, {
        lane: note.lane, midi: sound(pitch, measures[measure].tonic), start, detached:detached||!!breathe,
        end: detached ? start + (end - start) * gate : end,
        level: strong?emphasis(true,score.appearance?.[JSON.stringify(['custom-symbol',note.id,strong.id])]?.accentPercent)
          : note.accent && playsMark(score, note, 'accent') ? emphasis(false,markLook('accent')?.accentPercent) : 1
      });
    });
  }
  const tones: Tone[] = [];
  for (const [key, initial] of byPitch) {
    if (incoming.has(key) || seconds.has(key)) continue;
    const tone = { ...initial };
    let next = outgoing.get(key);
    while (next) {
      tone.end = byPitch.get(next)!.end;
      next = outgoing.get(next);
    }
    const pair = pairs.get(key);
    const second = pair && byPitch.get(pitchKey(pair.to, 0));
    if (second) {
      tones.push(...attackSeries({ ...tone, end: second.end }, tremoloUnit(pair.strokes), [tone.midi, second.midi]));
      continue;
    }
    const slide = slides.get(key);
    const destination = slide && byPitch.get(pitchKey(slide.to, slide.targetPitch ?? 0));
    const { note, index } = instructions.get(key)!;
    const mark = Object.entries(note.ornaments ?? {}).find(([kind]) => playsMark(score, note, 'ornament', kind)) as [OrnamentKind, Ornament] | undefined;
    const slideAt = destination ? Math.max(tone.start, tone.end - QUARTER / 2) : tone.end;
    if (mark && slideAt > tone.start) {
      const [kind, item] = mark, pitch = note.pitches[index], tonic = tonicAtNote(note.at, measures);
      const adjacent = (direction: number, override?: number) => {
        const raw = pitch.degree + direction, degree = (raw + 6) % 7 + 1;
        return sound({ degree, octave: pitch.octave + (raw < 1 ? -1 : raw > 7 ? 1 : 0),
          alter: override ?? before.get(note.id)?.get(degree) ?? 0 }, tonic);
      };
      tones.push(...ornamentTones({ ...tone, end: slideAt }, kind, item, adjacent(1, item.upper), adjacent(-1, item.lower)));
    } else if (slideAt > tone.start) tones.push({ ...tone, end: slideAt });
    if (destination) tones.push({ ...tone, start: slideAt, bendTo: destination.midi });
  }
  const swing = swingPairs(score, measures);
  const shifts=new Map(score.lanes.map(l=>[l.id,instrumentShift(score,l.id)]));
  const octaves=score.timeMarks?.some(m=>m.kind==='symbol'&&m.end!==undefined&&m.symbol.technique);
  const sounding=[...tones,...graces];
  const expanded=octaves?sounding.flatMap(t=>t.percussion?t:octaveOffsets(score,t.lane,t.start).map(n=>n?
    {...t,midi:t.midi+n,...t.bendTo!==undefined?{bendTo:t.bendTo+n}:{}}:t)):sounding;
  const arranged = expanded.map(tone => {
    const curve = volume.get(tone.lane) ?? [];
    const factor = tone.level;
    const levelAt = (at: number) => {
      const event = curve.filter(event => event.at <= at).at(-1);
      const base=event?sampleDynamic(event,at):.72;
      return factor*(expression.contrast===100?base:.72*Math.pow(base/.72,expression.contrast/100));
    };
    const overlapping = curve.filter(event => event.at < tone.end &&
      Math.max(event.at, event.end ?? -Infinity, event.attackEnd ?? -Infinity) > tone.start);
    const points = [...new Set([...overlapping.flatMap(event => [event.at - .001, event.at, event.end, event.attackEnd])
      .filter((at): at is number => at !== undefined && at > tone.start && at < tone.end), tone.end])].sort((a, b) => a - b);
    const time = (at: number) => {
      const pairs = swing.get(tone.lane);
      if (!pairs) return at;
      let first = 0, end = pairs.length;
      while (first < end) {
        const middle = (first + end) >>> 1;
        if (pairs[middle].start <= at) first = middle + 1;
        else end = middle;
      }
      const pair = pairs[first - 1];
      if (!pair || at >= pair.start + pair.unit * 2) return at;
      const x = (at - pair.start) / pair.unit;
      return pair.start + (x <= 1 ? x * pair.middle : pair.middle + (x - 1) * (2 * pair.unit - pair.middle));
    };
    const shift=tone.percussion?0:shifts.get(tone.lane)??0;
    return { ...tone, midi:tone.midi+shift, ...(tone.bendTo!==undefined?{bendTo:tone.bendTo+shift}:{}), start: time(tone.start), end: time(tone.end), level: levelAt(tone.start),
      levels: overlapping.length ? points.map(at => ({ at: time(at), level: levelAt(at === tone.end ? at - 1e-7 : at) })) : undefined };
  }).sort((a, b) => a.start - b.start);
  return normalizeVoiceVolume(score, arranged);
}
function normalizeVoiceVolume(score: Score, tones: Tone[]) {
  const byId = new Map(score.lanes.map(lane => [lane.id, lane]));
  const groups = new Map<string, Tone[]>();
  for (const tone of tones) {
    const lane = byId.get(tone.lane);
    const parent = byId.get(lane?.parent ?? tone.lane);
    if (!parent || parent.fullNoteVolume) continue;
    const group = groups.get(parent.id) ?? [];
    group.push(tone);
    groups.set(parent.id, group);
  }
  for (const [parentId, group] of groups) {
    const changes = new Map<number, Map<string, number>>();
    const record = (at: number, lane: string, delta: number) => {
      const event = changes.get(at) ?? new Map<string, number>();
      event.set(lane, (event.get(lane) ?? 0) + delta);
      changes.set(at, event);
    };
    for (const tone of group) {
      record(tone.start, tone.lane, 1);
      record(tone.end, tone.lane, -1);
    }
    // Each written row keeps its share during rests. A split can begin or end
    // inside a sustained tone without any note-on or note-off at that tick.
    const splits = new Map<number, number>();
    for (const lane of score.lanes) {
      if (lane.parent !== parentId) continue;
      for (const [at, delta] of [[lane.start!, 1], [lane.end!, -1]]) {
        splits.set(at, (splits.get(at) ?? 0) + delta);
        if (!changes.has(at)) changes.set(at, new Map());
      }
    }
    let rows = 1;
    const active = new Map<string, number>();
    const times = [...changes.keys()].sort((a, b) => a - b);
    const indexes = new Map(times.map((at, index) => [at, index]));
    const snapshots = times.map(at => {
      for (const [lane, delta] of changes.get(at)!) {
        const count = (active.get(lane) ?? 0) + delta;
        if (count > 0) active.set(lane, count);
        else active.delete(lane);
      }
      rows += splits.get(at) ?? 0;
      return { rows, pitches: new Map(active) };
    });
    for (const tone of group) {
      const points = [{ at: tone.start, level: tone.level }, ...tone.levels ?? [], { at: tone.end, level: tone.levels?.at(-1)?.level ?? tone.level }];
      const levelAt = (at: number) => {
        const right = points.findIndex(point => point.at >= at);
        if (right <= 0) return points[0].level;
        const a = points[right - 1], b = points[right];
        return a.level + (b.level - a.level) * (at - a.at) / (b.at - a.at);
      };
      const startIndex = indexes.get(tone.start)!, stopIndex = indexes.get(tone.end)!;
      // Divide again only for the pitches sounding within this row.
      const divisorAt = (index: number) => {
        const { rows, pitches } = snapshots[index];
        return Math.sqrt(rows * (pitches.get(tone.lane) ?? 1));
      };
      const events = times.slice(startIndex + 1, stopIndex).filter(at => {
        const index = indexes.get(at)!;
        return divisorAt(index) !== divisorAt(index - 1);
      });
      const initialDivisor = divisorAt(startIndex);
      if (initialDivisor === 1 && !events.length) continue;
      const updates = [...new Set([...points.slice(1).map(point => point.at), ...events, ...events.map(at => Math.max(tone.start, at - .01))])]
        .filter(at => at > tone.start).sort((a, b) => a - b);
      let divisor = initialDivisor;
      const eventSet = new Set(events);
      tone.level = levelAt(tone.start) / divisor;
      tone.levels = updates.map(at => {
        if (eventSet.has(at)) divisor = divisorAt(indexes.get(at)!);
        return { at, level: levelAt(at) / divisor };
      });
    }
  }
  return tones;
}
function tonicAtNote(at: number, measures: ReturnType<typeof measureTable>) {
  return measures.find(measure => at < measure.end)?.tonic ?? measures.at(-1)!.tonic;
}

export function clipTones(tones: Tone[], start: number, end: number) {
  return tones.filter(tone => tone.start < end && tone.end > start)
    .map(tone => {
      const first = Math.max(start, tone.start), last = Math.min(end, tone.end);
      const bend = tone.bendTo;
      const points = [{ at: tone.start, level: tone.level }, ...tone.levels ?? []];
      const level = (at: number) => {
        const i = points.findIndex(point => point.at >= at);
        if (i < 1) return i === 0 ? points[0].level : points.at(-1)!.level;
        const a = points[i - 1], b = points[i];
        return a.level + (b.level - a.level) * (at - a.at) / (b.at - a.at);
      };
      const result = { ...tone, start: first - start, end: last - start, level: level(first),
        levels: tone.levels && [...points.filter(point => point.at > first && point.at < last).map(point => ({ ...point, at: point.at - start })),
          { at: last - start, level: level(last) }] };
      if (bend === undefined) return result;
      const at = (tick: number) => tone.midi + (bend - tone.midi) * (tick - tone.start) / (tone.end - tone.start);
      return { ...result, midi: at(first), bendTo: at(last) };
    })
    .sort((left, right) => left.start - right.start);
}

interface PlayedInterval { index: number; start: number; end: number }

export function repeatIntervals(score: Score, first: number, last: number) {
  const measures = measureTable(score);
  const endings = (score.endings ?? []).filter(ending => ending.appearance?.playback !== false).map(ending => ({ ending, ...endingRange(ending, measures) })).sort((a, b) => a.from - b.from);
  const order: PlayedInterval[] = [];
  const initial = measures[first].start;
  const limit = measures[last].end;
  const stack: { start: number; pass: number }[] = [];
  const taken = new Set<string>();
  let returning: 'fine' | 'coda' | 'plain' | undefined;
  let skipRepeats = false;
  let repeatStart = initial;
  const repeatStyle = (index: number) => {
    const boundary = boundaryAt(score, index);
    return boundary.appearance?.playback === false ? 'normal' : boundary.style;
  };
  const targets = measures.flatMap(bar => (bar.route ?? []).filter(mark => score.appearance?.[JSON.stringify(['route', mark.id])]?.playback !== false && (mark.kind === 'segno' || mark.kind === 'coda'))
    .map(mark => ({ bar, mark })));
  let lastPass = 1;
  for (let at = initial, steps = 0; at < limit && steps < Math.max(9600, score.measures.length * 16); steps++) {
    const measure = measures.find(item => at < item.end)!;
    const item = endings.find(item => at >= item.from && at < item.to);
    let active = stack.at(-1);
    if (!skipRepeats && at === measure.start && startsRepeat(repeatStyle(measure.index)) && active?.start !== at &&
      (!active || !item || item.ending.passes.includes(active.pass))) {
      active = { start: at, pass: 1 };
      stack.push(active);
      lastPass = 1;
    }
    let pass = active?.pass ?? lastPass;
    if (item && skipRepeats) {
      let end = item.to;
      pass = Math.max(...item.ending.passes);
      for (const following of endings) if (following.from >= item.to && following.from <= end) {
        end = Math.max(end, following.to);
        pass = Math.max(pass, ...following.ending.passes);
      }
    }
    if (item && !item.ending.passes.includes(pass)) {
      if (active && measures[item.ending.end].end === item.to && endsRepeat(repeatStyle(item.ending.end + 1))) {
        lastPass = active.pass;
        stack.pop();
      }
      at = item.to;
      continue;
    }
    const next = Math.min(measure.end, endings.find(item => item.from > at)?.from ?? limit);
    const prior = order.at(-1);
    if (prior?.index === measure.index && prior.end === at) prior.end = next;
    else order.push({ index: measure.index, start: at, end: next });
    at = next;
    if (next !== measure.end) continue;
    const boundary = boundaryAt(score, measure.index + 1);
    if (!skipRepeats && endsRepeat(repeatStyle(measure.index + 1))) {
      const repeated = active ?? { start: repeatStart, pass: 1 };
      if (repeated.pass <= boundary.repeats!) {
        if (!active) stack.push(repeated);
        repeated.pass++;
        at = repeated.start;
        continue;
      } else {
        lastPass = repeated.pass;
        if (active) stack.pop();
      }
    }
    for (const mark of measure.route ?? []) {
      if (score.appearance?.[JSON.stringify(['route', mark.id])]?.playback === false) continue;
      if (mark.kind === 'fine' && returning === 'fine') return order;
      if (taken.has(mark.id)) continue;
      const destination = mark.kind === 'dc' ? measures[0] :
        mark.kind === 'ds' ? targets.find(({ bar, mark: target }) =>
          target.kind === 'segno' && target.target === mark.target && bar.start < at)?.bar :
        mark.kind === 'tocoda' && (returning === 'coda' || returning === 'plain') ? targets.find(({ bar, mark: target }) =>
          target.kind === 'coda' && target.target === mark.target && bar.start >= at)?.bar : undefined;
      if (!destination || destination.start >= limit) continue;
      taken.add(mark.id);
      returning = mark.kind === 'tocoda' ? 'plain' : mark.until ?? 'plain';
      skipRepeats = mark.kind !== 'tocoda' && !mark.repeat;
      stack.length = 0;
      lastPass = 1;
      at = repeatStart = destination.start;
      break;
    }
  }
  return order;
}

export function repeatOrder(score: Score, first: number, last: number) {
  return repeatIntervals(score, first, last).map(item => item.index);
}

export function arrangePlayback(score: Score, tones: Tone[], order: (number | PlayedInterval)[]) {
  const measures = measureTable(score);
  const segments: { start: number; end: number; at: number }[] = [];
  let length = 0;
  for (const index of order) {
    const measure = typeof index === 'number' ? measures[index] : index;
    const previous = segments.at(-1);
    if (previous?.end === measure.start) previous.end = measure.end;
    else segments.push({ start: measure.start, end: measure.end, at: length });
    length += measure.end - measure.start;
  }
  return {
    tones: segments.flatMap(segment => clipTones(tones, segment.start, segment.end)
      .map(tone => ({ ...tone, start: tone.start + segment.at, end: tone.end + segment.at,
        levels: tone.levels?.map(point => ({ ...point, at: point.at + segment.at })) }))),
    length, segments,
    positionAt(tick: number) {
      const segment = segments.find(item => tick >= item.at && tick < item.at + item.end - item.start);
      return segment ? tick - segment.at + segment.start : (segments.at(-1)?.end ?? 0);
    }
  };
}

export function channelLevel(channel: MixChannel, anySolo: boolean) {
  return channel.muted || anySolo && !channel.solo ? 0 : channel.volume;
}

export class Player {
  private context?: AudioContext;
  private readonly clicks = new Map<Click['weight'],AudioBuffer>();
  private master?: GainNode;
  private compressor?: DynamicsCompressorNode;
  private panners = new Map<string,StereoPannerNode>();
  private meters = new Map<string,AnalyserNode>();
  private samples = new Float32Array(2048);
  private tap(context:AudioContext, source:AudioNode, id:string) {
    if(!context.createAnalyser) return;
    const split=context.createChannelSplitter?.(2);
    if(split)source.connect(split);
    for(let i=0;i<(split?2:1);i++){
      const node=context.createAnalyser();node.fftSize=this.samples.length;
      (split??source).connect(node,i);
      this.meters.set(id+(i?':R':':L'),node);
    }
  }
  peak(id:string,right=false) {
    const node=this.meters.get(id+(right&&id!=='@click'?':R':':L'))??this.meters.get(id+':L');
    if(!node)return 0;
    node.getFloatTimeDomainData(this.samples);
    let v=0;
    for(const sample of this.samples)v=Math.max(v,Math.abs(sample));
    return v;
  }
  private buses = new Map<string, GainNode>();
  private voices = new Map<AudioScheduledSourceNode, GainNode>();
  private sounds = new Map<string, string | undefined>();
  private timer?: ReturnType<typeof setInterval>;
  private visibilityChanged?: () => void;
  private frame?: number;
  private sampleTick?: () => number;
  private generation = 0;
  private playing = false;
  private clickMix = { volume: .55, muted: true };
  private previewVoices: AudioScheduledSourceNode[] = [];
  private previewRequest = 0;

  async preview(pitches: number[], divide: boolean, seconds = .5, volume = 1, id?: string) {
    if (this.playing || !pitches.length || volume <= 0) return;
    const request = ++this.previewRequest;
    try {
      const context = this.context ??= new AudioContext();
      await Promise.all([context.resume(), factorySoundsReady]);
      if (request !== this.previewRequest || this.playing) return;
      for (const oscillator of this.previewVoices) oscillator.stop();
      const start = context.currentTime;
      const end = start + seconds;
      const level = .155 * volume / (divide ? Math.sqrt(pitches.length) : 1);
      this.previewVoices = pitches.flatMap(midi => scheduleVoices(context, context.destination, { midi, level, detached: true }, start, end, id))
        .map(({ source, envelope }) => {
          source.onended = () => {
            this.previewVoices = this.previewVoices.filter(voice => voice !== source);
            source.disconnect();
            envelope.disconnect();
          };
          return source;
        });
    } catch { /* A browser can deny audio until it receives a user gesture. */ }
  }

  setClick(volume: number, enabled: boolean) {
    this.clickMix = { volume, muted: !enabled };
    const bus = this.buses.get(CLICK_LANE);
    if (bus && this.context) bus.gain.setTargetAtTime(enabled ? volume : 0, this.context.currentTime, .01);
  }

  constructor(private readonly position: (tick: number | null, bpm?: number, arranged?: number) => void) {}

  get active() { return this.playing; }
  get currentTick() { return this.sampleTick?.(); }

  async start(tones: Tone[], range: PlaybackRange, bpm: number, mix: Map<string, MixChannel>, positionAt = (tick: number) => tick,
    tempo?: ReturnType<typeof tempoClock>, clicks: Click[] = [], count?: ReturnType<typeof preCount>, primaryCount = mix.size) {
    this.stop();
    this.previewRequest++;
    for (const oscillator of this.previewVoices) oscillator.stop();
    this.previewVoices = [];
    const generation = this.generation;
    const context = this.context ??= new AudioContext();
    await Promise.all([context.resume(), factorySoundsReady]);
    if (generation !== this.generation) return;
    const secondsPerTick = 60 / bpm / QUARTER;
    const secondsAt = tempo?.secondsAt ?? ((tick: number) => tick * secondsPerTick);
    const tickAt = tempo?.tickAt ?? ((seconds: number) => seconds / secondsPerTick);
    const rangeStart = secondsAt(range.start);
    const duration = secondsAt(range.end) - rangeStart;
    if (duration <= 0) return;
    const loopTick = range.loopStart ?? range.start;
    const loopSeconds = secondsAt(loopTick);
    const loopDuration = secondsAt(range.end) - loopSeconds;
    const master = this.master = context.createGain();
    master.gain.value = scorePlaybackGain(primaryCount);
    const compressor = this.compressor = context.createDynamicsCompressor();
    setMasterDynamics(compressor);
    this.tap(context,master,'@master');
    master.connect(compressor);
    compressor.connect(context.destination);
    for (const lane of mix.keys()) {
      const bus = context.createGain();

      if(context.createStereoPanner){
        const pan=context.createStereoPanner();
        this.panners.set(lane,pan);
        bus.connect(pan).connect(master);
        this.tap(context,pan,lane);
      }else {bus.connect(master);this.tap(context,bus,lane);}
      this.buses.set(lane, bus);
    }
    this.applyMix(mix, true);
    const clickBus = context.createGain();
    this.tap(context,clickBus,'@click');
    clickBus.connect(master);
    clickBus.gain.value = this.clickMix.muted ? 0 : this.clickMix.volume;
    this.buses.set(CLICK_LANE, clickBus);
    const countLane = '__count-in';
    const countBus = context.createGain();
    countBus.connect(master);
    countBus.gain.value = this.clickMix.volume;
    this.buses.set(countLane, countBus);
    const clickTone = (lane: string, clickWeight: Click['weight']) => ({ lane, midi: 0, start: 0, end: .035, level: 1, clickWeight });
    let index = 0;
    let cycle = 0;
    const opening = context.currentTime + .05;
    const origin = opening + (count?.seconds ?? 0);
    for (const click of count?.clicks ?? []) this.playTone(clickTone(countLane, click.weight), opening + click.at, opening + click.at + .035);
    const buildClip = (from: number) => {
      const base = secondsAt(from);
      const clip: Tone[] = clipTones(tones, from, range.end).map(tone => ({ ...tone,
        levels: tone.levels?.map(point => ({ ...point, at: secondsAt(from + point.at) - secondsAt(from + tone.start) })),
        start: secondsAt(from + tone.start) - base, end: secondsAt(from + tone.end) - base }));
      for (const click of clicks) if (click.at >= from && click.at < range.end) {
        const at = secondsAt(click.at) - base;
        clip.push({ ...clickTone(CLICK_LANE, click.weight), start: at, end: Math.min(secondsAt(range.end) - base, at + .035) });
      }
      return clip.sort((a, b) => a.start - b.start);
    };
    const initialClip = buildClip(range.start);
    const loopClip = range.loop && loopTick !== range.start ? buildClip(loopTick) : initialClip;
    this.playing = true;
    this.sampleTick = () => {
      const elapsed = Math.max(0, context.currentTime - origin);
      return tickAt(range.loop && elapsed >= duration ? loopSeconds + (elapsed - duration) % loopDuration :
        rangeStart + Math.min(duration, elapsed));
    };
    const display = () => {
      if (!this.playing || !this.sampleTick) return;
      const tick = this.sampleTick();
      this.position(context.currentTime < origin && count?.seconds ? null : positionAt(tick), tempo?.bpmAt(tick), tick);
      this.frame = requestAnimationFrame(display);
    };
    const schedule = () => {
      const now = context.currentTime;
      if (!range.loop && now >= origin + duration && !this.voices.size) { this.stop(); return; }
      const elapsed = Math.max(0, now - origin);
      const cycleNow = elapsed < duration ? 0 : 1 + Math.floor((elapsed - duration) / loopDuration);
      if (range.loop && cycleNow > cycle) { cycle = cycleNow; index = 0; }
      const horizon = now + (document.hidden ? 3 : .25);
      while (cycle === 0 || range.loop) {
        const clip = cycle === 0 ? initialClip : loopClip;
        if (!clip.length) { if (cycle === 0 && range.loop && loopClip.length) { cycle++; continue; } break; }
        const tone = clip[index];
        const offset = origin + (cycle ? duration + (cycle - 1) * loopDuration : 0);
        const start = offset + tone.start;
        const end = offset + tone.end;
        if (start > horizon) break;
        if (end > now + .004) this.playTone(tone, Math.max(start, now), end);
        if (++index === clip.length) { index = 0; cycle++; }
      }
    };
    this.visibilityChanged = schedule;
    document.addEventListener('visibilitychange', schedule);
    this.timer = setInterval(schedule, 35);
    schedule();
    display();
  }

  private playTone(tone: Tone, start: number, end: number) {
    const bus = this.buses.get(tone.lane);
    if (!bus) return;
    const context = this.context!;
    if (tone.clickWeight !== undefined) {
      const source=context.createBufferSource(), envelope=context.createGain();
      let buffer=this.clicks.get(tone.clickWeight);
      if(!buffer){
        const samples=clickSamples(context.sampleRate,tone.clickWeight);
        buffer=context.createBuffer(1,samples.length,context.sampleRate);
        buffer.getChannelData(0).set(samples);
        this.clicks.set(tone.clickWeight,buffer);
      }
      source.buffer=buffer;
      source.connect(envelope).connect(bus);
      this.voices.set(source,envelope);
      source.onended=()=>{this.voices.delete(source);source.disconnect();envelope.disconnect();};
      source.start(start,0,Math.min(.035,end-start));
      return;
    }
    for (const { source, envelope } of scheduleVoices(context, bus, tone, start, end, this.sounds.get(tone.lane))) {
      this.voices.set(source, envelope);
      source.onended = () => { this.voices.delete(source); source.disconnect(); envelope.disconnect(); };
    }
  }

  applyMix(mix: Map<string, MixChannel>, immediate = false) {
    const time = this.context?.currentTime ?? 0;
    const solo = [...mix.values()].some(channel => channel.solo);
    for (const [lane, channel] of mix) {
      this.sounds.set(lane, channel.sound);
      const pan=this.panners.get(lane)?.pan;
      if(pan) {
        if(immediate)pan.value=channel.pan??0;
        else pan.setTargetAtTime(channel.pan??0,time,.012);
      }
      const gain = this.buses.get(lane)?.gain;
      if (!gain) continue;
      if (immediate) gain.value = channelLevel(channel, solo);
      else gain.setTargetAtTime(channelLevel(channel, solo), time, .012);
    }
  }

  stop() {
    this.generation++;
    this.playing = false;
    clearInterval(this.timer);
    if (this.visibilityChanged) {
      document.removeEventListener('visibilitychange', this.visibilityChanged);
      this.visibilityChanged = undefined;
    }
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = undefined;
    this.sampleTick = undefined;
    for (const [voice, envelope] of this.voices) {
      voice.onended = null;
      voice.stop();
      voice.disconnect();
      envelope.disconnect();
    }
    this.voices.clear();
    for (const bus of this.buses.values()) bus.disconnect();
    this.buses.clear();
    for(const panner of this.panners.values())panner.disconnect();
    this.panners.clear();
    this.meters.clear();
    this.sounds.clear();
    this.master?.disconnect();
    this.master = undefined;
    this.compressor?.disconnect();
    this.compressor = undefined;
    this.position(null);
  }
}
