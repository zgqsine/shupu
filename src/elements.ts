import type { GraceSide, OrnamentKind, Score } from './score.js';
import { laneNameFormat, measureTable, systemBrackets } from './score.js';
import type { Token } from './notation.js';

export type ElementSelection =
  | { kind: 'page-object'; id: string }
  | { kind: 'layout-gap'; id: string }
  | { kind: 'rhythm-detail'; id: string; at: number; field: 'dot' | 'beam'; side?: GraceSide; note?: string }
  | { kind: 'lyric-hyphen'; part?:'prefix'|'open'|'close'; id: string; verse: number }
  | { kind: 'grace-attach'; id: string; side: GraceSide }
  | { kind: 'folio'; index: number }
  | { kind: 'barline'; index: number }
  | { kind: 'bar-fermata'; index: number }
  | { kind: 'break'; index: number }
  | { kind: 'ending'; index: number }
  | { kind: 'span'; index: number }
  | { kind: 'signature'; index: number; field: 'key' | 'meter'; header?: true }
  | { kind: 'measure-number'; index: number }
  | { kind: 'staff-bracket'; id: string; first: number; last: number }
  | { kind: 'tempo-mark'; id: string }
  | { kind: 'tempo-line'; id: string }
  | { kind: 'chord-symbol'; id: string }
  | { kind: 'time-mark'; id: string }
  | { kind: 'custom-symbol'; id: string; note: string }
  | { kind: 'route'; id: string; index: number }
  | { kind: 'tuplet'; id: string }
  | { kind: 'grace'; id: string; side: GraceSide; note: string; index: number }
  | { kind: 'grace-line'; id: string; side: GraceSide; link: string }
  | { kind: 'generated-tie'; id: string; at: number; pitch: number }
  | { kind: 'header'; field: 'title' | 'subtitle' | 'credit' | 'lyricist' | 'arranger' | 'composer' | 'copyright' | 'tempo' }
  | { kind: 'staff-guide'; index: number }
  | { kind: 'lane-name'; lane: string; at: number; field: 'name' | 'shortName' }
  | { kind: 'divisi-brace'; lane: string; at: number; side: 'start' | 'end' }
  | { kind: 'pitch'; id: string; at: number; index: number }
  | { kind: 'extension'; id: string; at: number }
  | { kind: 'mark'; id: string; field: 'lyric' | 'lyric-extension' | 'dynamic' | 'text' | 'interNoteText' | 'rehearsal' | 'staccato' | 'accent' | 'fermata' | 'tenuto' | 'breath' | 'accidental' | 'ornament'; pitch?: number; verse?: number; extension?: number; ornament?: OrnamentKind };

export function appearanceKey(element: ElementSelection) {
  if (element.kind === 'rhythm-detail') return JSON.stringify([element.kind, element.id, element.at, element.field, ...(element.side ? [element.side, element.note] : [])]);
  if (element.kind === 'lyric-hyphen') return JSON.stringify([element.kind, element.id, element.verse,...element.part?[element.part]:[]]);
  if (element.kind === 'grace-attach') return JSON.stringify([element.kind, element.id, element.side]);
  if (element.kind === 'header') return JSON.stringify(['header', element.field]);
  if (element.kind === 'signature') return JSON.stringify([element.kind, element.index, element.field, ...(element.header ? ['header'] : [])]);
  if (element.kind === 'staff-bracket') return JSON.stringify([element.kind, element.id, element.first]);
  if (element.kind === 'tempo-mark' || element.kind === 'tempo-line' || element.kind === 'tuplet' ||
    element.kind === 'chord-symbol' || element.kind === 'time-mark' || element.kind === 'route' ||
    element.kind === 'page-object' || element.kind === 'layout-gap') return JSON.stringify([element.kind, element.id]);
  if (element.kind === 'custom-symbol') return JSON.stringify([element.kind, element.note, element.id]);
  if (element.kind === 'grace') return JSON.stringify([element.kind, element.id, element.side, element.note, element.index]);
  if (element.kind === 'grace-line') return JSON.stringify([element.kind, element.id, element.side, element.link]);
  if (element.kind === 'lane-name') return JSON.stringify([element.kind, element.lane, element.at, element.field]);
  if (element.kind === 'divisi-brace') return JSON.stringify([element.kind, element.lane, element.at, element.side]);
  if (element.kind === 'pitch') return JSON.stringify(['pitch', element.id, element.at, element.index]);
  if (element.kind === 'extension') return JSON.stringify([element.kind, element.id, element.at]);
  if (element.kind === 'generated-tie') return JSON.stringify([element.kind, element.id, element.at, element.pitch]);
  if (element.kind === 'mark') return JSON.stringify(['mark', element.id, element.field, element.pitch, element.verse,
    ...(element.extension === undefined ? [] : [element.extension]), ...(element.ornament ? [element.ornament] : [])]);
  return JSON.stringify([element.kind, element.index]);
}

export function appearanceOf(score: Score, element: ElementSelection) {
  switch (element.kind) {
    case 'page-object': {
      const item = score.pageObjects?.find(object => object.id === element.id);
      const look = score.appearance?.[appearanceKey(element)];
      return item ? { ...look, color:item.textColor, visible: item.visible ?? look?.visible, layout: item.layout,
        placement: { x: item.x, y: item.y } } : look;
    }
    case 'measure-number': return score.measures[element.index]?.numberAppearance;
    case 'staff-bracket': return systemBrackets(score, element.first, element.last).items.find(item => item.id === element.id)?.appearance;
    case 'tempo-mark': return score.tempoMarks?.find(mark => mark.id === element.id)?.appearance;
    case 'tempo-line': return score.tempoLines?.find(line => line.id === element.id)?.appearance;
    case 'time-mark': return score.timeMarks?.find(mark => mark.id === element.id)?.appearance;
    case 'lane-name': {
      const lane = score.lanes.find(row => row.id === element.lane);
      if (!lane) return undefined;
      const bar = element.field === 'shortName' ? measureTable(score).find(item => item.start === element.at) : undefined;
      const local = score.appearance?.[appearanceKey(element)];
      // Old scores stored local offsets without an explicit independent flag.
      const independentPosition=local?.independentPosition??!!local?.placement;
      const shared=(element.field==='name'?lane.fullPlacement:lane.shortPlacement)??lane.sharedNamePlacement;
      const label=lane.groupLabel??lane;
      const hidden=element.field==='name'?label.hideName:label.hideShortName;
      return { ...local, ...(hidden?{visible:false,layout:false}:{}),independentPosition,
        placement: independentPosition?local?.placement:shared,
        text: laneNameFormat(lane, element.field, bar) };
    }
    case 'signature': {
      const measure = score.measures[element.index];
      const appearance = measure?.[element.field === 'key' ? 'keyAppearance' : 'meterAppearance'];
      return element.header ? score.appearance?.[appearanceKey(element)] ??
        { ...appearance, ...score.appearance?.[JSON.stringify(['signature', 0, element.field])] } : appearance;
    }
    case 'barline': return score.boundaries?.[element.index]?.appearance;
    case 'bar-fermata': return score.boundaries?.[element.index]?.fermataAppearance;
    case 'break': return score.boundaries?.[element.index]?.breakAppearance;
    case 'ending': return score.endings?.[element.index]?.appearance;
    case 'span': return score.spans[element.index]?.appearance;
    default: return score.appearance?.[appearanceKey(element)];
  }
}

export const rhythmPick = (token: Token, at: number): Extract<ElementSelection, { kind: 'pitch' | 'extension' }> =>
  at === token.at ? { kind: 'pitch', id: token.note.id, at, index: 0 } : { kind: 'extension', id: token.note.id, at };
export type RhythmDetailPick = Extract<ElementSelection, { kind: 'rhythm-detail' }>;
export const rhythmDetailPick = (token: Token, field: RhythmDetailPick['field'], side?: GraceSide, note?: string): RhythmDetailPick =>
  ({ kind: 'rhythm-detail', id: token.note.id, at: side ? token.note.at : token.at, field, ...(side ? { side, note } : {}) });
