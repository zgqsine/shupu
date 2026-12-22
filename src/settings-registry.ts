// A missing key always selects the owning component's built-in defaults.
// Group names and backup membership are shared by reset, export and import.
const reloaders:((ids:Set<string>)=>void)[]=[];
export function onSettingsReload(fn:(ids:Set<string>)=>void){reloaders.push(fn);}
export function reloadSettings(ids:Set<string>){for(const fn of reloaders)fn(ids);}

export type BackupPart = 'settings' | 'personal' | 'symbols' | 'banks';
type Spec = { id: string; label: string; keys: string[]; part?: BackupPart; warning?: string; legacy?: string[] };
export const groups: { title: string; recommended?: boolean; items: Spec[] }[] = [
  { title: '工作区与界面', recommended: true, items: [
    {id:'docks',label:'停靠与浮动面板布局',keys:['shupu-docks-v2'],part:'settings'},
    {id:'windows',label:'弹窗位置、大小与自动高度',keys:['shupu-workspace-layout-v1'],legacy:['choral-jianpu-workspace-layout-v1'],part:'settings'},
    {id:'nav',label:'导航与校对栏宽',keys:['shupu-nav-columns'],part:'settings'},
    {id:'shapes',label:'形状面板位置、大小与放置模式',keys:['draw-mode','draw-floating','draw-box'],part:'settings'}
  ]},
  { title: '工具栏', recommended: true, items: [
    {id:'notation',label:'记谱工具栏',keys:['shupu-toolbar-layout-v1'],part:'settings'},
    {id:'playback',label:'播放工具栏',keys:['shupu-toolbar-layout-v1'],part:'settings'}
  ]},
  { title: '符号面板', recommended: true, items: [
    {id:'palette',label:'各栏排列顺序',keys:['jianpu-palette-order'],part:'settings'},
    {id:'order',label:'栏内顺序与「更多」分配',keys:['shupu-palette-symbol-order'],part:'settings'},
    {id:'customOrder',label:'自定义分区内的符号顺序',keys:['shupu-palette-symbol-order'],part:'settings'},
    {id:'recentBar',label:'最近使用栏显示设置',keys:['shupu-recent-visible'],part:'settings'}
  ]},
  { title: '播放与导出', recommended: true, items: [
    {id:'click',label:'节拍器音量',keys:['shupu-click-level'],part:'settings'},
    {id:'format',label:'上次导出格式',keys:['shupu-last-export-format'],part:'settings'},
    {id:'audio',label:'WAV 与 MP3 导出参数',keys:['shupu-audio-options'],part:'settings'}
  ]},
  { title: '个人设置', items: [
    {id:'prefs',label:'偏好设置（含新建乐谱默认样式）',keys:['shupu-preferences-v1'],part:'settings'},
    {id:'shortcuts',label:'快捷键设置',keys:['shupu-shortcuts-v1'],legacy:['choral-jianpu-shortcuts-v1'],part:'settings'}
  ]},
  { title: '使用记录', items: [
    {id:'recentSymbols',label:'最近使用的符号',keys:['shupu-recents'],part:'personal'},
    {id:'recentFonts',label:'最近使用的字体',keys:['shupu-font-history-v1'],part:'personal'},
    {id:'colors',label:'最近使用的颜色',keys:['shupu-recent-colors'],part:'personal'}
  ]},
  { title: '个人收藏', items: [
    {id:'stars',label:'收藏的符号（含自定义）',keys:['shupu-native-favorites'],part:'personal'},
    {id:'fonts',label:'收藏的字体',keys:['shupu-font-stars-v1'],part:'personal'}
  ]},
  { title: '个人资源', items: [
    {id:'symbols',label:'自定义符号及分区',keys:[],legacy:['shupu-symbols-v1'],part:'symbols',warning:'移除本机符号库及其中的收藏。已写入乐谱的图形保留。'},
    {id:'banks',label:'导入的 SF2 音色库',keys:[],part:'banks',warning:'使用这些音色的乐谱将改用内置音色播放，直至重新导入。'}
  ]},
  { title: '工作记录与自动恢复', items: [
    {id:'sessions',label:'上次打开的乐谱与工作状态',keys:[],warning:'移除各工作区最近一次自动保存的乐谱。当前打开的卡片保留在内存中。'},
    {id:'history',label:'历史快照与旧版恢复记录',keys:[],legacy:['shupu-documents-v2','shupu-documents-v1','choral-jianpu-documents-v1','shupu-autorecovery-v1','choral-jianpu-autorecovery-v1'],warning:'删除历史版本及旧版自动恢复记录。磁盘上的工程文件不受影响。'}
  ]}
];
export const specs = groups.flatMap(group => group.items);
export const allIds = specs.map(item=>item.id);
export const preferredIds = groups.filter(g=>g.recommended).flatMap(g=>g.items.map(i=>i.id));
export const backupParts: [BackupPart,string][] = [
  ['settings','设置与界面布局'], ['personal','收藏和使用记录'], ['symbols','自定义符号库'], ['banks','外部 SF2 音色库']
];
export function profileKeys(parts: Set<BackupPart>, more: string[]) {
  const keys = new Set(specs.filter(s=>s.part && parts.has(s.part)).flatMap(s=>s.keys));
  if (parts.has('settings')) for (const group of more) keys.add('shupu.more.'+group);
  return [...keys];
}
export type Changes = Map<string, string|null>;
// These pairs have independent controls but share a serialized object.
const sharedFields = [
  { key:'shupu-toolbar-layout-v1', ids:['notation','playback'], owner:(name:string)=>name },
  { key:'shupu-palette-symbol-order', ids:['customOrder','order'], owner:(name:string)=>name.startsWith('custom:')?'customOrder':'order' }
];
export function localChanges(selected: Set<string>, store: Storage, recoveryPrefix: string) {
  const changes: Changes = new Map();
  const reset = (k:string) => { if(store.getItem(k)!==null)changes.set(k,null); };
  for (const s of specs) if (selected.has(s.id)) [...s.keys,...s.legacy??[]].forEach(reset);
  for(let i=0;i<store.length;i++) {
    const k=store.key(i)!;
    if (k.startsWith('shupu.more.') && selected.has(k.startsWith('shupu.more.custom:')?'customOrder':'order'))reset(k);
    if (selected.has('sessions') && k.startsWith(recoveryPrefix+'data:'))reset(k);
    if (selected.has('history') && k.startsWith('shupu-recovery-score-v2:'))reset(k);
  }
  function split(key:string, use:(name:string)=>boolean) {
    if(!changes.has(key))return;
    try {
      const object=JSON.parse(store.getItem(key)!);
      const left=Object.entries(object).filter(([name])=>!use(name));
      if(left.length===Object.keys(object).length && left.length)changes.delete(key);
      else if(left.length)changes.set(key,JSON.stringify(Object.fromEntries(left)));
    } catch { /* Reset malformed saved state as a unit. */ }
  }
  for(const {key,ids,owner} of sharedFields){
    if(!ids.every(id=>selected.has(id)))split(key,name=>selected.has(owner(name)));
  }
  return changes;
}

// Undo only the selected half. The other half may have been edited since reset.
export function restoreLocal(previous:Changes, selected:Set<string>, store:Storage) {
  const changes=new Map(previous);
  for(const {key,ids,owner} of sharedFields){
    if(!previous.has(key)||ids.every(id=>selected.has(id)))continue;
    try{
      const old=Object.entries(JSON.parse(previous.get(key)??'{}')).filter(([name])=>selected.has(owner(name)));
      const keep=Object.entries(JSON.parse(store.getItem(key)??'{}')).filter(([name])=>!selected.has(owner(name)));
      changes.set(key,JSON.stringify(Object.fromEntries([...keep,...old])));
    }catch{ /* Retain the original raw value if the saved object was unreadable. */ }
  }
  return changes;
}

export function applyLocal(store:Storage, changes:Changes) {
  const previous:Changes=new Map();
  try {
    for (const [key,value] of changes) {
      previous.set(key,store.getItem(key));
      if(value===null)store.removeItem(key);else store.setItem(key,value);
    }
  } catch(error) {
    for(const [key,value] of [...previous].reverse())if(value===null)store.removeItem(key);else store.setItem(key,value);
    throw error;
  }
  return previous;
}
