export interface EntryMode {
  input: boolean;
  repitch: boolean;
  repitchIndex: number;
  repitchSegment: boolean;
  repitchFinished: boolean;
  chord: boolean;
}

// Retain a mode snapshot only for a transition. Undoing an ordinary edit
// should not force a user back into an input mode they have since left.
export function changedEntry(before: EntryMode, after: EntryMode) {
  return (Object.keys(before) as (keyof EntryMode)[]).some(key => before[key] !== after[key])
    ? before : undefined;
}

// Only the next undo/redo needs the rendered page cache. Score data remains
// available for deeper history even after discarding the cached pages.
export function pushHistory<T extends { pages?: unknown }>(stack: T[], item: NoInfer<T>, invalidate?: T[]) {
  const prior = stack.at(-1);
  if (prior) delete prior.pages;
  stack.push(item);
  if (stack.length > 100) stack.shift();
  if (invalidate) invalidate.length = 0;
}
