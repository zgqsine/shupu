import type { ElementSelection } from './elements.js';

// Static capabilities describe the default. Decisions requiring a particular
// note, boundary or editing mode are resolved against the active score.
type Policy = {
  label: string;
  copy: 'content' | 'appearance' | 'signature' | 'header';
  anchor: 'note' | 'beat' | 'page' | 'boundary' | 'range' | 'system' | 'object';
  deletion: 'remove' | 'hide' | 'reset' | 'guarded' | 'none';
  position: 'free' | 'vertical' | 'fixed' | 'boundary' | 'signature';
  layout: boolean;
  playback: 'none' | 'switch' | 'conditional' | 'tempo-line';
};

function rule(label: string, anchor: Policy['anchor'], copy: Policy['copy'], deletion: Policy['deletion'],
    position: Policy['position'], layout: boolean, playback: Policy['playback']): Policy {
  return { label, anchor, copy, deletion, position, layout, playback };
}
export const elementPolicy: Record<ElementSelection['kind'], Policy> = {
  pitch: rule('音符与休止', 'note', 'content', 'reset', 'free', false, 'none'),
  extension: rule('增时线', 'note', 'content', 'reset', 'free', false, 'none'),
  'rhythm-detail': rule('节奏细节', 'note', 'content', 'reset', 'free', true, 'none'),
  tuplet: rule('多连音', 'range', 'content', 'guarded', 'free', true, 'none'),
  grace: rule('倚音', 'note', 'content', 'remove', 'free', false, 'conditional'),
  'grace-line': rule('倚音连线', 'range', 'content', 'remove', 'fixed', true, 'conditional'),
  'grace-attach': rule('倚音与主音连接线', 'range', 'appearance', 'hide', 'free', true, 'none'),
  'lyric-hyphen': rule('歌词连词符', 'note', 'content', 'remove', 'free', false, 'none'),
  span: rule('线性记号', 'range', 'content', 'remove', 'free', true, 'conditional'),
  'generated-tie': rule('同音线', 'range', 'content', 'remove', 'free', true, 'none'),
  mark: rule('音符记号', 'note', 'content', 'remove', 'free', true, 'conditional'),
  'time-mark': rule('拍位记号', 'beat', 'content', 'remove', 'free', true, 'conditional'),
  'custom-symbol': rule('自定义符号', 'note', 'content', 'remove', 'free', true, 'none'),
  'chord-symbol': rule('和弦代号', 'beat', 'content', 'remove', 'free', true, 'none'),
  'tempo-mark': rule('速度记号', 'beat', 'content', 'remove', 'free', true, 'switch'),
  'tempo-line': rule('速度线', 'range', 'content', 'remove', 'free', true, 'tempo-line'),
  route: rule('跳转与尾声', 'boundary', 'content', 'remove', 'free', true, 'switch'),
  barline: rule('小节线', 'boundary', 'content', 'reset', 'boundary', true, 'conditional'),
  'bar-fermata': rule('小节线延长记号', 'boundary', 'content', 'remove', 'free', true, 'switch'),
  break: rule('换行与换页', 'boundary', 'content', 'remove', 'free', false, 'none'),
  ending: rule('房子', 'range', 'content', 'remove', 'free', true, 'switch'),
  'layout-gap': rule('间距符', 'range', 'content', 'remove', 'fixed', true, 'none'),
  'page-object': rule('页面对象', 'object', 'content', 'remove', 'free', true, 'none'),
  folio: rule('页码', 'page', 'appearance', 'hide', 'free', false, 'none'),
  'measure-number': rule('小节号', 'boundary', 'appearance', 'hide', 'free', true, 'none'),
  'lane-name': rule('声部名', 'system', 'appearance', 'hide', 'free', true, 'none'),
  'divisi-brace': rule('临时声部括号', 'system', 'appearance', 'hide', 'free', true, 'none'),
  'staff-bracket': rule('连谱号', 'system', 'appearance', 'remove', 'free', true, 'none'),
  'staff-guide': rule('连谱线', 'system', 'appearance', 'hide', 'free', true, 'none'),
  signature: rule('调拍记号', 'boundary', 'signature', 'guarded', 'signature', true, 'none'),
  header: rule('标题区', 'page', 'header', 'guarded', 'free', true, 'none')
};
const beam = rule('减时线', 'note', 'appearance', 'none', 'vertical', false, 'none');
export function policyFor(pick: ElementSelection): Policy {
  return pick.kind === 'rhythm-detail' && pick.field === 'beam' ? beam : elementPolicy[pick.kind];
}
export const usesLayout = (pick: ElementSelection) => policyFor(pick).layout;
export const copyPolicy = (pick: ElementSelection) => policyFor(pick).copy;
export function canCutElement(pick: ElementSelection) {
  const policy = policyFor(pick);
  return policy.copy === 'content' && policy.deletion !== 'none';
}
export function canDeleteElement(pick: ElementSelection, redundant: (pick: Extract<ElementSelection, {kind:'signature'}>) => boolean) {
  if (pick.kind === 'signature') return redundant(pick);
  if (pick.kind === 'header') return pick.field !== 'title' && pick.field !== 'tempo';
  return policyFor(pick).deletion !== 'none';
}
