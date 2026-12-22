// ZIP32 with UTF-8 names. Already compressed assets use the ZIP store method.
const localSignature = 0x04034b50;
const directorySignature = 0x02014b50;
const endSignature = 0x06054b50;
const utf8 = 0x0800;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const invalid = () => Error('数谱工程压缩包已损坏，或使用了不支持的 ZIP 格式。');

const crcTable = Uint32Array.from({ length: 256 }, (_, byte) => {
  for (let i = 0; i < 8; i++) byte = (byte >>> 1) ^ (byte & 1 ? 0xedb88320 : 0);
  return byte;
});
function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

type Entry = { name: string; bytes: Uint8Array<ArrayBuffer>; compress?: boolean };
export async function writeProjectZip(entries: Entry[]) {
  const local: BlobPart[] = [], directory: BlobPart[] = [];
  let offset = 0, directorySize = 0;
  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    let bytes: Uint8Array<ArrayBuffer> = entry.bytes;
    let method = 0;
    if (entry.compress && typeof CompressionStream === 'function') {
      // Some browsers implement gzip but not raw deflate.
      let transform: CompressionStream | undefined;
      try { transform = new CompressionStream('deflate-raw'); } catch {}
      if (transform) {
        const compressed = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(transform)).arrayBuffer());
        if (compressed.length < bytes.length) { bytes = compressed; method = 8; }
      }
    }
    const crc = crc32(entry.bytes);
    const header = new DataView(new ArrayBuffer(30));
    header.setUint32(0, localSignature, true);
    header.setUint16(4, 20, true);
    header.setUint16(6, utf8, true);
    header.setUint16(8, method, true);
    header.setUint16(12, 0x21, true); // 1980-01-01
    header.setUint32(14, crc, true);
    header.setUint32(18, bytes.length, true);
    header.setUint32(22, entry.bytes.length, true);
    header.setUint16(26, name.length, true);
    local.push(header.buffer, name, bytes);

    const filed = new DataView(new ArrayBuffer(46));
    filed.setUint32(0, directorySignature, true);
    filed.setUint16(4, 20, true);
    new Uint8Array(filed.buffer).set(new Uint8Array(header.buffer, 4, 26), 6);
    filed.setUint32(42, offset, true);
    directory.push(filed.buffer, name);
    offset += 30 + name.length + bytes.length;
    directorySize += 46 + name.length;
  }
  if (entries.length >= 65535 || offset + directorySize > 0xffffffff) throw Error('工程超出 ZIP 容量。');
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, endSignature, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return new Blob([...local, ...directory, end.buffer], { type: 'application/zip' });
}

export async function readProjectZip(file: Blob, maximum: number) {
  const tailStart = Math.max(0, file.size - 65557);
  const footer = new DataView(await file.slice(tailStart).arrayBuffer());
  let end = footer.byteLength - 22;
  while (end >= 0 && (footer.getUint32(end, true) !== endSignature ||
    end + 22 + footer.getUint16(end + 20, true) !== footer.byteLength)) end--;
  if (end < 0 || footer.getUint32(end + 4, true) !== 0) throw invalid();
  const count = footer.getUint16(end + 10, true);
  const length = footer.getUint32(end + 12, true);
  const start = footer.getUint32(end + 16, true);
  if (count !== footer.getUint16(end + 8, true) || count >= 65535 ||
    length > 8_000_000 || start + length !== tailStart + end) throw invalid();

  const view = new DataView(await file.slice(start, start + length).arrayBuffer());
  const entries = new Map<string, { method: number; crc: number; size: number; length: number; offset: number }>();
  let offset = 0, total = 0;
  for (let index = 0; index < count; index++) {
    if (offset + 46 > length || view.getUint32(offset, true) !== directorySignature) throw invalid();
    const nameLength = view.getUint16(offset + 28, true);
    const next = offset + 46 + nameLength + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
    const method = view.getUint16(offset + 10, true);
    if (!nameLength || next > length || view.getUint16(offset + 8, true) & 1 || ![0, 8].includes(method)) throw invalid();
    const name = decoder.decode(new Uint8Array(view.buffer, offset + 46, nameLength));
    if (entries.has(name)) throw invalid();
    const size = view.getUint32(offset + 24, true);
    total += size;
    if (total > maximum) throw Error('数谱工程解包后超过 256 MB。');
    entries.set(name, { method, size, crc: view.getUint32(offset + 16, true),
      length: view.getUint32(offset + 20, true), offset: view.getUint32(offset + 42, true) });
    offset = next;
  }
  if (offset !== length) throw invalid();

  return async (name: string, limit = maximum) => {
    const item = entries.get(name);
    if (!item) throw Error('工程缺少文件：' + name);
    if (item.size > limit || item.offset + 30 > start) throw invalid();
    const header = new DataView(await file.slice(item.offset, item.offset + 30).arrayBuffer());
    if (header.getUint32(0, true) !== localSignature || header.getUint16(8, true) !== item.method ||
      header.getUint16(6, true) & 1) throw invalid();
    const from = item.offset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
    if (from + item.length > start) throw invalid();
    const data = file.slice(from, from + item.length);
    let bytes: Uint8Array<ArrayBuffer>;
    if (item.method === 0) {
      if (item.length !== item.size) throw invalid();
      bytes = new Uint8Array(await data.arrayBuffer());
    } else {
      const reader = data.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
      bytes = new Uint8Array(item.size);
      let written = 0;
      try {
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          if (written + chunk.value.length > bytes.length) throw invalid();
          bytes.set(chunk.value, written);
          written += chunk.value.length;
        }
      } finally { await reader.cancel().catch(() => {}); }
      if (written !== bytes.length) throw invalid();
    }
    if (crc32(bytes) !== item.crc) throw invalid();
    return bytes;
  };
}
