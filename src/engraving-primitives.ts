export function curlyBrace(x: number, top: number, middle: number, bottom: number, direction: number, weight: number) {
  const xAt = (offset: number) => x + offset * direction;
  const upper = middle - top, lower = bottom - middle;
  const body = Math.min(4, weight * 2);
  const tip = Math.min(2, weight * .85);
  const cusp = Math.min(2.5, weight * 1.1);
  return `M${xAt(5)} ${top}` +
    `C${xAt(-4.8)} ${top + upper * .22} ${xAt(1.2)} ${top + upper * .42} ${xAt(-.8)} ${top + upper * .64}` +
    `C${xAt(-1.1)} ${top + upper * .79} ${xAt(-1.8)} ${middle - upper * .05} ${xAt(-5)} ${middle}` +
    `C${xAt(-1.8)} ${middle + lower * .05} ${xAt(-1.1)} ${bottom - lower * .79} ${xAt(-.8)} ${bottom - lower * .64}` +
    `C${xAt(1.2)} ${bottom - lower * .42} ${xAt(-4.8)} ${bottom - lower * .22} ${xAt(5)} ${bottom}` +
    `L${xAt(5)} ${bottom - tip}` +
    `C${xAt(-4.8 + body)} ${bottom - lower * .22} ${xAt(1.2 + body)} ${bottom - lower * .42} ${xAt(-.8 + cusp)} ${bottom - lower * .64}` +
    `C${xAt(-1.1 + cusp)} ${bottom - lower * .79} ${xAt(-1.8 + cusp)} ${middle + lower * .05} ${xAt(-5 + cusp)} ${middle}` +
    `C${xAt(-1.8 + cusp)} ${middle - upper * .05} ${xAt(-1.1 + cusp)} ${top + upper * .79} ${xAt(-.8 + cusp)} ${top + upper * .64}` +
    `C${xAt(1.2 + body)} ${top + upper * .42} ${xAt(-4.8 + body)} ${top + upper * .22} ${xAt(5)} ${top + tip}Z`;
}


// The outer bracket clears the highest enclosed item, including inner tuplets.
export function tupletBridge(x1:number,x2:number,top:number,halfLabel:number) {
  const mid=(x1+x2)/2;
  const half = Math.min((x2 - x1) / 2, halfLabel + 2);
  const rise = Math.min(5, (x2 - x1) * .10);
  const bridge = (side: number) => `M${side < 0 ? x1 : x2} ${top} Q${mid + side * (x2 - x1) * .26} ${top - rise} ${mid + side * half} ${top - rise}`;
  const shape = bridge(-1) + ' ' + bridge(1);
  return {shape,mid,rise};
}
