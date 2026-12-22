import { commandEnabled, commandStates, type Command } from './command-state.js';
export type { Command } from './command-state.js';
import { readSelection } from './selection-context.js';

import {mountDocks} from './docks.js';
export type Panel = 'palette' | 'layout' | 'properties';
type WindowBounds = { x: number; y: number; width: number; height: number; fixedHeight?: boolean };

import { RHYTHM_TEMPO, TEMPO_GLYPHS, TEMPO_PRESETS } from './tempo.js';
import { ORNAMENT_KINDS, ORNAMENT_LABELS } from './score.js';
import { featureMatch } from './search-terms.js';
import { onSettingsReload } from './settings-registry.js';
import { arcGeometry } from './notation.js';
import { ornamentVector, ornamentOutlines } from './ornament-outlines.js';

export function noteLineIcon(kind: string) {
  const long=kind!=='tie'&&kind!=='syllable';
  const digits=(long?'123':kind==='tie'?'11':'12').split('').map((digit,i)=>
    `<text x="${7+i*(long?11:14)}" y="22" text-anchor="middle">${digit}</text>`).join('');
  const arc = kind === 'slur' ? arcGeometry([7, 9], [29, 9], false, 4).path :
    long ? (kind === 'phrase' ? 'M4 8Q18 2 32 8' : 'M7 9Q18 -1 29 9') : 'M7 9Q14 2 21 9';
  return `<svg viewBox="0 0 ${long?36:28} 28" aria-hidden="true" focusable="false">${digits}<path class="tool-stroke" d="${arc}${kind==='bow'?'M15 5V1h6v4':''}"/></svg>`;
}
function staffIcon(command:string){
  const d=command.endsWith('brace')?'M21 1C11 4 21 11 12 14C21 17 11 24 21 27C14 23 24 17 15 14C24 11 14 5 21 1Z':
    command.endsWith('square')?'M21 3H13V25H21V23H15V5H21Z':
    'M10 5Q17 5 21 0Q20 4 14 6V22Q20 24 21 28Q17 23 10 23ZM16 6H17V22H16Z';
  return `<svg viewBox="0 0 32 28" width="32" height="24" aria-hidden="true"><path fill="currentColor" d="${d}"/></svg>`;
}

type ToolbarName = 'notation' | 'playback';
type ToolbarLayout = { order: string[]; hidden: string[] };

export function mountToolbarDisplay() {
  const storageKey = 'shupu-toolbar-layout-v1';
  const byId = (id: string) => document.getElementById(id)!;
  const trigger = byId('toolbar-display');
  const panel = byId('toolbar-display-panel');
  const list = byId('toolbar-display-list');
  const hosts = { notation: byId('notation-toolbar-items'), playback: byId('playback-toolbar-items') };
  const tabs = [...panel.querySelectorAll<HTMLButtonElement>('[data-toolbar-tab]')];
  const remove = byId('toolbar-remove-divider') as HTMLButtonElement;
  const up = byId('toolbar-move-up') as HTMLButtonElement;
  const down = byId('toolbar-move-down') as HTMLButtonElement;
  const divider = (key: string) => key.startsWith('divider:');
  const labels = { play: '播放／暂停', stop: '停止／回位' };
  const eye = (visible: boolean) => '<svg viewBox="0 0 24 24" aria-hidden="true">' +
    (visible ? '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="2.5"/>'
      : '<path d="M3 10c2 3 5 4.5 9 4.5s7-1.5 9-4.5M7 14l-2 3m7-2.5v4m5-4.5 2 3"/>') + '</svg>';

  function register(host: HTMLElement, groups: HTMLElement[][]) {
    const controls = new Map(groups.flat().map(control => [control.id, {
      control,
      defaultHidden: control.hasAttribute('data-toolbar-default-hidden'),
      label: labels[control.id as keyof typeof labels] ?? control.getAttribute('aria-label') ?? control.textContent!.trim()
    }]));
    const defaults = groups.flatMap((group, i) => [
      ...(i ? [`divider:default-${i}`] : []), ...group.map(control => control.id)
    ]);
    const hiddenByDefault = [...controls].filter(([, item]) => item.defaultHidden).map(([key]) => key);
    return { host, controls, defaults, hiddenByDefault };
  }

  const toolbars = {
    notation: register(hosts.notation, [...hosts.notation.children].map(group =>
      [...group.children].flatMap(child => child.id === 'values' ? [...child.children] : [child]) as HTMLElement[])),
    playback: register(hosts.playback, [[...hosts.playback.children] as HTMLElement[]])
  };
  let saved: Partial<Record<ToolbarName, ToolbarLayout>> | undefined;
  try { saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null'); } catch { /* Use defaults. */ }

  function restore(name: ToolbarName): ToolbarLayout {
    const { controls, defaults, hiddenByDefault } = toolbars[name];
    const stored = saved?.[name];
    if (!Array.isArray(stored?.order)) return { order: [...defaults], hidden: [...hiddenByDefault] };
    const order = new Set<string>();
    for (const key of stored.order.slice(0, 200)) {
      if (typeof key === 'string' && (controls.has(key) || /^divider:[a-z0-9-]+$/i.test(key))) order.add(key);
    }
    const hidden = new Set(Array.isArray(stored.hidden) ? stored.hidden.filter(key => controls.has(key)) : []);
    for (const key of hiddenByDefault) if (!order.has(key)) hidden.add(key);
    const merged = [...order];
    if (name === 'notation') {
      const performance = performanceSymbols.map(symbol => 'toolbar-' + symbol.command);
      const previousTail = merged.slice(merged.lastIndexOf('divider:default-6'));
      const afterUndo = previousTail.slice(3).filter(key => key !== 'divider:default-7');
      if (previousTail[0] === 'divider:default-6' && previousTail[1] === 'undo' && previousTail[2] === 'redo' &&
          (!afterUndo.length || afterUndo.join('|') === performance.join('|'))) {
        merged.splice(merged.length - previousTail.length, previousTail.length,
          'divider:default-6', ...performance, 'divider:default-7', 'undo', 'redo');
      }
    }
    for (const [index, key] of defaults.entries()) {
      if (!controls.has(key) || merged.includes(key)) continue;
      const next = defaults.slice(index + 1).find(candidate => merged.includes(candidate));
      if (next === undefined) merged.push(key);
      else merged.splice(merged.indexOf(next), 0, key);
    }
    return { order: merged, hidden: [...hidden] };
  }

  const layouts = { notation: restore('notation'), playback: restore('playback') };
  let current: ToolbarName = 'notation';
  let selected = layouts.notation.order[0];
  let nextDivider = 1;

  function apply(name: ToolbarName) {
    const { host, controls } = toolbars[name];
    const { order, hidden } = layouts[name];
    let afterVisibleControl = false;
    host.replaceChildren(...order.map((key, i) => {
      const item = controls.get(key);
      if (item) {
        item.control.hidden = hidden.includes(key);
        if (!item.control.hidden) afterVisibleControl = true;
        return item.control;
      }
      const separator = document.createElement('span');
      separator.className = 'toolbar-divider';
      separator.setAttribute('aria-hidden', 'true');
      separator.hidden = !afterVisibleControl || !order.slice(i + 1).some(key => controls.has(key) && !hidden.includes(key));
      if (!separator.hidden) afterVisibleControl = false;
      return separator;
    }));
    [...host.children].forEach((el,i)=>(el as HTMLElement).dataset.sequence=String(i));
    if(name==='notation'){document.getElementById('tool-overflow')?.replaceChildren();host.dispatchEvent(new Event('repacked'));}
  }

  function updateActions() {
    const index = layouts[current].order.indexOf(selected);
    remove.disabled = !divider(selected);
    up.disabled = index < 1;
    down.disabled = index < 0 || index >= layouts[current].order.length - 1;
  }

  function select(row: HTMLLIElement, key: string) {
    selected = key;
    list.querySelector('.is-selected')?.classList.remove('is-selected');
    row.classList.add('is-selected');
    updateActions();
  }

  function draw() {
    const { order, hidden } = layouts[current];
    list.replaceChildren(...order.map(key => {
      const item = toolbars[current].controls.get(key);
      const row = document.createElement('li');
      row.dataset.toolbarItem = key;
      row.classList.toggle('is-selected', key === selected);
      const choose = document.createElement('button');
      choose.type = 'button';
      choose.className = 'toolbar-display-item';
      choose.onclick = () => select(row, key);
      if (item) {
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'toolbar-display-eye';
        const renderEye = () => {
          const visible = !hidden.includes(key);
          const action = visible ? '隐藏' : '显示';
          toggle.title = action + item.label;
          toggle.setAttribute('aria-label', item.label + '在工具栏中显示');
          toggle.setAttribute('aria-pressed', String(visible));
          toggle.innerHTML = eye(visible);
          row.classList.toggle('is-hidden', !visible);
        };
        toggle.onclick = () => {
          select(row, key);
          const index = hidden.indexOf(key);
          if (index < 0) hidden.push(key);
          else hidden.splice(index, 1);
          renderEye();
          commit();
        };
        renderEye();
        const icon = document.createElement('span');
        icon.className = 'toolbar-display-icon';
        icon.classList.toggle('notation-tool', item.control.classList.contains('notation-tool'));
        icon.setAttribute('aria-hidden', 'true');
        const glyph = item.control.querySelector('svg');
        if (glyph) icon.append(glyph.cloneNode(true));
        else if (key === 'hear-one' || item.control.dataset.command) icon.textContent = item.control.textContent;
        choose.append(icon, item.label);
        row.append(toggle, choose);
      } else {
        choose.textContent = '分隔线';
        row.classList.add('is-divider');
        row.append(choose);
      }
      return row;
    }));
    updateActions();
  }

  function commit(redraw = false) {
    apply(current);
    try { localStorage.setItem(storageKey, JSON.stringify(layouts)); } catch { /* Keep this session's layout. */ }
    if (redraw) {
      const focused = document.activeElement;
      draw();
      const row = [...list.children].find(row => (row as HTMLElement).dataset.toolbarItem === selected);
      row?.scrollIntoView({ block: 'nearest' });
      if (focused instanceof HTMLButtonElement && focused.disabled) row?.querySelector('button')?.focus();
    }
  }

  function move(direction: number) {
    const { order } = layouts[current];
    const index = order.indexOf(selected);
    const next = index + direction;
    if (index < 0 || next < 0 || next >= order.length) return;
    [order[index], order[next]] = [order[next], order[index]];
    commit(true);
  }

  byId('toolbar-add-divider').onclick = () => {
    const { order } = layouts[current];
    if (order.length >= 100) return;
    const index = order.indexOf(selected);
    do { selected = `divider:custom-${nextDivider++}`; } while (order.includes(selected));
    order.splice(index + 1, 0, selected);
    commit(true);
  };
  remove.onclick = () => {
    if (!divider(selected)) return;
    const { order } = layouts[current];
    const index = order.indexOf(selected);
    order.splice(index, 1);
    selected = order[Math.min(index, order.length - 1)];
    commit(true);
  };
  up.onclick = () => move(-1);
  down.onclick = () => move(1);
  byId('toolbar-reset').onclick = () => {
    const { defaults, hiddenByDefault } = toolbars[current];
    layouts[current] = { order: [...defaults], hidden: [...hiddenByDefault] };
    selected = layouts[current].order[0];
    commit(true);
  };
  for (const tab of tabs) tab.onclick = () => {
    current = tab.dataset.toolbarTab as ToolbarName;
    selected = layouts[current].order[0];
    tabs.forEach(button => button.setAttribute('aria-pressed', String(button === tab)));
    list.scrollTop = 0;
    draw();
  };

  function position() {
    const anchor = trigger.getBoundingClientRect();
    const width = Math.min(340, innerWidth - 16);
    panel.style.left = `${Math.max(8, Math.min(anchor.left, innerWidth - width - 8))}px`;
    panel.style.top = `${anchor.bottom + 5}px`;
    panel.style.maxHeight = `${Math.max(0, innerHeight - anchor.bottom - 13)}px`;
  }
  panel.addEventListener('beforetoggle', event => {
    if ((event as ToggleEvent).newState === 'open') {
      position();
      draw();
    }
  });
  panel.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      panel.hidePopover();
      trigger.focus({ preventScroll: true });
    }
  });
  trigger.addEventListener('keydown', event => {
    if (event.key === 'Enter') event.stopPropagation();
  });
  window.addEventListener('resize', () => {
    if (panel.matches(':popover-open')) position();
  });
  onSettingsReload(ids=>{
    if(!ids.has('notation')&&!ids.has('playback'))return;
    saved=JSON.parse(localStorage.getItem(storageKey)??'null');
    for(const name of ['notation','playback'] as const)if(ids.has(name)){
      layouts[name]=restore(name);
      apply(name);
    }
    selected=layouts[current].order[0];
    if(!panel.hidden)draw();
  });
  apply('notation');
  apply('playback');
  // Move the live buttons into the overflow tray, keeping shortcuts, state and the saved order intact.
  const spill=document.createElement('div'),more=document.createElement('button');
  spill.popover='auto';spill.id='tool-overflow';more.popoverTargetElement=spill;
  more.textContent='•••';more.title='更多记谱工具';more.id='more-notation';more.hidden=true;
  trigger.before(more,spill);
  spill.onclick=e=>{if((e.target as Element).closest('button'))spill.hidePopover()};
  const host=hosts.notation;
  let frame=0;
  function fit(){
    frame=0;
    const order=[...host.children,...spill.children] as HTMLElement[];
    const sorted=order.sort((a,b)=>Number(a.dataset.sequence)-Number(b.dataset.sequence));
    if(spill.childElementCount)host.replaceChildren(...sorted);
    more.hidden=true;
    const shown=sorted.filter(el=>!el.hidden);
    const widths=new Map(shown.map(el=>{
      const css=getComputedStyle(el);
      return [el,el.offsetWidth+parseFloat(css.marginLeft)+parseFloat(css.marginRight)+1] as const;
    }));
    let space=host.clientWidth;
    let used=[...widths.values()].reduce((a,b)=>a+b,0);
    if(used<=space+1){spill.hidePopover();return}
    more.hidden=false;space=host.clientWidth;
    const divider=(el:HTMLElement)=>el.classList.contains('toolbar-divider');
    const priority=(el:HTMLElement)=>el.id==='toolbar-input'?5:el.dataset.toolChoice==='values'?4:el.id==='undo'?3:el.dataset.toolChoice==='dots'?2:1;
    const drop=new Set<HTMLElement>();
    const dividers=new Set<HTMLElement>();
    for(const el of shown.filter(el=>!divider(el)).reverse().sort((a,b)=>priority(a)-priority(b))){
      if(used<=space)break;
      drop.add(el);used-=widths.get(el)!;
      // Remove separators only when the whole adjacent group has moved away.
      let last:HTMLElement|undefined;
      for(const item of shown){
        if(drop.has(item))continue;
        if(divider(item)&&(!last||divider(last)))dividers.add(item);
        else last=item;
      }
      if(last&&divider(last))dividers.add(last);
      for(const d of dividers)if(!drop.has(d)){drop.add(d);used-=widths.get(d)!}
    }
    for (const el of shown) if(drop.has(el))spill.append(el);
    const b=more.getBoundingClientRect();
    spill.style.top=b.bottom+5+'px';spill.style.left=Math.max(6,b.right-336)+'px';
  }
  function schedule(){if(!frame)frame=requestAnimationFrame(fit)}
  new ResizeObserver(schedule).observe(host.parentElement!);
  new ResizeObserver(schedule).observe(hosts.playback);
  new MutationObserver(schedule).observe(document.body,{attributes:true,attributeFilter:['data-density']});
  new ResizeObserver(schedule).observe(byId('toolbar-input'));
  host.addEventListener('repacked',schedule);
  schedule();
}

export function mountResizablePanels() {
  const key = 'shupu-workspace-layout-v1';
  let settings: { sidebar?: number; windows: Record<string, WindowBounds> } = { windows: {} };
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? localStorage.getItem('choral-jianpu-workspace-layout-v1') ?? 'null');
    if (saved && typeof saved === 'object' && saved.windows && typeof saved.windows === 'object') settings = saved;
  } catch { /* Defaults are usable without local storage. */ }
  const save = () => {
    try { localStorage.setItem(key, JSON.stringify(settings)); } catch { /* Layout is still applied for this session. */ }
  };
  const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));
  const frame = () => ({ width: Math.max(1, innerWidth - 12), height: Math.max(1, innerHeight - 12) });
  const bounded = (bounds: WindowBounds) => {
    const space = frame();
    const width = clamp(bounds.width, Math.min(265, space.width), space.width);
    const height = clamp(bounds.height, Math.min(130, space.height), space.height);
    return { ...bounds, x: clamp(bounds.x, Math.min(width,96)-width, innerWidth-96), y: clamp(bounds.y, 0, innerHeight-36), width, height };
  };
  const apply = (dialog: HTMLDialogElement, bounds: WindowBounds) => {
    const fixedHeight = !dialog.hasAttribute('data-auto-height') || bounds.fixedHeight === true;
    if (dialog.hasAttribute('data-auto-height')) dialog.toggleAttribute('data-fixed-height', fixedHeight);
    Object.assign(dialog.style, { left: bounds.x + 'px', top: bounds.y + 'px', width: bounds.width + 'px',
      height: fixedHeight ? bounds.height + 'px' : '' });
    dialog.classList.add('arranged-dialog');
  };
  const directions = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'];
  const dialogs = Array.from(document.querySelectorAll('dialog'));
  const windowKey = (dialog: HTMLDialogElement) => dialog.id === 'setup' ? 'setup-v2' :
    dialog.id === 'clipboard-history' ? 'clipboard-panel' : dialog.id;
  function clearBounds(d:HTMLDialogElement){
    d.classList.remove('arranged-dialog');
    d.removeAttribute('data-fixed-height');
    for(const prop of ['width','height','top','left'])d.style.removeProperty(prop);
  }
  onSettingsReload(ids=>{
    if(!ids.has('windows'))return;
    settings=JSON.parse(localStorage.getItem(key)??localStorage.getItem('choral-jianpu-workspace-layout-v1')??'null')??{windows:{}};
    for(const d of document.querySelectorAll<HTMLDialogElement>('dialog.resizable-dialog')){
      if(d.classList.contains('arranged-dialog'))clearBounds(d);
      restore(d);
    }
  });
  let elevation=100;
  function prepareDialog(dialog:HTMLDialogElement) {
    if(dialog.classList.contains('resizable-dialog'))return;
    // Browsers, document readers and docked workspaces need a stable viewport.
    // Short forms should keep fitting their contents even after a move or width change.
    if (!dialog.matches('#manual,#guide,#format-dialog,#preferences-dialog,#inspiration-browser,#shortcut-settings,#navigation-dialog,#clipboard-history,#parts-dialog'))
      dialog.setAttribute('data-auto-height','');
    const raise=()=>{if(!dialog.matches(':modal'))dialog.style.zIndex=String(++elevation)};
    dialog.addEventListener('pointerdown',raise,true);
    dialog.addEventListener('focusin',raise);
    dialog.addEventListener('keydown',e=>{
      if(e.key==='Escape'&&!e.defaultPrevented&&!e.isComposing&&!dialog.matches(':modal')){
        e.stopPropagation();e.preventDefault();dialog.close('cancel');
      }
    });
    const content = Array.from(dialog.children);
    const form = content.length === 1 && content[0] instanceof HTMLFormElement ? content[0] : undefined;
    const layout = form ?? document.createElement('div');
    const title = (form ?? dialog).querySelector<HTMLElement>(':scope > .measure-dialog-heading, :scope > .mix-heading, :scope > [data-dialog-heading], :scope > h2');
    const heading = document.createElement('header');
    heading.className = 'dialog-header dialog-drag';
    heading.addEventListener('contextmenu',event=>{
      if((event.target as Element).closest('input,select,textarea,button')||dialog.classList.contains('docked'))return;
      event.preventDefault();
      const menu=document.createElement('div');
      menu.className='reset-menu';menu.popover='auto';
      const reset=document.createElement('button');
      reset.type='button';reset.textContent='恢复此窗口默认位置与大小';
      reset.onclick=()=>{
        menu.hidePopover();delete settings.windows[windowKey(dialog)];save();clearBounds(dialog);
      };
      menu.append(reset);dialog.append(menu);
      menu.style.left=Math.max(4,Math.min(event.clientX,innerWidth-228))+'px';
      menu.style.top=Math.max(4,Math.min(event.clientY,innerHeight-52))+'px';
      menu.addEventListener('toggle',()=>{if(!menu.matches(':popover-open'))menu.remove();});
      dialog.addEventListener('close',()=>menu.remove(),{once:true});
      menu.showPopover();
    });
    if (title) {
      heading.append(title);
      const label = title.matches('h2') ? title : title.querySelector('h2, strong');
      if (label && !dialog.hasAttribute('aria-labelledby')) {
        if (!label.id) label.id = dialog.id + '-dialog-title';
        dialog.setAttribute('aria-labelledby', label.id);
      }
    }
    const close = title?.matches('.mix-heading') ? title.querySelector('button')! : document.createElement('button');
    close.type = 'button';
    close.classList.add('dialog-close');
    close.setAttribute('aria-label', '关闭弹窗');
    close.title = '关闭';
    close.textContent = '×';
    close.onclick = () => dialog.close('cancel');
    if (!title?.matches('.mix-heading')) heading.append(close);
    const body = document.createElement('div');
    body.className = 'dialog-scroll';
    const source = form ?? dialog;
    const tail = source.lastElementChild;
    const actions = tail?.matches('.buttons, button') ? document.createElement('div') : null;
    if (actions && tail) {
      actions.className = 'dialog-actions';
      actions.append(tail);
    }
    body.append(...source.childNodes);
    layout.classList.add('dialog-frame');
    layout.append(heading, body);
    if (actions) layout.append(actions);
    if (!form) dialog.append(layout);
    dialog.classList.add('resizable-dialog');
    for (const direction of directions) {
      const handle = document.createElement('div');
      handle.className = 'dialog-edge edge-' + direction;
      handle.dataset.edge = direction;
      handle.setAttribute('aria-hidden', 'true');
      dialog.append(handle);
    }
    let gesture: { pointer: number; x: number; y: number; rect: WindowBounds; edge: string; moved: boolean } | undefined;
    dialog.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !(event.target instanceof Element)) return;
      const edge = event.target.closest<HTMLElement>('.dialog-edge')?.dataset.edge;
      if (!edge && (!heading.contains(event.target) || event.target.closest('button, input, select, a'))) return;
      event.preventDefault();
      const { x, y, width, height } = dialog.getBoundingClientRect();
      gesture = { pointer: event.pointerId, x: event.clientX, y: event.clientY,
        rect: { x, y, width, height, fixedHeight: dialog.hasAttribute('data-fixed-height') }, edge: edge ?? '', moved: false };
      // Keep click/dblclick targeted at the edge even after pointer capture.
      const capture = event.target.closest<HTMLElement>('.dialog-edge') ?? dialog;
      capture.setPointerCapture(event.pointerId);
      dialog.classList.add('arranging-dialog');
    });
    dialog.addEventListener('pointermove', event => {
      if (!gesture || event.pointerId !== gesture.pointer) return;
      const { rect, edge, x, y } = gesture;
      const dx = event.clientX - x, dy = event.clientY - y;
      if (!dx && !dy && !gesture.moved) return;
      gesture.moved = true;
      const space = frame();
      const minWidth = Math.min(265, space.width), minHeight = Math.min(130, space.height);
      const next = { ...rect };
      if (!edge) { next.x += dx; next.y += dy; }
      if (edge.includes('e')) next.width = clamp(rect.width + dx, minWidth, innerWidth - 6 - rect.x);
      if (edge.includes('s')) next.height = clamp(rect.height + dy, minHeight, innerHeight - 6 - rect.y);
      if (edge.includes('w')) {
        next.x = clamp(rect.x + dx, 6, rect.x + rect.width - minWidth);
        next.width = rect.x + rect.width - next.x;
      }
      if (edge.includes('n')) {
        next.y = clamp(rect.y + dy, 6, rect.y + rect.height - minHeight);
        next.height = rect.y + rect.height - next.y;
      }
      if (/[ns]/.test(edge) && Math.abs(next.height-rect.height)>=1) next.fixedHeight = true;
      apply(dialog, bounded(next));
    });
    const finish = (event: PointerEvent) => {
      if (!gesture || gesture.pointer !== event.pointerId) return;
      const { x, y, width, height } = dialog.getBoundingClientRect();
      if (gesture.moved && width && height) {
        settings.windows[windowKey(dialog)] = { x, y, width, height, fixedHeight: dialog.hasAttribute('data-fixed-height') || undefined };
        save();
      }
      gesture = undefined;
      dialog.classList.remove('arranging-dialog');
    };
    dialog.addEventListener('pointerup', finish);
    dialog.addEventListener('pointercancel', finish);
    dialog.addEventListener('lostpointercapture', finish);
    if (dialog.hasAttribute('data-auto-height')) {
      for(const edge of dialog.querySelectorAll<HTMLElement>('.edge-n,.edge-s')){
        edge.title='双击恢复自动高度';
        edge.addEventListener('dblclick',()=>{
          const {x,y,width,height}=dialog.getBoundingClientRect();
          const bounds=bounded({x,y,width,height,fixedHeight:false});
          apply(dialog,bounds);
          settings.windows[windowKey(dialog)]=bounds;
          save();
        });
      }
      let lastHeight=0;
      new ResizeObserver(() => {
        const {height,y}=dialog.getBoundingClientRect();
        const previous=lastHeight;
        lastHeight=height;
        if (!dialog.open || gesture || dialog.matches('.docked,[data-fixed-height]') ||
            !dialog.classList.contains('arranged-dialog')) return;
        // Move only enough to keep actions visible. Respect a deliberate
        // partial off-screen placement when the user moved the title bar.
        if(height>previous && y+previous<=innerHeight+1 && y+height>innerHeight-6){
          dialog.style.top=Math.max(0,innerHeight-height-6)+'px';
        }
      }).observe(dialog);
    }
  }
  const restore = (dialog: HTMLDialogElement) => {
    const prefs = settings.windows[windowKey(dialog)];
    if (dialog.open && prefs && [prefs.x, prefs.y, prefs.width, prefs.height].every(Number.isFinite)) apply(dialog, bounded(prefs));
  };
  document.addEventListener('restore-panels',()=>{
    for(const d of document.querySelectorAll<HTMLDialogElement>('dialog[open].arranged-dialog')){
      const {width,height,x,y}=d.getBoundingClientRect();
      const b=bounded({width,height,x:clamp(x,6,innerWidth-width-6),y:clamp(y,6,innerHeight-height-6),fixedHeight:d.hasAttribute('data-fixed-height')});
      apply(d,b);settings.windows[windowKey(d)]=b;
    }
    const shapes=document.querySelector<HTMLElement>('.floating-shapes');
    if(shapes)Object.assign(shapes.style,{top:'64px',left:'10px'});
    save();
  });
  const observer = new MutationObserver(records => records.forEach(record => restore(record.target as HTMLDialogElement)));
  dialogs.forEach(dialog => {prepareDialog(dialog);observer.observe(dialog, { attributes: true, attributeFilter: ['open'] });});
  document.addEventListener('mount-tool',e=>{
    const d=e.target;
    if(!(d instanceof HTMLDialogElement))return;
    prepareDialog(d);restore(d);
    d.style.zIndex=String(++elevation);
  });
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&!e.defaultPrevented&&!e.isComposing&&document.activeElement===document.body){
      const top=[...document.querySelectorAll<HTMLDialogElement>('dialog[open]:not(:modal)')].sort((a,b)=>+b.style.zIndex-+a.style.zIndex)[0];
      if(top){e.preventDefault();top.close('cancel');}
    }
  });
  window.addEventListener('resize', () => document.querySelectorAll<HTMLDialogElement>('dialog[open]').forEach(restore));
}
export interface SymbolEntry { command: string; glyph: string; title: string; search?: string; preview?: string | ((host: HTMLElement) => void) }

export function symbolPager(page: number, pages: number, change: (page: number) => void) {
  const navigation = document.createElement('div');
  navigation.className = 'symbol-pager';
  const count = document.createElement('span');
  count.textContent = `${page + 1} / ${pages}`;
  for (const [label, next] of [['上一页', page - 1], ['下一页', page + 1]] as const) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.disabled = next < 0 || next >= pages;
    button.onclick = () => change(next);
    navigation.append(button);
    if (next < page) navigation.append(count);
  }
  return navigation;
}
import {artwork,linear,shapes} from './shapes.js';
const symbol = (command: string, glyph: string, title: string, search?: string): SymbolEntry =>
  ({ command, glyph, title, search });
export const beamLabels = {
  auto: '自动分组', isolated: '独立减时线', break: '断开左侧', one: '左侧仅连第一层', two: '左侧仅连前两层', three: '左侧仅连前三层', four: '左侧仅连前四层', join: '向左连接'
};
export const barLabels = {
  normal: '普通小节线', double: '双小节线', final: '终止线', 'repeat-start': '反复头', 'repeat-end': '反复末', 'repeat-both': '反复末兼反复头', dashed:'虚线小节线'
};
export const meterPresets = ['2/2', '2/4', '3/4', '4/4', '3/8', '6/8', '9/8', '12/8'];

export const gapSymbols = [
  ['left', '左', '←┤', '├─┤'], ['right', '右', '├→', '├─┤'],
  ['up', '上', '↑', '╤'], ['down', '下', '↓', '╧']
].flatMap(([direction, name, arrow, fixed]) => [
  { direction, exact: false, entry: symbol('gap:' + direction + ':min', arrow, name + '最小间距', '局部 约束 留白') },
  { direction, exact: true, entry: symbol('gap:' + direction + ':exact', fixed, name + '固定间距', '精确 局部 约束 留白') }
]);
const gradualTempo = [
  symbol('tempo-line:accel.', 'accel. ┄', '渐快', 'accelerando 速度'),
  symbol('tempo-line:allarg.', 'allarg.', '渐慢放宽', 'allargando 速度'),
  symbol('tempo-line:rall.', 'rall. ┄', '渐慢（rall.）', 'rallentando 速度'),
  symbol('tempo-line:rit.', 'rit. ┄', '渐慢（rit.）', 'ritardando 速度')
];
export const performanceSymbols = [
  symbol('staccato', '▾', '顿音', '跳音 staccato'), symbol('accent', '＞', '重音', 'accent'),
  symbol('tenuto', '–', '保持音', 'tenuto'), symbol('fermata', '𝄐', '延长记号', '停顿 fermata'),
  symbol('breath', '∨', 'V 形换气', '呼吸 breath upbow'), symbol('breath-comma', 'ʼ', '逗号换气', '呼吸 breath comma')
];
export const dynamicSymbols = ['ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff', 'sfz', 'fp','pppp','ffff','sf','sfp','sfpp','fz','rf','rfz','sffz','sfzp'];
const textDynamics = [
  symbol('crescendo-text', 'cresc. ┄', '文字渐强线', '力度 渐强 crescendo'),
  symbol('diminuendo-text', 'dim. ┄', '文字渐弱线', '力度 渐弱 diminuendo')
];
import { techniques } from './custom-symbols.js';
const marksFor=(...types:string[])=>techniques.filter(row=>types.includes(row[3])).map(([id,text,name])=>symbol('tech:'+id,text,name,id));
const groupsByName = [
  { title: '装饰音与滑音', entries: [
    ...ORNAMENT_KINDS.map((kind, i) => symbol('ornament:' + kind, ['tr', '∿', '∿̸', '∽', '∽̸', '///'][i], ORNAMENT_LABELS[i], kind)),
    symbol('ornament:trill-wave', 'tr∿', '颤音与延续波线', 'trill wave'),
    symbol('tremolo-pair', '╱╱╱', '双音震音', '交替 tremolo'), symbol('slide', '↗', '滑音', '滑奏 glissando portamento'), ...marksFor('chord','slide')
  ] },
  { title: '速度', entries: [
    ...[0, 1].flatMap(dots => [192, 96, 48].map(unit =>
      symbol(`tempo:metro:${unit}:${dots}`, `${TEMPO_GLYPHS[unit]}${'·'.repeat(dots)} = 80`, '节拍器记号', 'bpm 速度 metronome'))),
    ...Object.keys(TEMPO_PRESETS).map(name => symbol('tempo:' + name, name, name, '速度 意大利语 tempo')),
    ...RHYTHM_TEMPO.map(([unit, dots, right, rightDots], index) => symbol('tempo:mod:' + index,
      `${TEMPO_GLYPHS[unit]}${'·'.repeat(dots)} = ${TEMPO_GLYPHS[right]}${'·'.repeat(rightDots)}`, '节奏调制', '速度 等值 拍值转换')),
    ...gradualTempo,
    symbol('tempo:restore', 'a tempo', '恢复上一次变速前的速度', '原速 a tempo'),
    symbol('tempo:primo', 'tempo primo', '恢复标题速度', '原初速度 tempo primo'),
    symbol('tempo:swing', 'Swing', '摇摆节奏', 'swing'), symbol('tempo:straight', 'Straight', '恢复均分节奏', 'straight')
  ] },
  { title: '线性记号', entries: [
    symbol('tie', '⌣', '同音线', '延音 同音连线 tie'),
    symbol('syllable','⌒','音节线','一字多音'),symbol('slur', '⌒', '连音线', '圆滑线 弧线 slur'),
      symbol('phrase','︵','分句线','乐句'),symbol('bow','⌒','弓法连线','弓弦'), ...marksFor('line'),
    symbol('crescendo', '＜', '渐强', '力度 楔形 crescendo cresc'),
    ...textDynamics,
    symbol('diminuendo', '＞', '渐弱', '力度 楔形 diminuendo dim decrescendo'),
    symbol('lyric-extension', '＿', '歌词延长线', '一字多音 延音 melisma'),
    ...gradualTempo
  ] },
  { title: '连谱号', entries: [
    symbol('staff-bracket:bracket', '▏', '直连谱号', '粗括号 分组连谱号 直括线 谱表 连接 bracket'),
    symbol('staff-bracket:brace', '{', '花连谱号', '花括号 谱表 连接 brace'),
    symbol('staff-bracket:square', '[', '辅助连谱号', '细方括号 谱表 连接 square')
  ] },
  { title: '力度记号', entries: dynamicSymbols
    .map(name => symbol('dynamic:' + name, name, name, '力度 强弱 dynamics')).concat(
      symbol('crescendo', '＜', '渐强', '力度 楔形 crescendo cresc'),
      symbol('diminuendo', '＞', '渐弱', '力度 楔形 diminuendo dim decrescendo'), ...textDynamics) },
  { title: '演奏与换气', entries: [...performanceSymbols,...marksFor('attack','tech')] },
  {title:'歌词',entries:[symbol('lyric-edit','词','歌词录入'),symbol('word-prefix-add','1.','歌词前缀','段号 演唱提示'),symbol('word-open','｛','歌词左花括号','歌词展开'),symbol('word-close','｝','歌词右花括号','歌词收束'),symbol('lyric-extension','＿','歌词延长线'),symbol('words-combine','字字','合并歌词'),symbol('words-split','字 字','拆分歌词')]},
  { title: '形状', entries: Object.entries(shapes).filter(([id])=>id!=='custom').map(([id,[glyph,title]]) => {
    const entry = symbol('draw:'+id,glyph,title,'绘图 形状');
    if (!['image','text','free','custom'].includes(id)) {
      const isLine = linear(id);
      const narrow = ['lp','rp','left','right','leftSq','rightSq'].includes(id);
      const width = narrow?7:isLine?30:24;
      const figure = artwork({shape:id,param:6,weight:1.5},width,isLine?0:16);
      entry.preview = '<svg width="36" height="20" viewBox="0 0 36 20"><g transform="translate('+
        (36-width)/2+' '+(isLine?10:2)+')">'+figure+'</g></svg>';
    }
    return entry;
  }) },
  { title: '文字与图片', entries: [
    symbol('attach-text','A⌖','附着文本框'),symbol('attach-image','▧⌖','附着图片'),
    symbol('beat-comment', '▤', '拍位批注', '审阅 备注 comment'),
    symbol('lyric-edit', '词', '谱面填词', '歌词 L lyrics'),
    symbol('expression', 'Aa', '表情文字', 'solo tutti'),
    symbol('explanation', 'Aa', '说明文字', '注释 文字 说明'),
    symbol('inter-note-text', 'A↔', '音符间文字', '数字前 谱内 说明 inline'),
    symbol('rehearsal', '▣', '排练标记', '段落 rehearsal'),
    symbol('chord-symbol', 'Am7', '输入和弦代号…', '和弦 级数 音名 弹唱 chord harmony'),
    symbol('page-text', '▣A', '页面文本框', '文字 富文本'),
    symbol('beat-text', 'A↧', '拍位文本框', '文字 富文本'),
    symbol('row-text', '═A═', '独占一行文本框', '段间 说明'),
    symbol('page-image', '▧', '页面图片', '插图 logo'),
    symbol('beat-image', '▧↧', '拍位图片', '插图')
  ] },
  { title: '减时线属性', entries: Object.entries(beamLabels).map(([key, title], index) =>
    symbol('beam:' + key, ['A', '–', '┆', '─', '═', '≡', '━━'][index], title, '符杠 beam')) },
  { title: '多连音', entries: [
    ...Array.from({ length: 8 }, (_, index) => symbol(`tuplet:${index + 2}`, String(index + 2), `${index + 2} 连音`, '节奏 等分 tuplet')),
    symbol('tuplet:custom', 'N…', '自定义多连音', '节奏 等分 tuplet')
  ] },
  { title: '倚音', entries: [
    symbol('grace:before:48', '♪↘', '前倚音（八分）', '前置 grace'),
    symbol('grace:before:24', '♬↘', '前倚音（十六分）', '前置 grace'),
    symbol('grace:after:48', '↙♪', '后倚音（八分）', '后置 grace'),
    symbol('grace:after:24', '↙♬', '后倚音（十六分）', '后置 grace')
  ] },
  { title: '调号与拍号', entries: [
    symbol('key:1', '1=…', '1= 调号…', '唱名 大调 key'), symbol('key:6', '6=…', '6= 调号…', '唱名 小调 key'),
    ...meterPresets.map(meter => symbol(`meter:${meter}`, meter, meter, '拍号 meter time')),
    symbol('meter:custom', '♪', '自定义拍号…', '变拍 弱起 实际拍号 拍组 meter time')
  ] },
  { title: '小节线与反复', entries: [
    ...Object.entries(barLabels).map(([key, title], index) =>
      symbol('bar:' + key, ['|', '‖', '┃', '‖:', ':‖', ':‖:', '┆'][index], title, 'barline repeat')),
    symbol('ending:1', '1.', '一房子', '反复 volta'),
    symbol('ending:2', '2.', '二房子', '反复 volta'),
    symbol('ending', '1.', '房子设置', '一二房子 volta ending'),
    symbol('route:segno', '𝄋', 'Segno 返回点', '跳转 segno'),
    symbol('route:coda', '𝄌', 'Coda 尾声', '跳转 尾声 coda'),
    symbol('route:dc', 'D.C.', 'D.C. 从头再奏', '跳转 da capo'),
    symbol('route:ds', 'D.S.', 'D.S. 返回 Segno', '跳转 dal segno'),
    symbol('route:tocoda', 'To Coda', '转入尾声', '跳转 coda'),
    symbol('route:fine', 'Fine', 'Fine 结束点', '跳转 终止')
  ] },
  { title: '版面', entries: [symbol('fold-bars','┃━┃','合并休止','多小节'),symbol('unfold-bars','0│0','展开休止','多小节'),
    symbol('break:line', '↵', '在此换行', '断行 system break'),
    symbol('break:page', '⇥', '在此换页', '分页 page break'),
    symbol('break:auto', '×', '取消手动断行', '自动 取消换行换页'),
    ...gapSymbols.map(({ entry }) => entry)
  ] },
  { title: '多声部', entries: [
    symbol('lane-add', '＋', '添加声部', '合唱 part'),
    symbol('side-add', '{', '添加临时声部', '临时副线 独立二声部 divisi'),
    symbol('side-delete', '×}', '删除临时声部'),
    symbol('side-split', 'X}{', '在此音后切分临时声部段')
  ] }
];
export const symbolGroups = ['连谱号', '调号与拍号', '速度', '线性记号', '力度记号', '演奏与换气', '装饰音与滑音',
  '倚音', '小节线与反复', '歌词', '文字与图片', '形状', '多连音', '减时线属性', '版面', '多声部'].map(title => groupsByName.find(group => group.title === title)!);

export function searchSymbols(query: string) {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const exactDynamic = terms.length === 1 && symbolGroups.some(group =>
    group.entries.some(entry => entry.command === 'dynamic:' + terms[0]));
  const seen = new Set<string>();
  const groups = terms.some(t => /和弦|叠音/.test(t)) ?
    [{title:'音符输入', entries:[symbol('chord-mode','叠音','切换叠音输入','输入叠音')]}, ...symbolGroups] : symbolGroups;
  return groups.map(group => ({
    title: group.title,
    entries: group.entries.filter(entry => {
      const name = `${group.title} ${entry.title} ${entry.search ?? ''}`.toLowerCase();
      const match = exactDynamic ? entry.command === 'dynamic:' + terms[0] : terms.every(term =>
        /^[a-z]{3,}$/.test(term) ? name.split(/[^a-z]+/).some(word => word.startsWith(term)) : featureMatch(name, term));
      if (!match || terms.length && group.title !== '收藏' && seen.has(entry.command)) return false;
      if (!['收藏','最近使用的符号'].includes(group.title)) seen.add(entry.command);
      return true;
    })
  })).filter(group => group.entries.length);
}

export type PaletteMenuItem = { label: string; command?: string; run?: () => void; disabled?: boolean; children?: PaletteMenuItem[] };
const customPalette = '自定义符号';
const favoritesPalette = '收藏';
type PaletteOptions = {
  customHeader: () => HTMLElement;
  customOrderKey: () => string;
  symbolMenu: (entry: SymbolEntry) => PaletteMenuItem[];
};

export function mountWorkbench(commands: Record<string, Command>, panelChanged: () => void, options?: PaletteOptions) {
  const find = <ElementType extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as ElementType;
  const sidebar = find('sidebar');
  const tabs = [...sidebar.querySelectorAll<HTMLButtonElement>('[data-panel]')];
  const workspace = sidebar.closest('.workspace')!;
  const query = find<HTMLInputElement>('palette-query');
  const groups = find('palette-groups');
  const context = find('context-menu');
  const openGroups = new Set(['线性记号', '力度记号']);
  function loadPaletteOrder(){
  const savedOrder = (localStorage.getItem('jianpu-palette-order') ?? '').split('|').map(title => title === '文字' ? '文字与图片' : title);
  return [...new Set([...(!savedOrder.includes(favoritesPalette) && options ? [favoritesPalette] : []),
    ...savedOrder.filter(title => symbolGroups.some(group => group.title === title)),
    ...symbolGroups.map(group => group.title)])];
  }
  const paletteOrder=loadPaletteOrder();
  const orderStorage = 'shupu-palette-symbol-order';
  let symbolOrders: Record<string, string[]> = {};
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(orderStorage) ?? '{}');
    if (saved && typeof saved === 'object') symbolOrders = Object.fromEntries(Object.entries(saved).filter(([, order]) =>
      Array.isArray(order) && order.every(id => typeof id === 'string')));
  } catch { /* Initial ordering is still available. */ }

  onSettingsReload(ids=>{
    if(ids.has('palette'))paletteOrder.splice(0,paletteOrder.length,...loadPaletteOrder());
    if(ids.has('order')||ids.has('customOrder'))symbolOrders=JSON.parse(localStorage.getItem(orderStorage)??'{}');
    if(ids.has('shapes'))detachedPalette.replaceChildren();
  });
  function orderedSymbols<T>(key: string, items: T[], id: (item: T) => string) {
    const ranks = new Map((symbolOrders[key] ?? []).map((command, index) => [command, index]));
    return ranks.size ? [...items].sort((a, b) => (ranks.get(id(a)) ?? Infinity) - (ranks.get(id(b)) ?? Infinity)) : items;
  }
  function writeOrder(key: string, order?: string[]) {
    if (order) symbolOrders[key] = order;
    else delete symbolOrders[key];
    try { localStorage.setItem(orderStorage, JSON.stringify(symbolOrders)); }
    catch { /* The current session still uses the requested order. */ }
  }
  let draggedGroup = '';
  const docks = mountDocks(panelChanged);
  const setPanel=docks.setPanel;
  const menuDetails = [...document.querySelectorAll<HTMLDetailsElement>('[data-menu]')];

  let syncRevision = 0;
  function sync() {
    ++syncRevision;
    readSelection(() => {
      const stateFor = commandStates(commands);
      for (const control of document.querySelectorAll<HTMLButtonElement>('button[data-command]')) {
        const state = stateFor(control.dataset.command!);
        const disabled = control.hasAttribute('data-context-disabled') || state.disabled;
        if (control.classList.contains('palette-cell')) {
          if (control.getAttribute('aria-disabled') !== String(disabled)){
            control.setAttribute('aria-disabled',String(disabled));
            const id=control.dataset.command!;
            const reason=
              /tempo:/.test(id)?'请选择速度记号要生效的拍位':
              /word-prefix|word-open|word-close/.test(id)?'需要先选中歌词':
              /tie|slur|crescendo|diminuendo|ottava|tempo-line|phrase|syllable/.test(id)?'选择可连接的音符或起止拍位':
              /lyric/.test(id)?'请先选中适用的歌词或音符':/gap|break|bar/.test(id)?'请选择适用的小节线、声部或拍位':
              /chord|arpeggio/.test(id)?'请选择可用的音符或叠音':'请在谱面选中适用的音符或记号';
            control.title=control.title.split(' · 暂不可用')[0]+(disabled?' · 暂不可用，'+reason:'');
          }
        } else if (control.disabled !== disabled) control.disabled = disabled;
        if (state.pressed !== undefined && control.getAttribute('aria-pressed') !== String(state.pressed)) {
          control.setAttribute('aria-pressed', String(state.pressed));
        }
      }
    });
  }

  function run(name: string) {
    const command = commands[name];
    if (!commandEnabled(command)) return;
    menuDetails.forEach(item => { item.open = false; });
    context.hidden = true;
    const before = syncRevision;
    document.dispatchEvent(new CustomEvent('shupu-before-run',{detail:name}));
    command.run();
    document.dispatchEvent(new CustomEvent('shupu-run',{detail:name}));
    if (syncRevision === before) sync();
  }

  const groupPages = new Map<string, number>();
  let lastPaletteQuery = '';
  const dismissMore = (e:Event) => {
    if (!('showPopover' in HTMLElement.prototype)) return;
    for(const el of groups.querySelectorAll<HTMLElement>('.palette-tray:popover-open'))
      if (e.type==='keydown' || !(e.target instanceof Node && (el.contains(e.target)||el.previousElementSibling?.contains(e.target)))) el.hidePopover();
  };
  document.addEventListener('pointerdown',dismissMore,true);
  document.addEventListener('keydown',e=>{if(e.key==='Escape')dismissMore(e);},true);
  let paletteObserver: ResizeObserver | undefined;
  const detachedPalette=document.createElement('div');
  detachedPalette.className='sidebar detached-shape-host';
  document.body.append(detachedPalette);
  function drawPalette() {
    paletteObserver?.disconnect();
    paletteObserver = new ResizeObserver(items=>items.forEach(({target})=>target.dispatchEvent(new Event('palette-resize'))));
    if (lastPaletteQuery !== query.value) groupPages.clear();
    lastPaletteQuery = query.value;
    const searching = !!query.value.trim();
    const matching = searchSymbols(query.value);
    if(!searching)detachedPalette.replaceChildren();
    if (!searching && options) for (const title of [favoritesPalette, customPalette]) {
      if (!matching.some(group => group.title === title)) matching.push({ title, entries: [] });
    }
    matching.sort((a, b) => paletteOrder.indexOf(a.title) - paletteOrder.indexOf(b.title));
    groups.replaceChildren(...matching.map(group => {
      const details = document.createElement('details');
      details.className = 'palette-group';
      details.dataset.paletteGroup = group.title;
      details.open = !!query.value.trim() || openGroups.has(group.title);
      details.ontoggle = () => {
        if (query.value.trim()) return;
        if (details.open) openGroups.add(group.title);
        else openGroups.delete(group.title);
      };
      const summary = document.createElement('summary');
      summary.textContent = group.title;
      const handle = document.createElement('span');
      handle.className = 'palette-reorder';
      handle.textContent = '⠿';
      handle.title = '拖动调整面板顺序';
      handle.draggable = !query.value.trim();
      handle.onclick = event => event.preventDefault();
      handle.ondragstart = event => {
        draggedGroup = group.title;
        event.dataTransfer?.setData('text/plain', group.title);
      };
      handle.ondragend = () => { draggedGroup = ''; };
      summary.append(handle);
      details.ondragover = event => { if (draggedGroup && draggedGroup !== group.title) event.preventDefault(); };
      details.ondrop = event => {
        if (!draggedGroup || draggedGroup === group.title) return;
        event.preventDefault();
        const to = paletteOrder.indexOf(group.title);
        paletteOrder.splice(paletteOrder.indexOf(draggedGroup), 1);
        paletteOrder.splice(to, 0, draggedGroup);
        draggedGroup = '';
        localStorage.setItem('jianpu-palette-order', paletteOrder.join('|'));
        drawPalette();
      };
      const grid = document.createElement('div');
      grid.className  = 'palette-grid';
      const paged = group.title === customPalette || group.title === favoritesPalette;
      const key = group.title === customPalette ? options?.customOrderKey() ?? customPalette : group.title;
      const priorities=['ppp','pp','p','mp','mf','f','ff','fff'].map(x=>'dynamic:'+x).concat('crescendo','diminuendo','crescendo-text','diminuendo-text','dynamic:sfz','dynamic:fp','dynamic:sf');
      const rare=(id:string)=>key==='形状'?Object.keys(shapes).indexOf(id.slice(5))>=20: key==='力度记号'?!priorities.includes(id):key==='线性记号'?/^(phrase|bow|tech:double)/.test(id):key==='速度'?/mod:|swing|straight|Grave|Larghetto|Prestissimo|Andantino|allarg/.test(id):key==='演奏与换气'?/^tech:(?!marcato)/.test(id):/^(tuplet:(7|9)|grace:.*:6|route:.*coda|.*dashed)/.test(id);
      const rank=(id:string)=>key==='力度记号'&&priorities.includes(id)?priorities.indexOf(id):rare(id)?100:50;
      const base=key==='最近使用的符号'?[...group.entries]:[...group.entries].sort((a,b)=>rank(a.command)-rank(b.command));
      const bucket='shupu.more.'+key;
      let extra=new Set(base.filter(e=>rare(e.command)).map(e=>e.command));
      try{const saved=JSON.parse(localStorage.getItem(bucket)??'null');if(Array.isArray(saved))extra=new Set(saved);}catch{}
      const ordered = orderedSymbols(key, base, entry => entry.command).sort((a,b)=>Number(extra.has(a.command))-Number(extra.has(b.command)));
      const transfer=(id:string,toMore:boolean)=>{if(toMore)extra.add(id);else extra.delete(id);localStorage.setItem(bucket,JSON.stringify([...extra]));};
      const reset=()=>{localStorage.removeItem(bucket);writeOrder(key);drawPalette();};
      const pageSize = 24;
      const pages = Math.max(1, Math.ceil(group.entries.length / pageSize));
      const page = Math.min(groupPages.get(key) ?? 0, pages - 1);
      const entries = paged ? ordered.slice(page * pageSize, (page + 1) * pageSize) : ordered;
      const order = ordered.map(entry => entry.command);
      const move = (command: string, to: number) => {
        const from = order.indexOf(command);
        if (from < 0 || from === to) return;
        const next = [...order];
        next.splice(to, 0, ...next.splice(from, 1));
        writeOrder(key, next);
        if (paged) groupPages.set(key, Math.floor(to / pageSize));
        openGroups.add(group.title);
        drawPalette();
        groups.querySelector<HTMLButtonElement>(`[data-palette-group="${CSS.escape(group.title)}"] button[data-command="${CSS.escape(command)}"]`)?.focus({ preventScroll: true });
      };
      for (const entry of entries) {
        const control = document.createElement('button');
        control.type = 'button';
        control.className = 'palette-cell';
        control.dataset.command = entry.command;
        control.title = entry.title;
        control.setAttribute('aria-label',entry.title);
        control.oncontextmenu = event => {
          event.preventDefault();
          const items = options?.symbolMenu(entry) ?? [];
          const index = order.indexOf(entry.command);
          if(!paged&&!searching)items.push({label:extra.has(entry.command)?'移至常用':'移至更多',run:()=>{transfer(entry.command,!extra.has(entry.command));drawPalette();}});
          if (!searching && order.length > 1) items.push(
            { label: '移到本栏开头', disabled: index === 0, run: () => move(entry.command, 0) },
            { label: '移到本栏末尾', disabled: index === order.length - 1, run: () => move(entry.command, order.length - 1) },
            { label: '恢复本栏默认顺序', run: reset });
          if (items.length) showContext(items, event.clientX, event.clientY);
        };
        const glyph = document.createElement('strong');
        glyph.textContent = entry.glyph;
        if (typeof entry.preview === 'string') glyph.innerHTML = entry.preview;
        else if (entry.preview) {
          // Defer reading the visible page until the group is opened.
          const preview = entry.preview;
          if (details.open) preview(glyph);
          else details.addEventListener('toggle', () => { if (details.open) preview(glyph); }, { once: true });
        }
        if (entry.command.startsWith('staff-bracket:')) glyph.innerHTML=staffIcon(entry.command);
        if (['tie','syllable','slur','phrase','bow'].includes(entry.command)) {
          glyph.classList.add('notation-tool', 'palette-line-tool');
          glyph.innerHTML = noteLineIcon(entry.command);
        }
        if (entry.command === 'crescendo' || entry.command === 'diminuendo') glyph.innerHTML =
          `<svg width="38" height="16" viewBox="0 0 38 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="${entry.command === 'crescendo' ? 'M36 3L2 8L36 13' : 'M2 3L36 8L2 13'}"/></svg>`;
        const ornament = entry.command.slice('ornament:'.length);
        if (entry.command.startsWith('ornament:') && (ornament in ornamentOutlines || ornament === 'trill-wave')) {
          const kind = ornament === 'trill-wave' ? 'trill' : ornament as keyof typeof ornamentOutlines;
          glyph.innerHTML = `<svg width="32" height="20" viewBox="${ornament === 'trill-wave' ? -9 : -16} -13 32 20">${ornamentVector(kind, ornament === 'trill-wave' ? 17 : 0)}</svg>`;
        }
        if(!glyph.childElementCount&&glyph.textContent.length>=6) {
          // Size longer Italian tempo names against the actual width of each cell.
          glyph.classList.add('word-glyph');
          glyph.style.setProperty('--word-size',Math.min(19,146/glyph.textContent.length)+'cqi');
        }
        glyph.setAttribute('aria-hidden', 'true');
        const title = document.createElement('span');
        title.textContent = entry.title;
        control.append(glyph, title);
        grid.append(control);
      }
      if (!searching && order.length > 1) {
        let drag: { pointer: number; command: string; target?: HTMLElement; after?: boolean } | undefined;
        grid.onpointerdown = event => {
          const cell = (event.target as Element).closest<HTMLElement>('.palette-cell');
          if (!cell || !event.altKey || event.button !== 0) return;
          event.preventDefault();
          grid.setPointerCapture(event.pointerId);
          drag = { pointer: event.pointerId, command: cell.dataset.command! };
          grid.classList.add('reordering');
        };
        grid.onpointermove = event => {
          if (drag?.pointer !== event.pointerId) return;
          drag.target?.removeAttribute('data-symbol-drop');
          const cell = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('.palette-cell');
          drag.target = cell && grid.contains(cell) && cell.dataset.command !== drag.command ? cell : undefined;
          if (!drag.target) return;
          const bounds = drag.target.getBoundingClientRect();
          drag.after = event.clientX >= bounds.left + bounds.width / 2;
          drag.target.dataset.symbolDrop = drag.after ? 'after' : 'before';
        };
        const finish = (event: PointerEvent) => {
          if (drag?.pointer !== event.pointerId) return;
          const { command, target, after } = drag;
          drag = undefined;
          grid.classList.remove('reordering');
          target?.removeAttribute('data-symbol-drop');
          if (target && event.type === 'pointerup') {
            const at = order.indexOf(target.dataset.command!);
            const n=at+Number(after)-Number(order.indexOf(command)<at);
              if(!paged)transfer(command,extra.has(target.dataset.command!));
              if(n===order.indexOf(command))drawPalette();else move(command,n);
          }
        };
        grid.addEventListener('keydown',e=>{ if(e.key==='Escape' && drag) grid.releasePointerCapture(drag.pointer); });
        grid.onpointerup = grid.onpointercancel = grid.onlostpointercapture = finish;
      }
      details.append(summary);
      if (group.title === customPalette && options) details.append(options.customHeader());
      if(key==='形状'&&!searching){
        const bar=document.createElement('div');bar.className='shape-modes';
        for(const [i,label] of ['自由','拍位','附着'].entries()){
          const b=document.createElement('button');b.textContent=label;b.dataset.drawMode=['page','beat','attach'][i];
          b.setAttribute('aria-pressed',String((localStorage.getItem('draw-mode')??'page')===b.dataset.drawMode));
          b.onclick=()=>{localStorage.setItem('draw-mode',b.dataset.drawMode!);for(const x of bar.children)x.setAttribute('aria-pressed',String(x===b));document.getElementById('desk')?.focus();};bar.append(b);
        }
        details.append(bar);
        const pop=document.createElement('button');pop.textContent='⧉';pop.dataset.detachShapes='';pop.title='浮动／停靠形状栏';summary.append(pop);
        const floating=(on:boolean)=>{
          details.classList.toggle('floating-shapes',on);
        if(on)detachedPalette.append(details);
        else if(details.parentNode===detachedPalette){localStorage.setItem('draw-floating','false');openGroups.add(key);drawPalette();return;}
          if(on){localStorage.setItem('draw-floating','true');details.open=true;}
          const [x,y,w,h]=(localStorage.getItem('draw-box')??'300,110,280,430').split(',').map(Number);
          details.style.cssText=on?'left:'+Math.max(0,Math.min(innerWidth-w,x))+'px;top:'+Math.max(0,Math.min(innerHeight-h,y))+'px;width:'+w+'px;height:'+h+'px':'';
        };
        floating(localStorage.getItem('draw-floating')==='true');
        pop.onclick=e=>{e.preventDefault();e.stopPropagation();floating(!details.classList.contains('floating-shapes'));};
        summary.onclick=e=>{if(details.classList.contains('floating-shapes')&&e.target===summary)e.preventDefault()};
        summary.ondblclick=e=>{e.preventDefault();pop.click();};
        summary.addEventListener('pointerdown',e=>{
          if(e.button||e.target!==summary)return;
          const rect=details.getBoundingClientRect();let moved=false;
          const move=(v:PointerEvent)=>{
            if(!moved&&Math.hypot(v.clientX-e.clientX,v.clientY-e.clientY)<6)return;
            if(!moved)floating(true);moved=true;
            details.style.left=Math.max(100-rect.width,Math.min(innerWidth-100,v.clientX-e.clientX+rect.left))+'px';
            details.style.top=Math.max(0,Math.min(innerHeight-50,v.clientY-e.clientY+rect.top))+'px';
          };
          document.addEventListener('pointermove',move);document.addEventListener('pointerup',()=>{document.removeEventListener('pointermove',move);if(moved)setTimeout(()=>details.open=true,0);},{once:true});
        });
        details.addEventListener('pointerup',()=>{if(details.classList.contains('floating-shapes'))localStorage.setItem('draw-box',[details.offsetLeft,details.offsetTop,details.offsetWidth,details.offsetHeight].join(','));});
      }
      details.append(grid);
      if (!paged && !searching && entries.length && 'showPopover' in HTMLElement.prototype) {
        const cells = Array.from(grid.children);
        const more = document.createElement('button');
        more.type = 'button'; more.className = 'palette-more'; more.textContent = '更多';
        const tray = document.createElement('div');
        tray.className = 'palette-grid palette-tray'; tray.popover = 'manual';
        let timer = 0, pinned = false;
        const opened = () => tray.matches(':popover-open');
        const close = () => {
          clearTimeout(timer); pinned = false;
          if (opened()) tray.hidePopover();
          more.setAttribute('aria-expanded','false');
        };
        const open = () => {
          if (!grid.isConnected || !details.open || !more.isConnected || opened()) return;
          groups.querySelectorAll<HTMLElement>('.palette-tray:popover-open').forEach(el=>el.hidePopover());
          tray.showPopover();
          const box = more.getBoundingClientRect(), w = tray.offsetWidth;
          tray.style.left = Math.max(4,Math.min(innerWidth-w-4,box.right+2))+'px';
          tray.style.top = Math.max(4,Math.min(innerHeight-tray.offsetHeight-4,box.top))+'px';
          more.setAttribute('aria-expanded','true');
        };
        tray.ontoggle = () => { if (!opened()) { pinned=false; more.setAttribute('aria-expanded','false'); } };
        more.onpointerenter = () => {clearTimeout(timer);timer=window.setTimeout(open,250);};
        tray.onpointerenter = () => clearTimeout(timer);
        more.onpointerleave = tray.onpointerleave = () => {
          clearTimeout(timer);
          if (!pinned && !grid.classList.contains('reordering')) timer=window.setTimeout(close,300);
        };
        more.onclick = () => { if(pinned && opened()) close(); else {open();pinned=true;} };
        tray.onclick = event => { if ((event.target as Element).closest('[data-command]')) close(); };
        grid.addEventListener('pointermove',e=>{
          if(grid.classList.contains('reordering') && document.elementFromPoint(e.clientX,e.clientY)===more) open();
        });
        details.addEventListener('toggle',()=>{if(!details.open)close();});
        const cut=entries.filter(e=>!extra.has(e.command)).length;
        grid.replaceChildren(...cells.slice(0,cut));
        if(cut<cells.length){tray.replaceChildren(...cells.slice(cut));grid.append(more,tray);}
        summary.oncontextmenu=e=>{e.preventDefault();showContext([{label:'恢复本栏默认排列',run:reset}],e.clientX,e.clientY);};
      }
      if (!entries.length && paged) {
        const empty = document.createElement('p');
        empty.className = 'empty-copy';
        empty.textContent = group.title === favoritesPalette ? '右键点击符号可添加收藏。' : '这个分区还没有符号。';
        details.append(empty);
      }
      if (paged && pages > 1) details.append(symbolPager(page, pages, next => { groupPages.set(key, next); drawPalette(); }));
      return details;
    }).filter(d=>d.parentElement!==detachedPalette));
    find('palette-empty').hidden = !!matching.length;
    sync();
  }

  function search() {
    setPanel('palette');
    query.focus();
    query.select();
  }

  // Submenus use viewport coordinates so the scrollable parent never clips them.
  function positionMenu(menu:HTMLDetailsElement){
    if(!menu.open)return;
    const trigger=menu.querySelector('summary')!.getBoundingClientRect();
    const list=menu.querySelector<HTMLElement>(':scope > .menu-items')!;
    list.style.top=Math.round(trigger.bottom+3)+'px';
    list.style.maxHeight=Math.max(48,innerHeight-trigger.bottom-10)+'px';
    list.style.left=Math.max(4,Math.min(trigger.left,innerWidth-list.offsetWidth-6))+'px';
  }
  function positionBranch(target:EventTarget|null){
    const branch=target instanceof Element&&target.closest<HTMLElement>('.menu-branch');
    if(!branch)return;
    const menu=branch.querySelector<HTMLElement>(':scope > .submenu-items');
    if(!menu||!menu.offsetWidth)return;
    const box=branch.getBoundingClientRect();
    const left=box.right+menu.offsetWidth<innerWidth-4?box.right-2:Math.max(4,box.left-menu.offsetWidth+2);
    menu.style.left=left+'px';
    menu.style.top=Math.max(4,Math.min(box.top-5,innerHeight-menu.offsetHeight-6))+'px';
  }
  for(const menu of menuDetails){
    menu.addEventListener('toggle',()=>{if(menu.open){positionMenu(menu);menu.querySelector('.menu-items')!.scrollTop=0}});
  }
  window.addEventListener('resize',()=>{
    menuDetails.forEach(positionMenu);
    positionBranch(document.querySelector('.menu-branch:hover,.menu-branch:focus-within'));
    if(!context.hidden){
      const b=context.getBoundingClientRect();
      context.style.left=Math.max(4,Math.min(b.x,innerWidth-b.width-6))+'px';
      context.style.top=Math.max(4,Math.min(b.y,innerHeight-b.height-6))+'px';
    }
  });
  for(const parent of [...menuDetails,context]){
    for(const event of ['pointerover','focusin'])parent.addEventListener(event,e=>positionBranch(e.target));
    parent.addEventListener('scroll',()=>positionBranch(parent.querySelector('.menu-branch:hover,.menu-branch:focus-within')),true);
  }
  function showContext(items: PaletteMenuItem[], x: number, y: number) {
    function itemNode(item: PaletteMenuItem): HTMLElement {
      const control = document.createElement('button');
      control.setAttribute('role', 'menuitem');
      if (item.command) {
        control.dataset.command = item.command;
        control.toggleAttribute('data-context-disabled', !!item.disabled);
      } else {
        control.disabled = !!item.disabled;
        control.onclick = () => { context.hidden = true; item.run?.(); };
      }
      control.textContent = item.label;
      if (!item.children?.length) return control;
      const branch = document.createElement('div');
      branch.className = 'menu-branch';
      const menu = document.createElement('div');
      menu.className = 'menu-items submenu-items';
      menu.setAttribute('role', 'menu');
      menu.replaceChildren(...item.children.map(itemNode));
      control.setAttribute('aria-haspopup', 'menu');
      control.onclick = () => menu.querySelector('button')?.focus();
      control.onkeydown = event => { if (event.key === 'ArrowRight') { event.preventDefault(); menu.querySelector('button')?.focus(); } };
      branch.append(control, menu);
      return branch;
    }
    context.replaceChildren(...items.map(itemNode));
    sync();
    context.hidden = false;
    context.scrollTop=0;
    const bounds = context.getBoundingClientRect();
    context.style.left = `${Math.max(4, Math.min(x, innerWidth - bounds.width - 6))}px`;
    context.style.top = `${Math.max(4, Math.min(y, innerHeight - bounds.height - 6))}px`;
    context.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
  }

  document.addEventListener('click', event => {
    if (!(event.target instanceof Element)) return;
    const target = event.target;
    const button = target.closest<HTMLButtonElement>('button[data-command]');
    if (button?.dataset.command) run(button.dataset.command);
    if (!context.contains(target)) context.hidden = true;
    for (const item of menuDetails) if (!item.contains(target)) item.open = false;
  });
  document.addEventListener('keydown', event => {
    if (context.contains(document.activeElement) && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      const current = (document.activeElement as HTMLElement).parentElement;
      const list = current?.classList.contains('submenu-items') ? current : context;
      const items = [...list.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')].filter(button => button.offsetParent &&
        (!button.closest('.submenu-items') || button.closest('.submenu-items') === list));
      if (!items.length) return;
      const index = items.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
        : (index + items.length + (event.key === 'ArrowDown' ? 1 : -1)) % items.length;
      items[next].focus();
      return;
    }
    if (event.key === 'Escape' && (!context.hidden || menuDetails.some(item => item.open))) {
      event.preventDefault();
      event.stopImmediatePropagation();
      const menu = menuDetails.find(item => item.open);
      menuDetails.forEach(item => { item.open = false; });
      context.hidden = true;
      (menu?.querySelector<HTMLElement>('summary') ?? find('desk')).focus({ preventScroll: true });
    }
  }, true);
  for (const menu of menuDetails) menu.addEventListener('click', event => {
    if ((event.target as Element).closest('button[id]') && menu.contains(event.target as Element)) menu.open = false;
  });
  tabs.forEach((tab, index) => {
    tab.onclick = () => setPanel(tab.dataset.panel as Panel);
    tab.onkeydown = event => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      event.stopPropagation();
      const next = tabs[(index + tabs.length + (event.key === 'ArrowLeft' ? -1 : 1)) % tabs.length];
      setPanel(next.dataset.panel as Panel);
      next.focus();
    };
  });
  query.oninput = drawPalette;
  query.onkeydown = event => {
    if (event.key === 'Enter') groups.querySelector<HTMLButtonElement>('.palette-cell[aria-disabled="false"]')?.click();
  };

  drawPalette();
  return { setPanel, search, showContext, sync, drawPalette,
    showCustomSymbols: (open = false) => {
      if (open) { openGroups.add(customPalette); groupPages.delete(options?.customOrderKey() ?? customPalette); }
      drawPalette();
    },
    orderedSymbols,
    docks,toggleSidebar: () => docks.toggle('left'), isHidden: docks.hidden };
}
