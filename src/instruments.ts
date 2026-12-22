export const instruments = [
  { id: 'piano', name: '钢琴', program: 0, wave: [1, .44, .21, .1], attack: .006, decay: .28, sustain: .46 },
  { id: 'choir', name: '合唱', program: 52, wave: [1, .42, .49, .17, .26, .12], attack: .018, decay: .2, sustain: .84 },
  { id: 'strings', name: '弦乐', program: 48, wave: [1, .59, .28, .26, .14, .12], attack: .045, decay: .16, sustain: .82 },
  { id: 'pluck', name: '拨弦', program: 24, wave: [1, .63, .25, .09], attack: .004, decay: .12, sustain: .22 },
  { id: 'flute', name: '长笛', program: 73, wave: [1, .16, .095, .03], attack: .026, decay: .08, sustain: .9 },
  { id: 'drums', name: '基础打击乐', program: 0, wave: [1, 0, .55, .25, .13], attack: .004, decay: .05, sustain: .1 },
  { id: 'basic', name: '简易音色（旧版）', program: 0, wave: [1, 0, .11, 0, .04], attack: .015, decay: .1, sustain: 1 }
];
export interface SoundChoice { id: string; label: string; program: number }
interface Zone { low: number; high: number; quiet: number; loud: number; first: number; last: number;
  from: number; to: number; rate: number; root: number; cents: number; loop: boolean; volume: number }
interface Preset extends SoundChoice { zones: Zone[]; samples: Int16Array; buffers: WeakMap<BaseAudioContext, Map<string, AudioBuffer>> }
const library = new Map<string, Preset>();
const sampledFactory = new Map<string, Preset>();
const instrumentChoice = ({ id, name, program }: typeof instruments[number]): SoundChoice => ({ id, label: name, program });
const layeredChoir = { id: 'choir-attack', label: '带音头合唱', program: 52 };
export const factorySounds = [...instruments.slice(0, 2).map(instrumentChoice), layeredChoir];
export const importedSounds = (): SoundChoice[] => [...library.values()].map(({ id, label, program }) => ({ id, label, program }));
export const availableSounds = (): SoundChoice[] => [...factorySounds, ...importedSounds()];
export function knownSound(id?: string): SoundChoice | undefined {
  if (!id) return undefined;
  if (id === layeredChoir.id) return layeredChoir;
  const instrument = instruments.find(item => item.id === id);
  return instrument ? instrumentChoice(instrument) : library.get(id);
}
export function defaultChoir(name: string) {
  const label = name.normalize('NFKC').trim().replace(/([a-z])(?=\d)/gi, '$1 ');
  if (/萨克斯|吉他|贝司|提琴|长号|大号|长笛|单簧管|黑管|竖笛|口琴|钢琴|管风琴|鼓|\b(?:sax(?:ophone)?|clarinet|recorder|flute|trombone|tuba|guitar|viol(?:in|a|oncello)?|cello|piano|organ|drum)\b|\b(?:double|electric|acoustic|synth|upright|contrabass)\s+bass\b/i.test(label)) return false;
  return /女高|女中|女低|男高|男中|男低|合唱|人声|童声|女声|男声|和声|声乐|領唱|领唱|獨唱|独唱/.test(label) ||
    /\b(?:sopranos?|mezzo|contraltos?|altos?|counter[ -]?tenors?|tenors?|baritones?|bass(?:es)?|bass[oi]|choirs?|chorus|chorale|vocals?|voices?|a[ -]?cappella|soprani|contralti|tenori|barytons?|barítonos?|bajos?)\b/i.test(label) ||
    /^(?:(?:S|M[SZ]|A|CT|T|Bar|Bari|B)(?:[.\s_-]*[1-9]|[.\s_-]+(?:I{1,3}|IV))?\.?|SATB|SSAA|TTBB)$/i.test(label) ||
    /^(?:sop|alt|ten|bar|bari|bas)[.\s_-]*[1-9]\d*$/i.test(label);
}

function invalid(): never { throw Error('无法读取此 SoundFont。请选择包含 PCM 采样和预设的 SF2 文件。'); }

function parseSoundFont(data: ArrayBuffer, name: string, builtIn = false) {
  const view = new DataView(data);
  const u16 = (at: number) => view.getUint16(at, true);
  const i16 = (at: number) => view.getInt16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  const chars = (at: number, size: number) => String.fromCharCode(...new Uint8Array(data, at, size)).split('\0')[0].trim();
  if (data.byteLength < 12 || chars(0, 4) !== 'RIFF' || chars(8, 4) !== 'sfbk') invalid();
  const named = new Map<string, { at: number; bytes: number }>();
  const scan = (start: number, end: number, recurse = true) => {
    for (let at = start; at + 8 <= end;) {
      const size = u32(at + 4), next = at + 8 + size, kind = chars(at, 4);
      if (next > end) invalid();
      if (kind === 'LIST' && recurse && size >= 4) scan(at + 12, next, false);
      else named.set(kind, { at: at + 8, bytes: size });
      at = next + (size & 1);
    }
  };
  scan(12, Math.min(data.byteLength, u32(4) + 8));
  const table = (key: string, width: number) => {
    const entry = named.get(key);
    if (!entry || entry.bytes < width || entry.bytes % width) invalid();
    return Array.from({ length: entry.bytes / width }, (_, index) => entry.at + index * width);
  };
  const phdr = table('phdr', 38), pbag = table('pbag', 4), pgen = table('pgen', 4);
  const inst = table('inst', 22), ibag = table('ibag', 4), igen = table('igen', 4), shdr = table('shdr', 46);
  const smpl = named.get('smpl');
  if (!smpl || smpl.bytes % 2 || smpl.at % 2) invalid();
  const samples = new Int16Array(data, smpl.at, smpl.bytes / 2);
  const zonesAt = (start: number, end: number, bags: number[], generators: number[]) => {
    if (end >= bags.length || start > end) invalid();
    return bags.slice(start, end).map((at, index) => {
      const from = u16(at), to = u16(bags[start + index + 1]);
      if (to > generators.length || from > to) invalid();
      return new Map(generators.slice(from, to).map(at => [u16(at), i16(at + 2)]));
    });
  };
  // Preset/instrument ranges intersect. Instrument defaults precede local zones.
  const bounds = (sets: Map<number, number>[], id: number) => {
    const values = sets.map(set => set.get(id)).filter(value => value !== undefined);
    return [Math.max(0, ...values.map(value => value & 255)), Math.min(127, ...values.map(value => value >> 8 & 255))];
  };
  let hash = 2166136261;
  if (!builtIn) for (const byte of new Uint8Array(data)) hash = Math.imul(hash ^ byte, 16777619);
  const prefix = builtIn ? 'factory:' : 'sf2:' + (hash >>> 0).toString(16) + ':' + data.byteLength + ':';
  const presets: Preset[] = [];
  for (const [index, header] of phdr.slice(0, -1).entries()) {
    const program = u16(header + 20), bank = u16(header + 22);
    const presetZones = zonesAt(u16(header + 24), u16(phdr[index + 1] + 24), pbag, pgen);
    const presetGlobal = presetZones[0]?.has(41) ? new Map<number, number>() : presetZones.shift() ?? new Map<number, number>();
    const zones: Zone[] = [];
    for (const preset of presetZones) {
      const instrument = preset.get(41);
      if (instrument === undefined || instrument < 0 || instrument + 1 >= inst.length) continue;
      const regions = zonesAt(u16(inst[instrument] + 20), u16(inst[instrument + 1] + 20), ibag, igen);
      const global = regions[0]?.has(53) ? new Map<number, number>() : regions.shift() ?? new Map<number, number>();
      for (const region of regions) {
        const sample = region.get(53);
        if (sample === undefined || sample < 0 || sample >= shdr.length - 1) continue;
        const row = shdr[sample];
        const settings = new Map([...global, ...region]);
        const value = (key: number) => (settings.get(key) ?? 0) + (preset.get(key) ?? presetGlobal.get(key) ?? 0);
        const first = u32(row + 20) + value(0) + value(4) * 32768, last = u32(row + 24) + value(1) + value(12) * 32768;
        const from = u32(row + 28) + value(2) + value(45) * 32768, to = u32(row + 32) + value(3) + value(50) * 32768;
        const rate = u32(row + 36), root = settings.get(58) ?? view.getUint8(row + 40);
        const [low, high] = bounds([presetGlobal, preset, global, region], 43);
        const [quiet, loud] = bounds([presetGlobal, preset, global, region], 44);
        if (first < 0 || last > samples.length || last <= first || rate < 8000 || rate > 96000 || low > high || quiet > loud) continue;
        zones.push({ low, high, quiet, loud, first, last, from, to, rate, root: root <= 127 ? root : 60,
          cents: value(51) * 100 + value(52) + view.getInt8(row + 41),
          loop: !!(value(54) & 1) && from >= first && to <= last && to > from, volume: 10 ** (-Math.max(0, value(48)) / 200) });
      }
    }
    if (!zones.length) continue;
    presets.push({ id: prefix + bank + ':' + program, label: name + ' · ' + (chars(header, 20) || program + 1),
      program: program <= 127 && bank === 0 ? program : 0, samples, zones, buffers: new WeakMap() });
  }
  if (!presets.length) invalid();
  return presets;
}

export function clearImportedSounds() { library.clear(); }
export function bankKey(data:ArrayBuffer,name:string) {
  const [first]=parseSoundFont(data,name);
  if(!first)throw Error('音色库中没有可用的音色。');
  return first.id.split(':').slice(0,3).join(':');
}
export function addSoundFont(data: ArrayBuffer, name: string) {
  const presets = parseSoundFont(data, name);
  for (const preset of presets) library.set(preset.id, preset);
  return presets.map(({ id, label, program }) => ({ id, label, program }));
}

async function loadFactorySounds(encoded?: string) {
  if (!encoded || typeof DecompressionStream !== 'function') return;
  const decoder = Uint8Array as typeof Uint8Array & { fromBase64?: (source: string) => Uint8Array<ArrayBuffer> };
  const compressed = decoder.fromBase64 ? decoder.fromBase64(encoded) : decodeFactoryBase64(encoded);
  const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'));
  const presets = parseSoundFont(await new Response(stream).arrayBuffer(), '内置音色', true);
  for (const choice of factorySounds.slice(0, 2)) {
    const preset = presets.find(item => item.program === choice.program);
    if (preset) sampledFactory.set(choice.id, preset);
  }
}

function decodeFactoryBase64(encoded: string) {
  const bytes = atob(encoded);
  const decoded = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) decoded[i] = bytes.charCodeAt(i);
  return decoded;
}

const factoryHost = globalThis as typeof globalThis & { shupuFactorySoundFont?: string };
const embeddedFactoryBank = factoryHost.shupuFactorySoundFont;
delete factoryHost.shupuFactorySoundFont;

export const factorySoundsReady = new Promise<void>(resolve => {
  if (!embeddedFactoryBank) { resolve(); return; }
  if (typeof requestAnimationFrame !== 'function') { resolve(); return; }
  // Let synchronous startup finish before waiting for the score to paint.
  setTimeout(() => {
    // Background tabs can suspend animation frames.
    const fallback = setTimeout(resolve, 300);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      clearTimeout(fallback);
      resolve();
    }));
  }, 0);
}).then(() => loadFactorySounds(embeddedFactoryBank)).catch(error => {
  console.warn('内置采样无法载入，改用合成音色。', error);
});

interface VoiceOptions {
  midi: number; bendTo?: number; level: number; percussion?: boolean; detached?: boolean;
  levels?: { at: number; level: number }[];
}
export const scorePlaybackGain = (channels: number) => .24 / Math.sqrt(Math.max(1, channels));
const waves = new WeakMap<BaseAudioContext, Map<string, PeriodicWave>>();
function periodic(context: BaseAudioContext, preset: typeof instruments[number]) {
  const cache = waves.get(context) ?? new Map<string, PeriodicWave>();
  waves.set(context, cache);
  const available = cache.get(preset.id);
  if (available) return available;
  const imaginary = new Float32Array([0, ...preset.wave]);
  const wave = context.createPeriodicWave(new Float32Array(imaginary.length), imaginary);
  cache.set(preset.id, wave);
  return wave;
}

export function scheduleVoices(context: BaseAudioContext, out: AudioNode, tone: VoiceOptions, start: number, end: number, id?: string) {
  if (id === layeredChoir.id && !tone.percussion) return [
    scheduleVoice(context, out, tone, start, end, 'choir', 1),
    scheduleVoice(context, out, tone, start, end, 'piano', .30)
  ];
  return [scheduleVoice(context, out, tone, start, end, id, 1)];
}

function scheduleVoice(context: BaseAudioContext, out: AudioNode, tone: VoiceOptions, start: number, end: number, id: string | undefined, levelScale: number) {
  const fallback = instruments.find(item => item.id === (tone.percussion ? 'drums' : id)) ?? instruments.at(-1)!;
  const sampled = id && !tone.percussion ? sampledFactory.get(id) : undefined;
  const soundfont = sampled ?? (id && !tone.percussion ? library.get(id) : undefined);
  const velocity = Math.max(1, Math.min(127, Math.round(tone.level * 110)));
  const matches = soundfont?.zones.filter(zone => zone.low <= tone.midi && tone.midi <= zone.high);
  const zone = matches?.find(zone => zone.quiet <= velocity && velocity <= zone.loud) ?? matches?.[0];
  const envelope = context.createGain();
  const duration = end - start;
  const attack = Math.min(zone && !sampled ? .006 : fallback.attack, duration / 3);
  const factory = !tone.percussion && (id === 'choir' || id === 'piano');
  const tail = factory && !tone.detached ? Math.min(duration / 2, id === 'choir' ? .065 : .026) : 0;
  const release = tail ? end : Math.max(start + attack, end - (factory ? .012 : .035));
  const stop = end + tail;
  const decay = zone ? 0 : fallback.decay;
  const peakFactor = levelScale * (zone?.volume ?? 1);
  const sustainFactor = zone ? peakFactor : peakFactor * fallback.sustain;
  let level = tone.level * sustainFactor;
  envelope.gain.setValueAtTime(0, start);
  envelope.gain.linearRampToValueAtTime(tone.level * peakFactor, start + attack);
  const settle = Math.min(release, start + attack + decay);
  if (settle > start + attack) envelope.gain.linearRampToValueAtTime(level, settle);
  for (const point of tone.levels ?? []) {
    const at = Math.max(settle, Math.min(release, start + point.at));
    level = point.level * sustainFactor;
    envelope.gain.linearRampToValueAtTime(level, at);
  }
  envelope.gain.linearRampToValueAtTime(level, release);
  envelope.gain.linearRampToValueAtTime(0, stop);
  let source: AudioScheduledSourceNode;
  if (soundfont && zone) {
    const cache = soundfont.buffers.get(context) ?? new Map<string, AudioBuffer>();
    soundfont.buffers.set(context, cache);
    const key = zone.first + ':' + zone.last + ':' + zone.rate;
    let buffer = cache.get(key);
    if (!buffer) {
      buffer = context.createBuffer(1, zone.last - zone.first, zone.rate);
      const channel = buffer.getChannelData(0);
      for (let i = 0; i < channel.length; i++) channel[i] = soundfont.samples[zone.first + i] / 32768;
      cache.set(key, buffer);
    }
    const sample = context.createBufferSource();
    sample.buffer = buffer;
    sample.loop = zone.loop;
    if (zone.loop) {
      sample.loopStart = (zone.from - zone.first) / zone.rate;
      sample.loopEnd = (zone.to - zone.first) / zone.rate;
    }
    sample.playbackRate.setValueAtTime(2 ** ((tone.midi - zone.root + zone.cents / 100) / 12), start);
    if (tone.bendTo !== undefined) sample.playbackRate.exponentialRampToValueAtTime(2 ** ((tone.bendTo - zone.root + zone.cents / 100) / 12), end);
    source = sample;
  } else {
    const oscillator = context.createOscillator();
    oscillator.setPeriodicWave(periodic(context, fallback));
    oscillator.frequency.setValueAtTime(440 * 2 ** ((tone.midi - 69) / 12), start);
    if (tone.bendTo !== undefined) oscillator.frequency.exponentialRampToValueAtTime(440 * 2 ** ((tone.bendTo - 69) / 12), end);
    source = oscillator;
  }
  source.connect(envelope).connect(out);
  source.start(start);
  source.stop(stop);
  return { source, envelope };
}

export function soundFontStore() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('shupu-soundfonts', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('banks');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
