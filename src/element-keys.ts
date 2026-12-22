// Saved appearance keys use the original .shupu array format. Part views replace
// absolute ticks with [measure id, offset] strings and boundary numbers with ids.
export type KeyFields = (string | number | null)[];
export function keyFields(key: string): KeyFields | undefined {
  try {
    const fields = JSON.parse(key);
    if (Array.isArray(fields) && typeof fields[0] === 'string') return fields;
  } catch { /* Stale external appearance data must not break a structural edit. */ }
}
export function isNoteFragment(kind: unknown) {
  return kind === 'pitch' || kind === 'extension' || kind === 'generated-tie' || kind === 'rhythm-detail';
}
export function isNoteAttachment(kind: unknown) {
  return kind === 'mark' || kind === 'custom-symbol' || kind === 'lyric-hyphen' ||
    kind === 'grace' || kind === 'grace-line' || kind === 'grace-attach';
}
export function hasTimeSlot(parts: KeyFields) {
  return isNoteFragment(parts[0]) || parts[0] === 'divisi-brace' || parts[0] === 'lane-name' && parts[3] !== 'name';
}
export function boundarySlot(kind: unknown) {
  return kind === 'staff-guide' ? 1 : kind === 'staff-bracket' ? 2 : undefined;
}
export function mapAppearanceKey<T extends string | number, U extends string | number>(key: string,
  time: (value: T) => string | number | undefined, bar: (value: U) => string | number | undefined) {
  const parts = keyFields(key);
  if (!parts) return;
  const boundary = boundarySlot(parts[0]);
  if (hasTimeSlot(parts)) {
    const next = time(parts[2] as T);
    if (next === undefined) return;
    parts[2] = next;
  } else if (boundary !== undefined) {
    const next = bar(parts[boundary] as U);
    if (next === undefined || next === -1) return;
    parts[boundary] = next;
  } else return key;
  return JSON.stringify(parts);
}
export function syntheticRestLane(parts: KeyFields) {
  if (isNoteFragment(parts[0]) && typeof parts[1] === 'string')
    return /^rest:(.+):\d+(?:\.\d+)?$/.exec(parts[1])?.[1];
}
