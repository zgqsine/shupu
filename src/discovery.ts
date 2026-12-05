import { keyName } from './shortcuts.js';
import type { Shortcut, ShortcutScope } from './shortcuts.js';

const depths = ['入门', '进阶', '深度'] as const;
const topics = ['录入', '选区', '节奏', '音高', '歌词', '符号', '声部', '版面', '结构', '播放', '文件', '导出', '界面'] as const;
type Topic = typeof topics[number];
type Inspiration = [depth: 1 | 2 | 3, topics: Topic[], title: string, detail: string];
const inspirations: Inspiration[] = [
  [1, ['录入', '音高', '节奏'], '只改音高', '用音符输入按钮右边的箭头选「仅改音高」。原有时值和附点会保留，右方向键可以跳过一个音。'],
  [1, ['界面', '符号'], '找命令和找符号', '最上方可搜索命令、快捷键和菜单名。找某个谱面符号时，也可以用符号面板的搜索框。'],
  [2, ['录入', '节奏', '选区'], '把节奏套给另一段旋律', '选同一声部的一段音符，执行「复制节奏」，再点目标起音执行「粘贴节奏」。它有独立于普通复制的剪贴板。'],
  [3, ['录入', '节奏'], '缩短前音，让后音补齐', '常规编辑时按住 Shift 点更短的时值。若同小节中紧接着另一个音，后音可向前延长，结束拍位保持原样。'],
  [2, ['录入', '符号'], '让下一音自动带上记号', '在音符输入状态先点顿音、力度或换气记号。移动录入点或换声部后，待用记号仍会留给下一个录入的音。'],
  [2, ['录入', '音高', '界面'], '把三点、四点八度按钮显示出来', '打开记谱栏末尾的齿轮，在「记谱」中点亮相应的眼睛。上三点、上四点、下三点、下四点默认隐藏。'],
  [1, ['界面', '录入', '播放'], '精简工具栏', '齿轮中可分别调整记谱和播放按钮。隐藏某个按钮后，仍可使用原有快捷键。也能增删分隔线和调整顺序。'],
  [2, ['选区', '界面'], '左右两种框选', '用右键从左向右拖，完整框住的元素才会选中；从右向左拖，边框碰到即选中。'],
  [1, ['选区', '节奏'], '只框选音乐选段', '按住 Shift 用左键拖过音符和休止符。也可以用 Shift 加方向键扩选，用 Ctrl+Shift 加方向键扩大到小节或声部。'],
  [2, ['选区', '节奏'], '用增时线作为选区端点', '数字和增时线能独立点选。要选到延续音的后半部分，可以直接从增时线开始或结束选区。'],
  [1, ['选区', '界面', '声部'], '确认选区覆盖哪些声部', '底栏和属性区会列出实际选中的元素类型、声部以及拍位范围。跨声部扩选后可以先看一眼再操作。'],
  [2, ['选区', '符号', '歌词'], '一次找到同类记号', '先选中一个元素，再打开「选择相似元素」。可按元素类型和范围筛选，适合集中检查力度、歌词或其他记号。'],
  [3, ['选区', '结构', '文件'], '连调号、拍号和反复一起复制', '选中源小节后用「编辑 → 复制整小节和调拍反复」。点目标小节开头，再用普通粘贴。'],
  [2, ['节奏', '结构'], '谱面拍号和实际拍数可以不同', '在小节属性分别填写谱面拍号和实际拍号，适合弱起、末小节补足或插入不完整小节。'],
  [3, ['节奏', '录入'], '在多连音里再做一组多连音', '在现有组内选择边界合适的区间，使用自定义多连音。区间要能完整容纳新组。'],
  [3, ['节奏', '版面'], '局部改减时线', '选连接右侧的数字，在「减时线属性」设断开、独立或只接前几层。拍号和实际时值保持原样。'],
  [2, ['音高', '结构'], '改调号时先决定什么保持原样', '双击标题区调号。可选保留简谱数字、改绝对音高，也可以保留绝对音高、重新计算简谱数字。'],
  [3, ['音高', '录入', '声部'], '录入八度与无点八度分开设', '在声部设置里，默认输入八度影响录入，无点显示八度决定哪一组数字不加点。常用于男声和不同音区的器乐。'],
  [3, ['音高', '符号'], '强制印出提示性升降号', '选中音符数字，在属性里勾选「强制显示升降号」。适合在可能误读的位置补一个提示。'],
  [1, ['歌词', '录入'], '直接把一段歌词粘到谱上', '进入谱面填词后粘贴纯文本。中文间的空格和换行不会占唱位，英文的连续空白只分一次词。'],
  [2, ['歌词', '录入'], '在一个数下写多个字', '填词时按住锁定唱位的键，默认是 Tab。可以给同一音写几个字，或输入真正的词内连字符。'],
  [3, ['歌词', '符号'], '决定连音线内哪些音可以放词', '选中连音线，在属性的「歌词导航」切换逐音或只停首音，适合一个连音组内仍要分开唱字的地方。'],
  [2, ['歌词', '录入'], '局部插空或收回歌词位', '在词边界使用插空或前移歌词命令，默认是 Shift+Insert 和适用位置的 Shift+Backspace。后续词会在同一声部移动。'],
  [2, ['歌词', '文件'], '把谱面歌词整理成纯文本', '「编辑 → 复制歌词为纯文本」可以先预览。多行歌词各占一行，适合核对词稿。'],
  [2, ['符号', '版面'], '让线段换长弧或短弧', '选同音线或连音线，在属性里设「自动」「长弧」或「短弧」。音符与端点继续保持关联。'],
  [3, ['符号', '版面'], '移动图形，同时保留音乐锚点', '普通拖动线条端点会换锚点。按 Alt 拖动线身、方柄或支持的记号，只调整呈现位置。'],
  [3, ['符号', '版面'], '只给几枚重叠记号换层', '选中记号，在属性里上移或下移一层。全局优先级可以在「偏好设置 → 记号顺序」另行调整。'],
  [3, ['符号', '版面', '播放'], '让力度记号自行对齐或脱离一组', '同一声部的力度与渐变线在相接或音符相邻时会对齐，隔着休止不对齐。可在相关记号的属性里解除对齐。'],
  [3, ['符号', '播放'], '全谱只让一条重叠的渐变速度线发声', '多声部可以各印 rit.，重叠的速度线只让其中一条影响播放。打开另一条的「影响播放」可切换实际生效的线。'],
  [3, ['符号', '结构', '播放'], '让谱面和弦文字与实际和弦不同', '选和弦代号，在属性填写可识别的「实际和弦」。例如保留用户习惯的谱面拼写，同时记录可识别的音乐内容。'],
  [2, ['符号', '文件'], '把独家技法符号带到另一份谱', '通过符号面板的「符号库」导入 SVG，或把多个自定义符号导出为符号包。谱上已用的自定义图形随工程保存。'],
  [2, ['声部', '录入'], '把同一拍的叠音拆成临时声部', '选中叠音，在「编辑」使用「叠音拆成独立声部」。反向合并时会先核对所选声部的节奏。'],
  [3, ['声部', '节奏', '结构'], '只在某一个音后拆开临时分部段', '点临时分部内的数字，再用「格式 → 在此音后切分临时声部段」。长音拆写时以数字所在拍结束处为准。'],
  [3, ['声部', '结构'], '只删除其中一条临时声部的片段', '选精确范围后用「删除临时声部」或 Shift+Delete。包括临时分部中的主线；剩一条线时会回到单声部显示。'],
  [2, ['声部', '版面'], '只在当前谱行隐藏某声部', '在版面面板切换该声部的本行显示、隐藏或服从全局。双击声部行的非按钮区可跳到声部设置。'],
  [2, ['声部', '版面', '文件'], '分谱独立排版，音乐一起改', '从「文件 → 关联分谱」新建分谱。分谱卡片可关闭后再打开。想让内容也独立时，另存为独立谱。'],
  [3, ['版面', '声部'], '只改一页的间距', '在版面栏选当前页并设页面覆盖，留空的项目仍继承全谱样式。重新分页后可以核对覆盖对应的页码。'],
  [3, ['版面', '结构'], '从指定小节起按编号换行', '「格式 → 换行规则」可指定起点和间隔，并选择按实际小节数或谱面小节号计算。'],
  [2, ['版面', '结构'], '给满意的谱行锁行', '「格式 → 锁定当前谱行或选段」可锁住这段谱的断行。随后仍可只对选区解除锁行。'],
  [2, ['版面', '文件'], '把样式带到下一个工程', '样式窗口可导出 .shupustyle，也可将当前谱面样式设为偏好中的默认。两种方式分别适合分享样式和自己反复使用。'],
  [3, ['版面', '符号', '导出'], '分别控制印不印和占不占位置', '属性中的「可见」与「参与排版」分开。元素可保留作校订，同时选择它对成品与避让的影响。'],
  [1, ['界面', '版面'], '单页、双页和横排', '底部缩放下拉可直接适应单页或双页。选横排后，「适应页面」按页高计算。百分比框也能直接输入数值。'],
  [2, ['播放', '声部', '选区'], '只听所选元素所属的声部', '在播放栏开启「独」，再选涉及的声部。原本混音台的静音、独听和电平设置继续有效。'],
  [2, ['播放', '选区'], '播放中直接跳到这一拍', '播放时点选能对应拍位的谱面元素，播放线会跳到对应位置并继续播放。'],
  [1, ['播放', '界面'], '暂停和回位各有用途', '暂停会保留播到的进度。停止会回到起播位置；非播放时使用回位，则把下次起播位置设到焦点。'],
  [2, ['播放', '结构'], '按实际顺序指定循环小节', '在播放设置填循环起止小节，使用小节在工程里的顺序。谱面小节号有跳号、重号或自定义时，仍按实际顺序填。'],
  [3, ['播放', '声部'], '保持每音音量，或保持叠加总音量', '声部设置右侧的音量图标可切换这两种混音方式。叠音和临时分部同时发声时，这个差别最明显。'],
  [2, ['播放', '文件'], '给声部换 SF2 音色', '在混音台导入 SoundFont 并选择预设。工程保留预设引用；换电脑时可重新导入原音色库。'],
  [2, ['播放', '导出', '声部'], '只输出想练的声部', '导出 MIDI、WAV 或 MP3 时，默认按混音台的音量、音色、静音和独听输出，也可直接选「指定声部」。'],
  [2, ['结构', '文件', '播放'], '从导入警告直接定位', '导入 MusicXML 后，可点带位置的提示跳到对应小节。也可用「格式 → 小节导航与校对」查看反复和跳转。'],
  [1, ['文件'], '另存为和生成副本的区别', '另存为会用新版本替换当前卡片。生成副本会保留原卡片，并切换到旁边新建的副本。'],
  [2, ['文件', '界面'], '在另一台电脑沿用快捷键与偏好', '快捷键和偏好分别可以导出、导入。导入后先检查显示的结果，再点击「应用」。'],
  [1, ['界面', '文件', '导出'], '在手册里定位再带走全文', '手册标题栏可搜索，右侧滚动轨道会标出命中位置。可用大纲跳到章节，也可导出整本 Markdown 或 PDF。']
];

interface CommandSearchEntry extends Pick<Shortcut, 'id' | 'name' | 'run' | 'enabled'> {
  scopes?: ShortcutScope[];
  search?: string;
}
type Filters = { depths: Set<Inspiration[0]>; topics: Set<Topic> };
const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id)! as T;

function tokens(query: string) {
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

function place(popup: HTMLElement, anchor: HTMLElement, alignRight = false) {
  const box = anchor.getBoundingClientRect();
  const width = popup.getBoundingClientRect().width;
  popup.style.left = Math.max(8, Math.min(alignRight ? box.right - width : box.left, innerWidth - width - 8)) + 'px';
  popup.style.top = box.bottom + 6 + 'px';
}

export function mountCommandSearch(entries: CommandSearchEntry[], keys: (id: string) => string[], scope: () => ShortcutScope, focusScore: () => void) {
  const input = byId<HTMLInputElement>('command-query');
  const popup = byId('command-popup');
  const results = byId('command-results');
  const empty = byId('command-empty');
  const options = new Map<string, CommandSearchEntry>();
  let active = -1;

  const unavailableReason = (entry: CommandSearchEntry) => {
    if (entry.scopes && !entry.scopes.includes(scope())) return '需处于适用的编辑模式';
    if (entry.enabled?.() !== false) return '';
    if (entry.id === 'paste' || entry.id === 'paste-rhythm') return '先复制内容，再选择粘贴位置';
    if (entry.id === 'copy-rhythm') return '请选择单声部的连续音符或休止';
    if (entry.id === 'undo' || entry.id === 'redo') return entry.id === 'undo' ? '没有可撤销的操作' : '没有可重做的操作';
    return '当前选区或状态不适用';
  };
  function close() {
    popup.hidePopover();
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }
  function run(entry: CommandSearchEntry) {
    if (unavailableReason(entry)) return;
    close();
    input.value = '';
    focusScore();
    entry.run();
  }
  function select(index: number, reveal = false) {
    const rows = [...results.children] as HTMLElement[];
    active = index;
    rows.forEach((row, i) => row.setAttribute('aria-selected', String(i === index)));
    if (rows[index]) {
      input.setAttribute('aria-activedescendant', rows[index].id);
      if (reveal) rows[index].scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  }
  function draw() {
    const query = tokens(input.value);
    if (!query.length) { close(); return; }
    const phrase = query.join(' ');
    const rows = entries.map(entry => {
      const bound = keys(entry.id);
      const hint = bound.map(key => keyName(key, entry.id)).join(' / ');
      const name = entry.name.toLowerCase();
      const searchable = [name, entry.search, hint, ...bound, ...bound.map(key => key.replaceAll('+', ' '))].join(' ').toLowerCase();
      return { entry, hint, name, searchable };
    }).filter(item => query.every(term => item.searchable.includes(term)))
      .map(item => ({ ...item, reason: unavailableReason(item.entry) }))
      .sort((a, b) => Number(!b.reason) - Number(!a.reason) ||
        Number(b.name === phrase) - Number(a.name === phrase) ||
        Number(b.name.startsWith(phrase)) - Number(a.name.startsWith(phrase)));
    options.clear();
    results.replaceChildren(...rows.map(({ entry, hint, reason }, index) => {
      const available = !reason;
      const row = document.createElement('div');
      row.className = 'command-result';
      row.id = 'command-option-' + index;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-disabled', String(!available));
      row.dataset.commandId = entry.id;
      options.set(entry.id, entry);
      const name = document.createElement('span');
      name.textContent = entry.name;
      const extra = document.createElement(available ? 'kbd' : 'small');
      extra.textContent = available ? hint : [hint, reason].filter(Boolean).join(' · ');
      row.append(name, extra);
      return row;
    }));
    empty.hidden = !!rows.length;
    if (!popup.matches(':popover-open')) popup.showPopover();
    place(popup, input);
    popup.scrollTop = 0;
    input.setAttribute('aria-expanded', 'true');
    select(rows.findIndex(row => !row.reason));
  }
  input.addEventListener('focus', draw);
  input.addEventListener('input', draw);
  input.addEventListener('keydown', event => {
    if (event.isComposing || !popup.matches(':popover-open')) return;
    if (event.key === 'Escape') { event.preventDefault(); close(); focusScore(); return; }
    if (event.key === 'Tab') { close(); return; }
    if (event.key === 'Enter') {
      const id = (results.children[active] as HTMLElement | undefined)?.dataset.commandId;
      if (id) run(options.get(id)!);
      event.preventDefault();
    }
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      const available = [...results.children].flatMap((row, i) => row.getAttribute('aria-disabled') === 'true' ? [] : [i]);
      if (available.length) {
        const next = available.indexOf(active) + (event.key === 'ArrowUp' ? -1 : 1);
        select(available[(next + available.length) % available.length], true);
      }
      event.preventDefault();
    }
  });
  results.addEventListener('pointerdown', event => {
    if (event.target instanceof Element && event.target.closest('.command-result')) event.preventDefault();
  });
  results.addEventListener('click', event => {
    const row = (event.target as Element).closest<HTMLElement>('.command-result');
    if (!row?.dataset.commandId) return;
    event.stopPropagation();
    run(options.get(row.dataset.commandId)!);
  });
  document.addEventListener('pointerdown', event => {
    if (event.target !== input && !popup.contains(event.target as Node)) close();
  }, true);
  document.addEventListener('focusin', event => {
    if (event.target !== input && !popup.contains(event.target as Node)) close();
  });
  window.addEventListener('resize', () => {
    if (popup.matches(':popover-open')) place(popup, input);
  });
}

function matches([depth, categories, title, detail]: Inspiration, filters: Filters, words: string[]) {
  const searchable = [title, detail, ...categories, '深度 ' + depth, depths[depth - 1]].join(' ').toLowerCase();
  return (!filters.depths.size || filters.depths.has(depth)) &&
    (!filters.topics.size || categories.some(topic => filters.topics.has(topic))) &&
    words.every(word => searchable.includes(word));
}
function inspirationLabel([depth, categories]: Inspiration) {
  return ['深度 ' + depth + ' · ' + depths[depth - 1], categories.join('、')];
}
function writeInspiration(host: HTMLElement, [, , title, detail]: Inspiration) {
  const heading = document.createElement('strong');
  heading.textContent = title;
  const text = document.createElement('p');
  text.textContent = detail;
  host.replaceChildren(heading, text);
}

export function mountInspirations() {
  const random = byId<HTMLButtonElement>('inspiration-random');
  const options = byId('inspiration-options');
  const popup = byId('inspiration-popup');
  const tip = byId('inspiration-tip');
  const preview = byId('inspiration-preview');
  const controls = popup.querySelector<HTMLElement>('.inspiration-controls')!;
  const browser = byId<HTMLDialogElement>('inspiration-browser');
  const query = byId<HTMLInputElement>('inspiration-query');
  const rows = byId('inspiration-rows');
  const count = byId('inspiration-count');
  const filtered = byId<HTMLButtonElement>('inspiration-filtered');
  const filters: Filters = { depths: new Set(), topics: new Set() };
  const unfiltered: Filters = { depths: new Set(), topics: new Set() };
  const widgets: HTMLInputElement[] = [];
  let last: Inspiration | undefined;

  function draw() {
    const found = inspirations.filter(item => matches(item, filters, tokens(query.value)));
    rows.replaceChildren(...found.map(item => {
      const row = document.createElement('tr');
      writeInspiration(row.insertCell(), item);
      const cell = row.insertCell();
      const [depth, categories] = inspirationLabel(item);
      cell.textContent = depth;
      const tags = document.createElement('small');
      tags.textContent = categories;
      cell.append(tags);
      return row;
    }));
    count.textContent = found.length ? `${found.length} / ${inspirations.length} 条灵感` : '没有符合搜索与筛选条件的灵感。';
    filtered.disabled = !inspirations.some(item => matches(item, filters, []));
  }
  function addGroup<T extends string | number>(host: HTMLElement, title: string, set: Set<T>, choices: [T, string][]) {
    const group = document.createElement('fieldset');
    const legend = document.createElement('legend');
    legend.textContent = title;
    const choicesRow = document.createElement('div');
    choicesRow.className = 'inspiration-filter-choices';
    group.append(legend, choicesRow);
    for (const [value, caption] of choices) {
      const label = document.createElement('label');
      const control = document.createElement('input');
      control.type = 'checkbox';
      control.dataset.group = title;
      control.value = String(value);
      control.onchange = () => {
        if (control.checked) set.add(value);
        else set.delete(value);
        for (const peer of widgets) if (peer.dataset.group === title && peer.value === control.value) peer.checked = control.checked;
        draw();
      };
      widgets.push(control);
      label.append(control, caption);
      choicesRow.append(label);
    }
    host.append(group);
  }
  for (const host of [byId('inspiration-quick-filters'), byId('inspiration-browser-filters')]) {
    addGroup(host, '深度', filters.depths, depths.map((name, i) => [(i + 1) as Inspiration[0], (i + 1) + ' ' + name]));
    addGroup(host, '类别', filters.topics, topics.map(topic => [topic, topic]));
  }
  function showCard(host: HTMLElement, criteria: Filters) {
    const pool = inspirations.filter(item => matches(item, criteria, []));
    const choices = pool.length > 1 ? pool.filter(item => item !== last) : pool;
    if (!choices.length) return;
    const item = last = choices[Math.floor(Math.random() * choices.length)];
    const [depth, categories] = item;
    writeInspiration(host, item);
    const heading = document.createElement('small');
    heading.textContent = ['灵感', depths[depth - 1], categories.join('/')].join(' · ');
    host.prepend(heading);
    return true;
  }
  function placeFilters() {
    const anchor = options.getBoundingClientRect();
    const width = popup.getBoundingClientRect().width;
    const left = anchor.right - controls.getBoundingClientRect().width;
    popup.style.left = Math.max(8, Math.min(left, innerWidth - width - 8)) + 'px';
    popup.style.top = anchor.bottom + 6 + 'px';
  }
  random.addEventListener('pointerdown', event => { if (event.button === 0) event.preventDefault(); });
  random.onclick = () => {
    popup.hidePopover();
    if (!showCard(tip, unfiltered)) return;
    if (!tip.matches(':popover-open')) tip.showPopover();
    place(tip, random);
  };
  filtered.onclick = () => {
    if (!showCard(preview, filters)) return;
    preview.hidden = false;
    placeFilters();
  };
  byId('inspiration-all').onclick = () => {
    popup.hidePopover();
    query.value = '';
    draw();
    browser.showModal();
    query.focus();
  };
  byId('inspiration-close').onclick = () => browser.close();
  query.oninput = () => {
    rows.closest('.inspiration-list')?.scrollTo(0, 0);
    draw();
  };
  document.addEventListener('pointerdown', event => {
    if (!tip.contains(event.target as Node)) tip.hidePopover();
  }, true);
  // Programmatic clicks and keyboard activation don't send a pointer event.
  document.addEventListener('click', event => {
    if (!random.contains(event.target as Node) && !tip.contains(event.target as Node)) tip.hidePopover();
  }, true);
  popup.addEventListener('toggle', () => {
    if (popup.matches(':popover-open')) placeFilters();
    else preview.hidden = true;
  });
  for (const control of [random, options, popup]) control.addEventListener('keydown', event => {
    if (event.key === 'Escape' && popup.matches(':popover-open')) {
      event.preventDefault();
      popup.hidePopover();
      options.focus();
    }
    event.stopPropagation();
  });
  window.addEventListener('resize', () => {
    if (popup.matches(':popover-open')) placeFilters();
    if (tip.matches(':popover-open')) place(tip, random);
  });
  draw();
}
