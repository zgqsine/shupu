// Each row is a single family, never a list of visually similar substitutes.
// The first name is the portable family name for manual and unverified choices.
const families = [
  ['SimSun','宋体'], ['SimHei','黑体'], ['Microsoft YaHei','微软雅黑'],
  ['KaiTi','楷体'], ['FangSong','仿宋'], ['DengXian','等线'], ['NSimSun','新宋体'],
  ['YouYuan','幼圆'], ['LiSu','隶书'], ['Microsoft JhengHei','微軟正黑體','微软正黑体'],
  ['PingFang SC','苹方-简','苹方 简'], ['Songti SC','宋体-简'], ['Heiti SC','黑体-简'],
  ['Kaiti SC','楷体-简'], ['STSong','华文宋体'], ['STKaiti','华文楷体'],
  ['STFangsong','华文仿宋'], ['STXihei','华文细黑'], ['STZhongsong','华文中宋'],
  ['STXingkai','华文行楷'], ['STLiti','华文隶书'], ['STXinwei','华文新魏'],
  ['Source Han Serif SC','思源宋体'], ['Source Han Sans SC','思源黑体'],
  ['Source Han Serif CN','思源宋体 CN'], ['Source Han Sans CN','思源黑体 CN'],
  ['Noto Serif CJK SC'], ['Noto Sans CJK SC'], ['Noto Serif SC'], ['Noto Sans SC'],
  ['WenQuanYi Micro Hei','文泉驿微米黑'], ['WenQuanYi Zen Hei','文泉驿正黑'],
  ['Arial'], ['Times New Roman'], ['Calibri'], ['Cambria'], ['Georgia'], ['Courier New'],
  ['Segoe UI'], ['Helvetica Neue'], ['DejaVu Serif'], ['DejaVu Sans'], ['Liberation Serif'],
  ['Liberation Sans'], ['Roboto']
];
// Keep the default list short. Other known aliases remain searchable.
const sections: [string,string[]][] = [
  ['常用中文字体',['SimSun','SimHei','KaiTi','FangSong','Microsoft YaHei','STZhongsong','Source Han Serif SC','Source Han Sans SC']],
  ['常用西文字体',['Times New Roman','Arial','Georgia','Garamond','Palatino Linotype','Monotype Corsiva','Apple Chancery']],
  ['音乐及特殊字体',['Bravura Text','Petaluma Text','MuseJazz Text']]
];
const fold = (s: string) => s.normalize('NFKC').trim().toLowerCase();
const aliases = new Map(families.flatMap(row => row.map(name => [fold(name), row] as const)));
export const fontKey = (s: string) => fold(aliases.get(fold(s))?.[0] ?? s);
export const validFont = (v: unknown): v is string => typeof v === 'string' && /^[\p{L}\p{N} ._-]{1,80}$/u.test(v) && !!v.trim();
export const fontHistoryKey = 'shupu-font-history-v1';
export const fontStarsKey = 'shupu-font-stars-v1';
export type FontItem = { name: string; title: string; terms: string[]; local: boolean; group: string };

export function fontCatalog(local: string[], stars: string[], recent: string[], query = '') {
  const items = new Map<string,FontItem>();
  function add(name: string, group: string, installed = false) {
    if (!validFont(name)) return;
    const k = fontKey(name);
    const family = aliases.get(fold(name)) ?? [name];
    let row = items.get(k);
    if (!row) {
      row = { name: family[0], title: family[1] ?? family[0], terms: family, local: false, group };
      items.set(k,row);
    }
    if (installed) {
      if (!row.local || name === family[0]) row.name = name;
      row.local = true;
    }
  }
  for (const value of stars) add(value,'收藏');
  for (const value of recent) add(value,'最近使用');
  for (const [group,names] of sections) for (const name of names) add(name,group);
  for (const value of local) add(value,'全部本机字体',true);
  const needle = fold(query).replace(/[\s._-]/g,'');
  if (needle) for (const row of families) add(row[0],'其他候选');
  return [...items.values()].filter(row => !needle ||
    row.terms.some(n => fold(n).replace(/[\s._-]/g,'').includes(needle)));
}
