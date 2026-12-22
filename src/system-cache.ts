import { isNoteAttachment, keyFields } from './element-keys.js';
import { measureAt } from './score.js';
import type { Score } from './score.js';
import type { notation, Token } from './notation.js';

// Keep only the last completed plain view. A draw callback would retain the
// entire previous score, all its layout maps and the preceding cache.
type Row = {
  context: string; count: number; overflow: boolean; overfull: boolean;
  height: number; weight: number; warnings: Set<string>;
  top: number; extra: number; guides: string; svg: string;
};
export class SystemCache {
  private global = '';
  private bars: string[] = [];
  private intervals: string[][] = [];
  private rows = new Map<number, Row>();
  reused = 0;

  begin(score: Score, prepared: ReturnType<typeof notation>, byMeasure: Map<number, Token[]>, dependencies: unknown[]) {
    const { notes, pageObjects, linkedParts, timeMarks, appearance, ...settings } = score;
    const localLooks = new Map<string, unknown[]>();
    const otherLooks = Object.entries(appearance ?? {}).filter(([key, style]) => {
      const fields = keyFields(key);
      if (!fields || !isNoteAttachment(fields[0]) || fields[2] === 'lyric-extension' || typeof fields[1] !== 'string') return true;
      const list = localLooks.get(fields[1]) ?? [];
      list.push([key, style]);
      localLooks.set(fields[1], list);
      return false;
    });
    // Mark both ends and every intervening system. Use references to one
    // serialized value so a long line does not multiply its payload.
    const { measures } = prepared;
    const intervals = measures.map((): string[] => []);
    function include(from: number, to: number, value: unknown) {
      const first = measureAt(measures, from)?.index ?? measures.length - 1;
      const key = JSON.stringify(value);
      for (let i = first; i < measures.length && measures[i].start <= to; i++) intervals[i].push(key);
    }
    for (const mark of timeMarks ?? []) include(mark.at, mark.kind === 'symbol' ? mark.end ?? mark.at : mark.at, mark);
    for (const link of prepared.links) {
      include(Math.min(link.from.at, link.fromAt ?? Infinity), Math.max(link.to.at, link.toAt ?? -Infinity), link);
    }
    // Page media is drawn anew. Beat-attached media rows are never reused.
    const global = JSON.stringify([settings, pageObjects?.map(({image, ...geometry}) => geometry),
      dependencies, otherLooks, [...prepared.accidentals.graces.values()]]);
    const bars = prepared.measures.map(({index}) => {
      const tokens = byMeasure.get(index) ?? [];
      return JSON.stringify([tokens.map(t => t.note), tokens.map(t => prepared.accidentals.signs.get(t)),
        localLooks.size ? tokens.flatMap(t => localLooks.get(t.note.id) ?? []) : []]);
    });
    const previous = this.global === global ? this.rows : undefined;
    const rows = new Map<number, Row>();
    let reused = 0;
    return {
      find: (first: number, context: string) => {
        const row = previous?.get(first);
        if (!row || row.context !== context) return;
        // The first rejected measure may now fit on this system.
        for (let i = first; i <= first + row.count && i < bars.length; i++) {
          if (bars[i] !== this.bars[i]) return;
          const old = this.intervals[i];
          if (old.length !== intervals[i].length || old.some((key,j) => key !== intervals[i][j])) return;
        }
        return row;
      },
      keep: (first: number, row: Row) => {
        if (row === previous?.get(first)) reused++;
        rows.set(first, row);
      },
      finish: () => {
        this.global = global;
        this.bars = bars;
        this.intervals = intervals;
        this.rows = rows;
        this.reused = reused;
      }
    };
  }
}
