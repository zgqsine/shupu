import { openScore, validateScore, type Score } from './score.js';
import { imageData, pictureType, type PageObject } from './page-objects.js';
import { readProjectZip, writeProjectZip } from './project-zip.js';

const format = { format: 'shupu-project', version: 1, score: 'score.json' };
const manifestName = 'manifest.json';
const jsonLimit = 64_000_000;
const packageLimit = 256_000_000;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

function imagesIn(score: Score): PageObject[] {
  return [score.pageObjects, ...((score.linkedParts ?? []).map(part => part.presentation?.style?.pageObjects))]
    .flatMap(items => (items ?? []).filter(item => item.kind === 'image'));
}

function imageBytes(data: string) {
  const comma = data.indexOf(',');
  const raw = atob(data.slice(comma + 1));
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function imageURL(type: string, bytes: Uint8Array) {
  const chunks: string[] = [];
  // Each full chunk is divisible by three so only the last chunk needs Base64 padding.
  const stride = 12 * 1024;
  for (let start = 0; start < bytes.length; start += stride)
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(start, start + stride))));
  return 'data:image/' + type + ';base64,' + chunks.join('');
}

function verifyForSave(copy: Score) {
  try { validateScore(copy); }
  catch {
    const end = copy.measures.reduce((sum, bar) => sum + bar.length, 0);
    const lanes = new Map(copy.lanes.map(lane => [lane.id,lane]));
    for (const mark of [...(copy.timeMarks ?? []), ...(copy.chordSymbols ?? [])]) {
      const lane = lanes.get(mark.lane);
      const barline = 'kind' in mark && mark.kind === 'symbol' && mark.symbol.anchor === 'barline';
      const limit = lane?.end ?? end;
      if (!lane || mark.at < (lane.start ?? 0) || mark.at > limit || mark.at === limit && !barline ||
          'end' in mark && mark.end !== undefined && mark.end > limit) {
        const label = !('kind' in mark) ? '和弦代号' : mark.kind === 'dynamic' ? '力度' : mark.kind === 'comment' ? mark.explanation?'说明文字':'批注' : '自定义符号';
        throw Error('未保存。' + (lane?.name || mark.lane) + '的' + label + '超出声部范围，请撤销最近的结构调整并检查。');
      }
    }
    throw Error('未保存。工程未通过重新打开所需的检查，请保留当前窗口并撤销最近的修改。');
  }
}

export async function writeProjectFile(score: Score): Promise<string | Blob> {
  if (!imagesIn(score).length) {
    const json = JSON.stringify(score);
    if (new Blob([json]).size > jsonLimit) throw Error('纯 JSON 工程超过 64 MB。');
    verifyForSave(JSON.parse(json));
    return json;
  }
  const packed = structuredClone(score);
  verifyForSave(packed);
  const assets = new Map<string, { name: string; bytes: Uint8Array<ArrayBuffer> }>();
  let total = 0;
  for (const item of imagesIn(packed)) {
    const data = item.image;
    if (!data || !imageData.test(data)) throw Error('工程含有无法保存的图片。');
    let entry = assets.get(data);
    if (!entry) {
      const bytes = imageBytes(data);
      const type = pictureType(bytes);
      if (!type || !data.startsWith('data:image/' + type + ';')) throw Error('工程图片格式不符。');
      entry = { name: 'assets/image-' + (assets.size + 1) + '.' + type, bytes };
      assets.set(data, entry);
      total += bytes.length;
      if (total > packageLimit) throw Error('数谱工程解包后超过 256 MB。');
    }
    item.image = entry.name;
  }
  const manifest = encoder.encode(JSON.stringify(format));
  const data = encoder.encode(JSON.stringify(packed));
  if (data.length > jsonLimit) throw Error('工程谱面数据超过 64 MB。');
  if (total + manifest.length + data.length > packageLimit) throw Error('数谱工程解包后超过 256 MB。');
  return writeProjectZip([
    { name: manifestName, bytes: manifest },
    { name: format.score, bytes: data, compress: true },
    ...assets.values()
  ]);
}

export async function openProjectFile(file: Blob): Promise<Score> {
  const header = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (header[0] !== 0x50 || header[1] !== 0x4b || header[2] !== 3 || header[3] !== 4) {
    if (file.size > jsonLimit) throw Error('纯 JSON 工程超过 64 MB。');
    return openScore(await file.text());
  }

  const extract = await readProjectZip(file, packageLimit);
  const parse = (bytes: Uint8Array) => {
    try { return JSON.parse(decoder.decode(bytes)); }
    catch { throw Error('工程压缩包内的 JSON 已损坏。'); }
  };
  const manifest = parse(await extract(manifestName, 4096));
  if (manifest?.format !== format.format || manifest.version !== format.version || manifest.score !== format.score)
    throw Error('不是受支持的数谱工程压缩包。');
  const score = parse(await extract(format.score, jsonLimit)) as Score;
  const assets = new Map<string, string>();
  for (const item of imagesIn(score)) {
    const name = item.image;
    const matched = typeof name === 'string' && name.match(/^assets\/image-[1-9][0-9]*\.(png|jpeg)$/);
    if (!matched || !name) throw Error('工程图片引用无效。');
    let data = assets.get(name);
    if (!data) {
      const bytes = await extract(name);
      const type = pictureType(bytes);
      if (type !== matched[1]) throw Error('工程图片格式不符。');
      data = imageURL(type, bytes);
      assets.set(name, data);
    }
    item.image = data;
  }
  return validateScore(score);
}
