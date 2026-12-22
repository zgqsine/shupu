import { graphemes } from './lyric-input.js';

// Keep keyboard input, IME and clipboard in the native input. A rich single-line
// preview has different glyph advances, so measure both hits and selection there.
export function inlineSelection(input: HTMLInputElement, preview: HTMLElement) {
  let drag: { pointer: number; anchor: number } | undefined;
  let stops: number[] = [];
  const range = document.createRange();

  function position(index: number) {
    for (const span of preview.children) {
      const node = span.firstChild;
      if (!node) continue;
      const length = node.textContent?.length ?? 0;
      if (index <= length) {
        range.setStart(node, index);
        range.collapse(true);
        return range.getBoundingClientRect().left;
      }
      index -= length;
    }
    return preview.getBoundingClientRect().right;
  }

  function hit(x: number) {
    let lo = 0, hi = stops.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (x < (position(stops[mid]) + position(stops[mid + 1])) / 2) hi = mid;
      else lo = mid + 1;
    }
    return stops[lo];
  }

  function paint() {
    if (preview.hidden) return;
    const a = input.selectionStart ?? 0, b = input.selectionEnd ?? a;
    const left = position(a), right = position(b);
    preview.style.setProperty('--text-left', (Math.min(left, right) - preview.getBoundingClientRect().left) + 'px');
    preview.style.setProperty('--text-width', Math.abs(right - left) + 'px');
    preview.classList.toggle('has-range', a !== b);
  }

  function select(anchor: number, end: number) {
    input.setSelectionRange(Math.min(anchor, end), Math.max(anchor, end), end < anchor ? 'backward' : 'forward');
    paint();
  }
  input.addEventListener('pointerdown', e => {
    if (preview.hidden || e.button !== 0 || !e.isPrimary) return;
    e.preventDefault();
    input.focus({ preventScroll: true });
    const at = hit(e.clientX);
    const anchor = e.shiftKey ? (input.selectionDirection === 'backward' ? input.selectionEnd : input.selectionStart) ?? at : at;
    drag = { pointer: e.pointerId, anchor };
    input.setPointerCapture(e.pointerId);
    select(anchor, at);
  });
  input.addEventListener('pointermove', e => {
    if (drag?.pointer === e.pointerId && !preview.hidden) select(drag.anchor, hit(e.clientX));
  });
  input.addEventListener('lostpointercapture', () => { drag = undefined; });
  input.addEventListener('dblclick', e => {
    if (preview.hidden) return;
    const at = hit(e.clientX);
    const word = Array.from(new Intl.Segmenter(undefined, { granularity: 'word' }).segment(input.value))
      .find(segment => segment.index + segment.segment.length > at);
    if (word) select(word.index, word.index + word.segment.length);
    else input.select();
  });
  for (const type of ['selectionchange', 'select', 'keyup', 'focus']) input.addEventListener(type, paint);
  return () => {
    stops = [0];
    for (const part of graphemes(input.value)) stops.push(stops.at(-1)! + part.length);
    paint();
  };
}
