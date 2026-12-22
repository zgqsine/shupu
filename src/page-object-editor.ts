import {inkControl,cssInk,sizeChoices} from './colors.js';
import { runFont, textFont, type PageObject, type TextStyleRun } from './page-objects.js';

export function openPageTextEditor(item: Pick<PageObject,'align'|'runs'>, anchor: SVGGraphicsElement,
  close: (value?: Pick<PageObject, 'runs' | 'align'>) => void, fontPicker: (input: HTMLInputElement) => HTMLElement, floating=false) {
  const panel = document.createElement('div');
  panel.className = 'page-text-editing';
  const content = document.createElement('div');
  content.contentEditable = 'true';
  content.setAttribute('role', 'textbox');
  content.setAttribute('aria-label', '谱面文本框');
  content.setAttribute('aria-multiline', 'true');
  content.className = 'page-text-content';
  content.style.textAlign = item.align ?? 'left';
  for (const run of item.runs ?? []) {
    const span = document.createElement('span');
    span.style.font = runFont(run);
    if(run.color)span.style.color=run.color;
    if(run.background)span.style.backgroundColor=run.background;
    if (run.underline) span.style.textDecoration = 'underline';
    const lines = run.text.split('\n');
    lines.forEach((line, i) => {
      if (i) span.append(document.createElement('br'));
      span.append(line);
    });
    content.append(span);
  }
  if(floating)content.setAttribute('aria-label','拍位文字');
  const toolbar = document.createElement('div');
  toolbar.className = 'page-text-toolbar text-format-controls';
  panel.append(content, toolbar);
  let saved: Range | undefined;
  let align = item.align;
  let closed = false;
  let original = '';
  const toggles = new Map<string, HTMLButtonElement>();
  const pendingMarks = new Map<string, boolean>();
  let pendingFont: string | undefined, pendingPointSize: number | undefined;
  const sync = () => {
    if (!saved || !content.contains(saved.commonAncestorContainer)) return;
    const nodes: HTMLElement[] = [];
    if (saved.collapsed) {
      const point = saved.startContainer;
      const child = point instanceof HTMLElement ? point.childNodes[saved.startOffset] ?? point.childNodes[saved.startOffset - 1] : point;
      nodes.push(child instanceof HTMLElement ? child : child?.parentElement ?? content);
    } else {
      const walker = document.createTreeWalker(saved.commonAncestorContainer, NodeFilter.SHOW_TEXT);
      let node: Node | null = saved.commonAncestorContainer.nodeType === Node.TEXT_NODE ? saved.commonAncestorContainer : walker.nextNode();
      for (; node; node = walker.nextNode()) if (saved.intersectsNode(node) &&
        (node !== saved.startContainer || saved.startOffset < (node.textContent?.length ?? 0)) &&
        (node !== saved.endContainer || saved.endOffset > 0) && node.parentElement) nodes.push(node.parentElement);
    }
    const styles = (nodes.length ? nodes : [content]).map(node => getComputedStyle(node));
    const common = <T>(values: T[]) => values.every(value => value === values[0]) ? values[0] : undefined;
    const family = (saved.collapsed ? pendingFont : undefined) ?? common(styles.map(style => style.fontFamily.split(',')[0].trim().replace(/^["']|["']$/g, '')));
    const pointSize = (saved.collapsed ? pendingPointSize : undefined) ?? common(styles.map(style => parseFloat(style.fontSize)));
    ink.update(common(styles.map(s=>cssInk(s.color))));
    highlight.update(common(styles.map(s=>cssInk(s.backgroundColor))));
    if (document.activeElement !== font) font.value = family ?? '';
    if (document.activeElement !== size) size.value = pointSize?.toString() ?? '';
    font.placeholder = family === undefined ? '混合字体' : '字体';
    size.placeholder = pointSize === undefined ? '混合' : '字号';
    const bold = common(styles.map(style => Number(style.fontWeight) >= 600 || style.fontWeight === 'bold'));
    const italic = common(styles.map(style => /italic|oblique/.test(style.fontStyle)));
    const underline = common((nodes.length ? nodes : [content]).map(node => {
      for (let ancestor: HTMLElement | null = node; ancestor && content.contains(ancestor); ancestor = ancestor.parentElement)
        if (getComputedStyle(ancestor).textDecorationLine.includes('underline')) return true;
      return false;
    }));
    for (const [command, value] of [['bold', bold], ['italic', italic], ['underline', underline]] as const) {
      const state = (saved.collapsed ? pendingMarks.get(command) : undefined) ?? value;
      toggles.get(command)?.setAttribute('aria-pressed', state === undefined ? 'mixed' : String(state));
    }
    alignment.value = align ?? 'left';
  };
  const remember = () => {
    const selection = window.getSelection();
    if (selection?.rangeCount && selection.anchorNode && selection.focusNode &&
      content.contains(selection.anchorNode) && content.contains(selection.focusNode)) {
      const next = selection.getRangeAt(0);
      if (saved && (next.startContainer !== saved.startContainer || next.startOffset !== saved.startOffset || !next.collapsed)) {
        pendingMarks.clear();
        pendingFont = pendingPointSize = undefined;
      }
      saved = next.cloneRange();
    }
    sync();
  };
  const apply = (command: string, value?: string) => {
    remember();
    content.focus();
    const selection = window.getSelection();
    if (saved && content.contains(saved.commonAncestorContainer) && selection) {
      selection.removeAllRanges();
      selection.addRange(saved);
    }
    document.execCommand(command, false, value);
    restoreHighlights();
    remember();
    if (saved?.collapsed) {
      if (command === 'fontName') pendingFont = value;
      else if (command === 'fontSize') pendingPointSize = Number(size.value);
      else if (toggles.has(command)) pendingMarks.set(command, document.queryCommandState(command));
      sync();
    }
  };
  const button = (label: string, title: string, action: () => void) => {
    const control = document.createElement('button');
    control.type = 'button';
    control.textContent = label;
    control.title = title;
    control.setAttribute('aria-label', title);
    control.onpointerdown = event => event.preventDefault();
    control.onclick = action;
    toolbar.append(control);
    return control;
  };
  const font = document.createElement('input');
  font.placeholder = '字体';
  font.setAttribute('aria-label', '文本框字体');
  font.onchange = () => { if (textFont.test(font.value.trim())) apply('fontName', font.value.trim()); };
  const size = document.createElement('input');
  Object.assign(size, { type: 'number', min: '7', max: '144', placeholder: '字号' });
  if(floating){size.min='9';size.max='48';}
  size.setAttribute('aria-label', floating?'拍位文字字号':'文本框字号');
  let pendingSize = '';
  const resolveSize = () => {
    for (const node of content.querySelectorAll<HTMLElement>('font[size="7"]')) {
      node.removeAttribute('size');
      node.style.fontSize = pendingSize + 'px';
    }
  };
  size.onchange = () => {
    if (!size.value || !size.checkValidity()) return;
    pendingSize = size.value;
    apply('fontSize', '7');
    resolveSize();
    sync();
  };
  content.oninput = () => { if (pendingSize) resolveSize(); sync(); };
  const alignment = document.createElement('select');
  alignment.setAttribute('aria-label', '对齐');
  for (const [label, value] of [['左对齐', 'left'], ['居中', 'center'], ['右对齐', 'right']] as const)
    alignment.add(new Option(label, value));
  alignment.onchange = () => { content.style.textAlign = align = alignment.value as PageObject['align'] ?? 'left'; content.focus(); };
  toolbar.append(fontPicker(font), size);
  toggles.set('bold', button('B', '粗体', () => apply('bold')));
  toggles.set('italic', button('I', '斜体', () => apply('italic')));
  toggles.set('underline', button('U', '下划线', () => apply('underline')));
  sizeChoices(size);
  const ink=inkControl('文字颜色',color=>apply('foreColor',color??'#171a19'),'A');
  const highlight=inkControl('文字底色',color=>apply('hiliteColor',color??'transparent'),'▧',true);
  toolbar.append(ink.button,highlight.button,alignment);
  const finish = (save = true) => {
    if (closed) return;
    const value = save ? { runs: readRuns(content), align } : undefined;
    if(floating&&value&&value.runs.reduce((n,r)=>n+r.text.length,0)>300){
      content.focus();
      content.setAttribute('aria-invalid','true');
      let message=panel.querySelector('output');
      if(!message){message=document.createElement('output');panel.append(message);}
      message.textContent='拍位文字最多 300 字，请缩短文字或改用文本框。';
      content.addEventListener('input',()=>{message.remove();content.removeAttribute('aria-invalid');},{once:true});
      return;
    }
    closed = true;
    document.removeEventListener('selectionchange', remember);
    document.removeEventListener('pointerdown', outside, true);
    window.removeEventListener('resize', position);
    document.removeEventListener('scroll', position, true);
    panel.remove();
    close(value && JSON.stringify([value.runs, value.align ?? 'left']) !== original ? value : undefined);
  };
  button('完成', '完成编辑', () => finish());
  button('取消', '取消编辑', () => finish(false));
  const outside = (event: PointerEvent) => {
    if (panel.contains(event.target as Node))return;
    finish();
    if(!closed){event.preventDefault();event.stopImmediatePropagation();}
  };
  const position = () => {
    const box = anchor.getBoundingClientRect();
    const scale = Math.abs(anchor.getScreenCTM()?.a ?? 1);
    panel.style.left = Math.max(0, box.left) + 'px';
    panel.style.top = Math.max(0, box.top) + 'px';
    panel.style.width = Math.max(1, box.width / scale) + 'px';
    if(floating){
      const width=Math.min(310,innerWidth-24);
      panel.style.width=width/scale+'px';
      panel.style.left=Math.max(6,Math.min(innerWidth-width-8,box.left))+'px';
      panel.style.top=Math.max(88,Math.min(innerHeight-90,box.top-26*scale))+'px';
    }
    content.style.transform='scale('+scale+')';
    const r=content.getBoundingClientRect();
    toolbar.style.left=Math.max(5,Math.min(r.left,innerWidth-toolbar.offsetWidth-6))+'px';
    toolbar.style.top=Math.max(4,Math.min(innerHeight-toolbar.offsetHeight-6,r.bottom+toolbar.offsetHeight+10<innerHeight?r.bottom+5:r.top-toolbar.offsetHeight-5))+'px';
  };
  content.onpaste = event => {
    event.preventDefault();
    document.execCommand('insertText', false, event.clipboardData?.getData('text/plain').slice(0, 24000));
  };
  panel.onkeydown = event => {
    event.stopPropagation();
    if (event.isComposing) return;
    if (event.key === 'Escape' || event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      finish(event.key !== 'Escape');
    }
  };
  // Chromium's editing commands sometimes write an inline style attribute that the
  // offline document's security policy blocks. Reapply only the validated color.
  function restoreHighlights(){
    for(const node of content.querySelectorAll<HTMLElement>('[style*="background-color"]')){
      if(node.style.backgroundColor)continue;
      const raw=node.getAttribute('style')?.match(/(?:^|;)\s*background-color:\s*(rgb\([\d, ]+\))\s*(?:;|$)/i)?.[1];
      const color=raw&&cssInk(raw);
      if(color)node.style.backgroundColor=color;
    }
  }
  content.addEventListener('input',restoreHighlights);
  content.addEventListener('input',position);
  document.body.append(panel);
  position();
  original = JSON.stringify([readRuns(content), align ?? 'left']);
  content.focus({ preventScroll: true });
  const start = document.createRange();
  const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
  let tail: Node | null = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) tail = node;
  if (tail) start.setStart(tail, tail.textContent?.length ?? 0);
  else { start.selectNodeContents(content); start.collapse(false); }
  window.getSelection()?.removeAllRanges();
  window.getSelection()?.addRange(start);
  remember();
  document.addEventListener('selectionchange', remember);
  document.addEventListener('pointerdown', outside, true);
  window.addEventListener('resize', position);
  document.addEventListener('scroll', position, true);
  return { finish, position };
}

function readRuns(root: HTMLElement) {
  const runs: TextStyleRun[] = [];
  let remaining = 24000;
  const append = (text: string, face: Omit<TextStyleRun, 'text'>) => {
    if (!text || !remaining || runs.length >= 4000) return;
    const safe = text.slice(0, remaining);
    remaining -= safe.length;
    const previous = runs.at(-1);
    if (previous && previous.font === face.font && previous.size === face.size && previous.bold === face.bold &&
      previous.italic === face.italic && previous.color===face.color && previous.background===face.background && previous.underline === face.underline) previous.text += safe;
    else runs.push({ ...face, text: safe });
  };
  const visit = (node: Node, inherited: Omit<TextStyleRun, 'text'>) => {
    if (node.nodeType === Node.TEXT_NODE) { append(node.textContent ?? '', inherited); return; }
    if (!(node instanceof HTMLElement)) return;
    if (node.tagName === 'BR') { append('\n', inherited); return; }
    const block = ['DIV', 'P'].includes(node.tagName) && node !== root;
    if (block && runs.length && !runs.at(-1)!.text.endsWith('\n')) append('\n', inherited);
    const css = getComputedStyle(node);
    const font = css.fontFamily.split(',')[0].trim().replace(/^["']|["']$/g, '');
    const size = Number.parseFloat(css.fontSize);
    const color=node!==root&&(node.style.color||node.hasAttribute('color'))?cssInk(css.color):inherited.color;
    const background=node!==root&&node.style.backgroundColor?cssInk(css.backgroundColor):inherited.background;
    const face = {color,background,font: textFont.test(font) ? font : undefined, size: size >= 7 && size <= 144 ? size : undefined,
      bold: Number(css.fontWeight) >= 600 || css.fontWeight === 'bold',
      italic: css.fontStyle === 'italic', underline: inherited.underline || css.textDecorationLine.includes('underline') };
    for (const child of node.childNodes) visit(child, face);
  };
  visit(root, {});
  if (runs.at(-1)?.text === '\n' && root.innerHTML === '<br>') return [];
  return runs;
}
