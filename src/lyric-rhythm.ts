/** Relative subdivisions of a single sung note. Offsets are in score units. */
export interface LyricRhythm {
  weights: number[];
  center?: boolean;
  hidden?: boolean;
  gap?: number;
  shifts?: number[];
}
const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
export function lyricUnits(text: string) {
  const units: string[] = [];
  let prefix = '';
  for (const {segment} of segmenter.segment(text)) {
    if (/^[\p{P}\s]/u.test(segment)) {
      if (!units.length || /^[\p{Ps}\p{Pi}“‘]/u.test(segment)) prefix += segment;
      else units[units.length-1] += segment;
    } else { units.push(prefix + segment); prefix = ''; }
  }
  if (units.length) units[units.length-1] += prefix;
  return units;
}
export function validRhythm(value: unknown): value is LyricRhythm {
  if (!value || typeof value !== 'object') return false;
  const r = value as LyricRhythm;
  return Array.isArray(r.weights) && r.weights.length >= 2 && r.weights.length <= 300 &&
    r.weights.every(n => Number.isInteger(n) && n > 0 && n <= 1024) &&
    [r.center, r.hidden].every(v => v === undefined || typeof v === 'boolean') &&
    (r.gap === undefined || Number.isFinite(r.gap) && r.gap >= 0 && r.gap <= 60) &&
    (r.shifts === undefined || Array.isArray(r.shifts) && r.shifts.length === r.weights.length &&
      r.shifts.every(n => Number.isFinite(n) && Math.abs(n) <= 100));
}
export function fitsRhythm(text: string, r?: LyricRhythm) {
  return validRhythm(r) && lyricUnits(text).length === r.weights.length;
}
export function subdivision(weights: number[]) {
  const total = weights.reduce((a,b) => a+b, 0);
  const equal = weights.every(w => w === weights[0]);
  const tuplet = equal && !Number.isInteger(Math.log2(weights.length));
  const parts = weights.map(w => {
    const ratio = total / w;
    const dotted = !Number.isInteger(Math.log2(ratio));
    const depth = tuplet ? Math.floor(Math.log2(ratio)) : Math.log2(ratio * (dotted ? 1.5 : 1));
    return { depth, dotted: !tuplet && dotted };
  });
  if (parts.some(p => !Number.isInteger(p.depth) || p.depth < 1 || p.depth > 6))
    return { parts: weights.map(() => ({ depth: 0, dotted: false })), label: weights.join(':') };
  return { parts, label: tuplet ? String(weights.length) : '' };
}
