import { arrangePlayback, channelLevel, repeatIntervals, scoreTones } from './playback.js';
import type { MixChannel } from './playback.js';
import { factorySoundsReady, knownSound, scheduleVoices, scorePlaybackGain } from './instruments.js';
import { measureTable, QUARTER } from './score.js';
import type { Score } from './score.js';
import { tempoClock } from './tempo.js';

function performance(score: Score) {
  const bars = measureTable(score);
  const plan = arrangePlayback(score, scoreTones(score), repeatIntervals(score, 0, bars.length - 1));
  return { bars, plan, clock: tempoClock(score, plan.segments) };
}

const sampleRate = 44100;
export async function renderAudio(score: Score, mix: ReadonlyMap<string, MixChannel>, respectSolo: boolean) {
  await factorySoundsReady;
  const { plan, clock } = performance(score);
  const frames = Math.ceil((clock.secondsAt(plan.length) + .12) * sampleRate);
  if (frames > 24_000_000) throw Error('这份音频太长，超过单次导出的内存上限。可以分段或导出 MIDI。');
  const context = new OfflineAudioContext(2, Math.max(1, frames), sampleRate);
  const master = context.createGain();
  master.gain.value = scorePlaybackGain(mix.size);
  master.connect(context.createDynamicsCompressor()).connect(context.destination);
  const solo = respectSolo && [...mix.values()].some(channel => channel.solo);
  const buses = new Map([...mix.entries()].map(([id, channel]) => {
    const bus = context.createGain();
    bus.gain.value = channelLevel(channel, solo);
    bus.connect(master);
    return [id, bus] as const;
  }));
  for (const tone of plan.tones) {
    const bus = buses.get(tone.lane);
    if (!bus?.gain.value) continue;
    const start = clock.secondsAt(tone.start), end = clock.secondsAt(tone.end);
    if (end <= start) continue;
    scheduleVoices(context, bus, { ...tone, levels: tone.levels?.map(point => ({ ...point, at: clock.secondsAt(point.at) - start })) },
      start, end, mix.get(tone.lane)?.sound);
  }
  return context.startRendering();
}

function pcm(audio: AudioBuffer, channel: number, from: number, to: number) {
  const samples = audio.getChannelData(Math.min(channel, audio.numberOfChannels - 1));
  return Int16Array.from(samples.subarray(from, to), sample => Math.round(Math.max(-1, Math.min(1, sample)) * (sample < 0 ? 32768 : 32767)));
}

export function encodeWav(audio: AudioBuffer) {
  const bytes = new ArrayBuffer(44 + audio.length * 4);
  const header = new DataView(bytes);
  const name = (at: number, value: string) => [...value].forEach((char, i) => header.setUint8(at + i, char.charCodeAt(0)));
  name(0, 'RIFF'); header.setUint32(4, bytes.byteLength - 8, true);
  name(8, 'WAVE'); name(12, 'fmt '); header.setUint32(16, 16, true);
  header.setUint16(20, 1, true); header.setUint16(22, 2, true);
  header.setUint32(24, audio.sampleRate, true); header.setUint32(28, audio.sampleRate * 4, true);
  header.setUint16(32, 4, true); header.setUint16(34, 16, true);
  name(36, 'data'); header.setUint32(40, audio.length * 4, true);
  for (let at = 0; at < audio.length; at += 8192) {
    const last = Math.min(at + 8192, audio.length);
    const left = pcm(audio, 0, at, last), right = pcm(audio, 1, at, last);
    for (let i = 0; i < left.length; i++) {
      header.setInt16(44 + (at + i) * 4, left[i], true);
      header.setInt16(46 + (at + i) * 4, right[i], true);
    }
  }
  return new Blob([bytes], { type: 'audio/wav' });
}

export async function encodeMp3(audio: AudioBuffer, onProgress: (percent: number) => void) {
  const api = (globalThis as typeof globalThis & { lamejs?: { Mp3Encoder: new (channels: number, rate: number, bitrate: number) =>
    { encodeBuffer: (left: Int16Array, right: Int16Array) => Int8Array; flush: () => Int8Array } } }).lamejs;
  if (!api) throw Error('MP3 编码器未加载。请使用离线发布版，或先导出 WAV。');
  const encoder = new api.Mp3Encoder(2, audio.sampleRate, 192);
  const parts: Uint8Array<ArrayBuffer>[] = [];
  for (let at = 0; at < audio.length; at += 1152) {
    if (at % (1152 * 64) === 0) {
      onProgress(Math.round(at * 100 / audio.length));
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    const end = Math.min(at + 1152, audio.length);
    parts.push(new Uint8Array(encoder.encodeBuffer(pcm(audio, 0, at, end), pcm(audio, 1, at, end))));
  }
  parts.push(new Uint8Array(encoder.flush()));
  return new Blob(parts, { type: 'audio/mpeg' });
}

type MidiEvent = { at: number; order?: number; data: number[] };
const ppq = 960;
const tick = (at: number) => Math.round(at * ppq / QUARTER);
const bytes = (value: number, size: number) => Array.from({ length: size }, (_, i) => value >>> ((size - 1 - i) * 8) & 255);
const key = (value: string) => [...value].map(char => char.charCodeAt(0));
function variable(value: number) {
  const result = [value & 127];
  for (let remain = value >>> 7; remain; remain >>>= 7) result.unshift((remain & 127) | 128);
  return result;
}
function meta(type: number, payload: ArrayLike<number>) { return [255, type, ...variable(payload.length), ...Array.from(payload)]; }
function track(events: MidiEvent[], end: number) {
  let time = 0;
  const body = [];
  for (const event of events.sort((a, b) => a.at - b.at || (a.order ?? 0) - (b.order ?? 0))) {
    body.push(...variable(event.at - time), ...event.data);
    time = event.at;
  }
  body.push(...variable(Math.max(time, end) - time), 255, 47, 0);
  return Uint8Array.from([...key('MTrk'), ...bytes(body.length, 4), ...body]);
}

export function exportMidi(score: Score, mix: ReadonlyMap<string, MixChannel>, respectSolo = false) {
  const { bars, plan, clock } = performance(score);
  const end = tick(plan.length);
  const header: MidiEvent[] = [{ at: 0, data: meta(3, new TextEncoder().encode(score.title)) }];
  const cuts = new Set([0, ...plan.segments.map(segment => segment.at)]);
  for (const segment of plan.segments) {
    for (const mark of score.tempoMarks ?? []) if (mark.at >= segment.start && mark.at < segment.end) cuts.add(segment.at + mark.at - segment.start);
    for (const line of score.tempoLines ?? []) if (line.playback !== false) {
      const start = Math.max(segment.start, line.from), end = Math.min(segment.end, line.to);
      for (let at = start; at < end; at += QUARTER / 8) cuts.add(segment.at + at - segment.start);
      if (end >= segment.start && end < segment.end && end === line.to) cuts.add(segment.at + end - segment.start);
    }
  }
  let tempo = 0;
  for (const at of [...cuts].filter(at => at < plan.length).sort((a, b) => a - b)) {
    const next = Math.round(60_000_000 / clock.bpmAt(at));
    if (next !== tempo) header.push({ at: tick(at), data: meta(81, bytes(next, 3)) });
    tempo = next;
  }
  let signature = '';
  for (const segment of plan.segments) for (const bar of bars) {
    if (bar.end <= segment.start || bar.start >= segment.end) continue;
    const next = [bar.meter.numerator, bar.meter.denominator, bar.key.fifths, bar.key.degree].join('/');
    if (next === signature) continue;
    signature = next;
    const at = tick(segment.at + Math.max(0, bar.start - segment.start));
    header.push({ at, data: meta(88, [bar.meter.numerator, Math.log2(bar.meter.denominator), 24, 8]) });
    header.push({ at, data: meta(89, [bar.key.fifths & 255, Number(bar.key.degree === 6)]) });
  }
  const tracks = [track(header, end)];
  const channelIds = Array.from({ length: 16 }, (_, index) => index).filter(index => index !== 9);
  const solo = respectSolo && [...mix.values()].some(channel => channel.solo);
  const missingEffects = new Set<string>();
  for (const lane of score.lanes) {
    const settings = mix.get(lane.id) ?? { volume: .8, muted: false, solo: false };
    const level = channelLevel(settings, solo);
    if (!level) continue;
    const tones = plan.tones.filter(tone => tone.lane === lane.id);
    if (!tones.length) continue;
    const sound = knownSound(settings.sound);
    const drumKit = settings.sound === 'drums';
    const channel = tones.some(tone => !tone.percussion) && !drumKit ? channelIds.shift() : 9;
    if (channel === undefined) throw Error('标准 MIDI 最多可独立导出 15 个旋律通道。请选择较少的声部，或导出音频。');
    const events: MidiEvent[] = [{ at: 0, data: meta(3, new TextEncoder().encode(lane.name)) }];
    if (channel !== 9) events.push(
      { at: 0, data: [192 + channel, sound?.program ?? 0] },
      { at: 0, data: [176 + channel, 7, Math.min(127, Math.max(1, Math.round(127 * level)))] }
    );
    if (settings.sound?.startsWith('sf2:')) missingEffects.add('外部音色已按标准 MIDI 音色代号导出');
    if (settings.sound === 'choir-attack' && channel !== 9) missingEffects.add('带音头合唱在 MIDI 中使用标准合唱音色');
    let bendEnd = -1;
    for (const tone of tones) {
      const percussion = tone.percussion || drumKit;
      const route = percussion ? 9 : channel;
      const pitch = percussion ? (tone.percussion ? 38 : 35 + Math.max(0, Math.min(46, Math.round(tone.midi) - 36))) : Math.max(0, Math.min(127, Math.round(tone.midi)));
      const start = tick(tone.start), stop = Math.max(start + 1, tick(tone.end));
      if (!percussion && tone.bendTo !== undefined) {
        const delta = tone.bendTo - pitch;
        if (Math.abs(delta) <= 2 && bendEnd <= start && !tones.some(other => other !== tone && !other.percussion && other.start < tone.end && other.end > tone.start)) {
          for (let i = 1; i <= 16; i++) {
            const value = Math.max(0, Math.min(16383, Math.round(8192 + 4096 * delta * i / 16)));
            events.push({ at: Math.floor(start + (stop - start) * i / 16), order: -2, data: [224 + route, value & 127, value >> 7] });
          }
          events.push({ at: stop, order: -1, data: [224 + route, 0, 64] });
          bendEnd = stop;
        } else missingEffects.add('有滑音与其它音重叠或超出两半音，已按原音高导出');
      }
      if (tone.levels?.length) missingEffects.add('持续力度变化在 MIDI 中以起音力度呈现');
      // Percussion shares one MIDI channel, so its per-voice mixer level is carried by note velocity.
      const velocity = 127 * tone.level * (percussion ? level : 1);
      events.push({ at: start, order: 1, data: [144 + route, pitch, Math.max(1, Math.min(127, Math.round(velocity)))] },
        { at: stop, data: [128 + route, pitch, 0] });
    }
    tracks.push(track(events, end));
  }
  return { blob: new Blob([Uint8Array.from([...key('MThd'), ...bytes(6, 4), ...bytes(1, 2), ...bytes(tracks.length, 2), ...bytes(ppq, 2)]),
    ...tracks], { type: 'audio/midi' }), warnings: [...missingEffects] };
}
