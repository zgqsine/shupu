import { setMasterDynamics, arrangePlayback, channelLevel, repeatIntervals, scoreTones } from './playback.js';
import type { MixChannel } from './playback.js';
import { factorySoundsReady, knownSound, scheduleVoices, scorePlaybackGain } from './instruments.js';
import { measureTable, meterLength, QUARTER } from './score.js';
import type { Score } from './score.js';
import { tempoClock } from './tempo.js';

export interface MusicRange {start:number; end:number; repeats:boolean}
export interface AudioSettings {rate:number;bits:number;channels:number;bitrate:number;tail:number}
export const frameBudget=24_000_000;
function performance(score: Score,range?:MusicRange) {
  const bars=measureTable(score);
  const start=range?.start??0,end=range?.end??bars.at(-1)!.end;
  if(!(start>=0&&end>start&&end<=bars.at(-1)!.end))throw Error('请选择有效的演奏范围。');
  const order=range?.repeats===false?[{index:0,start,end}]:
    repeatIntervals(score,bars.findIndex(b=>b.end>start),bars.findIndex(b=>b.end>=end))
    .filter(b=>b.start<end&&b.end>start)
    .map(b=>({...b,start:Math.max(start,b.start),end:Math.min(end,b.end)}));
  if(!order.length)throw Error('此范围没有可播放的段落。');
  const plan=arrangePlayback(score,scoreTones(score),order);
  return {bars,plan,clock:tempoClock(score,plan.segments)};
}
// Count only pitched tracks that actually sound within the exported range.
function melodicTracks(tones:readonly Voice[]){
  return new Set(tones.filter(t=>!t.percussion).map(t=>t.lane));
}
export function audioSummary(score:Score,range?:MusicRange){
  const {clock,plan}=performance(score,range);
  return {seconds:clock.secondsAt(plan.length),melodic:melodicTracks(plan.tones)};
}
export function midiChannels(melodic:ReadonlySet<string>,mix:ReadonlyMap<string,MixChannel>){
  let count=0;
  for(const id of melodic){
    const setting=mix.get(id);
    if(!setting || setting.sound!=='drums' && channelLevel(setting,false)>0) count++;
  }
  return count;
}
export function audioDuration(score:Score,range?:MusicRange){
  return audioSummary(score,range).seconds;
}
type Voice=ReturnType<typeof performance>['plan']['tones'][number];
function timeline(score:Score,range?:MusicRange){
  const {clock,plan}=performance(score,range);
  return {seconds:clock.secondsAt(plan.length),tones:plan.tones.map(tone=>{
    const start=clock.secondsAt(tone.start);
    return {...tone,start,end:clock.secondsAt(tone.end),levels:tone.levels?.map(p=>({...p,at:clock.secondsAt(p.at)-start}))};
  })};
}
// Start on the same Web Audio render quantum. Replay all intersecting voices
// from their actual attack, including sustained samples and automation.
async function renderPart(tones:Voice[],mix:ReadonlyMap<string,MixChannel>,respectSolo:boolean,rate:number,from:number,to:number,primaryCount:number){
  const warm=Math.max(0,from/rate-5);
  const voices=tones.filter(t=>t.end+.12>=warm&&t.start<to/rate);
  const base=128*Math.floor(voices.reduce((s,v)=>Math.min(s,v.start),warm)*rate/128);
  if(to-base>frameBudget)throw Error('持续音过长，无法安全衔接。请缩小导出范围或降低采样率。');
  const context = new OfflineAudioContext(2,to-base,rate);
  const master = context.createGain();
  master.gain.value = scorePlaybackGain(primaryCount);
  master.connect(setMasterDynamics(context.createDynamicsCompressor())).connect(context.destination);
  const solo = respectSolo && [...mix.values()].some(channel => channel.solo);
  const buses = new Map([...mix.entries()].map(([id, channel]) => {
    const bus = context.createGain();
    bus.gain.value = channelLevel(channel, solo);
    if(channel.pan && context.createStereoPanner) {
      const pan=context.createStereoPanner();
      pan.pan.value=channel.pan;
      bus.connect(pan).connect(master);
    } else bus.connect(master);
    return [id, bus] as const;
  }));
  for(const tone of voices){
    const bus=buses.get(tone.lane);
    if(!bus?.gain.value||tone.end<=tone.start)continue;
    // Avoid crossing integral sample boundaries through cancellation when
    // subtracting a block origin. Use the same sub-frame phase in every block.
    const local=(seconds:number)=>(Math.round(seconds*rate*65536)/65536-base+1e-6)/rate;
    scheduleVoices(context,bus,tone,local(tone.start),local(tone.end),mix.get(tone.lane)?.sound);
  }
  return {audio:await context.startRendering(),offset:from-base};
}

function wavHeader(frames:number,rate:number,ch:number,bits:number){
  const stride=ch*(bits/8), length=frames*stride;
  if(length>0xffffffff-64)throw Error('超出 WAV 文件容量，请缩短范围或降低音频规格。');
  const header=new DataView(new ArrayBuffer(bits===32?56:44));
  const name=(at:number,value:string)=>[...value].forEach((c,i)=>header.setUint8(at+i,c.charCodeAt(0)));
  name(0,'RIFF');header.setUint32(4,header.byteLength-8+length+(length%2),true);
  name(8,'WAVE');name(12,'fmt ');header.setUint32(16,16,true);
  header.setUint16(20,bits===32?3:1,true);header.setUint16(22,ch,true);
  header.setUint32(24,rate,true);header.setUint32(28,rate*stride,true);
  header.setUint16(32,stride,true);header.setUint16(34,bits,true);
  if(bits===32){name(36,'fact');header.setUint32(40,4,true);header.setUint32(44,frames,true);}
  name(header.byteLength-8,'data');header.setUint32(header.byteLength-4,length,true);
  return header.buffer;
}
function wavBlock(audio:AudioBuffer,from:number,to:number,channels:number,bits:number){
  const data=new DataView(new ArrayBuffer((to-from)*channels*(bits/8)));
  const a=audio.getChannelData(0),b=audio.getChannelData(audio.numberOfChannels-1);
  let pos=0;
  for(let i=from;i<to;i++)for(let k=0;k<channels;k++){
    const sample=channels===1?(a[i]+b[i])/2:k?b[i]:a[i];
    if(bits===32)data.setFloat32(pos,sample,true);
    else{
      const max=2**(bits-1);
      const val=Math.round(Math.max(-1,Math.min(1,sample))*(sample<0?max:max-1));
      data.setUint16(pos,val,true);if(bits===24)data.setUint8(pos+2,val>>16);
    }
    pos+=bits/8;
  }
  return data.buffer;
}
export function encodeWav(audio:AudioBuffer,bits=16,ch=2){
  const pad=(audio.length*ch*bits/8)%2;
  return new Blob([wavHeader(audio.length,audio.sampleRate,ch,bits),wavBlock(audio,0,audio.length,ch,bits),new Uint8Array(pad)],{type:'audio/wav'});
}
function mp3Encoder(channels:number,rate:number,bitrate:number){
  const api = (globalThis as typeof globalThis & { lamejs?: { Mp3Encoder: new (channels: number, rate: number, bitrate: number) =>
    { encodeBuffer: (left: Int16Array, right: Int16Array) => Int8Array; flush: () => Int8Array } } }).lamejs;
  if (!api) throw Error('MP3 编码器未加载。请使用离线发布版，或先导出 WAV。');
  return new api.Mp3Encoder(channels,rate,bitrate);
}
function pcm(audio:AudioBuffer,channel:number,from:number,to:number){
  const a=audio.getChannelData(Math.max(0,channel)),b=audio.getChannelData(1);
  const out=new Int16Array(to-from);
  for(let i=from;i<to;i++){
    const x=channel===-1?(a[i]+b[i])/2:a[i];
    out[i-from]=Math.round(Math.max(-1,Math.min(1,x))*(x<0?32768:32767));
  }
  return out;
}
export async function exportAudio(score:Score,mix:ReadonlyMap<string,MixChannel>,range:MusicRange|undefined,format:'wav'|'mp3',
    options:AudioSettings,progress:(pct:number)=>void,signal:AbortSignal,chunkLimit=frameBudget){
  await factorySoundsReady;
  const {rate,channels,tail,bits,bitrate}=options;
  const {seconds,tones}=timeline(score,range);
  const primaryCount=score.lanes.filter(l=>!l.parent).length;
  const frames=Math.ceil((seconds+tail)*rate);
  const encoder=format==='mp3'?mp3Encoder(channels,rate,bitrate):undefined;
  const files:BlobPart[]=encoder?[]:[wavHeader(frames,rate,channels,bits)];
  // Multiples of both 128 (Web Audio) and 1152 (MP3) preserve the time grid.
  const chunk=frames<=chunkLimit?frames:Math.max(1152,Math.floor(Math.min(chunkLimit,rate*45)/1152)*1152);
  let seam:Float32Array[]|undefined;
  for(let from=0;from<frames;from+=chunk){
    signal.throwIfAborted();
    const end=Math.min(frames,from+chunk);
    const {audio,offset}=await renderPart(tones,mix,false,rate,from,end,primaryCount);
    if(seam)seam.forEach((part,c)=>{
      const samples=audio.getChannelData(c);
      for(let i=0;i<part.length;i++)if(Math.abs(part[i]-samples[offset-part.length+i])>1/32768)
        throw Error('无法保证声音连续，请缩小导出范围或降低采样率。');
    });
    seam=[0,1].map(c=>audio.getChannelData(c).slice(-Math.min(8192,end-from)));
    const pieces:BlobPart[]=[];
    const step=encoder?1152:65536;
    for(let at=from;at<end;at+=step){
      if(((at-from)/step)%(encoder?64:4)===0){
        progress(Math.floor(at/frames*100));await new Promise(r=>setTimeout(r,0));signal.throwIfAborted();
      }
      const i=offset+at-from,j=i+Math.min(end-at,step);
      if(encoder){
        const left=pcm(audio,channels===1?-1:0,i,j);
        pieces.push(new Uint8Array(encoder.encodeBuffer(left,channels===1?left:pcm(audio,1,i,j))));
      }else pieces.push(wavBlock(audio,i,j,channels,bits));
    }
    files.push(new Blob(pieces));
  }
  if(encoder)files.push(new Uint8Array(encoder.flush()));
  else if((frames*channels*bits/8)%2)files.push(new Uint8Array(1));
  progress(100);
  return new Blob(files,{type:encoder?'audio/mpeg':'audio/wav'});
}

type MidiEvent = { at: number; order?: number; data: number[] };
const ppq = 960;
const tick = (at: number) => Math.round(at * ppq / QUARTER);
function midiMeter(bar: ReturnType<typeof measureTable>[number]) {
  if (bar.actualMeter) return bar.actualMeter;
  if (bar.length === meterLength(bar.meter)) return bar.meter;
  const denominator = [bar.meter.denominator, 4, 8, 16, 2].find(unit => {
    const numerator = bar.length * unit / (4 * QUARTER);
    return Number.isInteger(numerator) && numerator >= 1 && numerator <= 16;
  });
  return denominator ? { numerator: bar.length * denominator / (4 * QUARTER), denominator } : bar.meter;
}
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

export function exportMidi(score: Score, mix: ReadonlyMap<string, MixChannel>, respectSolo = false,range?:MusicRange) {
  const { bars, plan, clock } = performance(score,range);
  const end = tick(plan.length);
  const header: MidiEvent[] = [{ at: 0, data: meta(3, new TextEncoder().encode(score.title)) }];
  const cuts = new Set([0, ...clock.cuts]);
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
    const meter = midiMeter(bar);
    const next = [meter.numerator, meter.denominator, bar.key.fifths, bar.key.degree].join('/');
    if (next === signature) continue;
    signature = next;
    const at = tick(segment.at + Math.max(0, bar.start - segment.start));
    header.push({ at, data: meta(88, [meter.numerator, Math.log2(meter.denominator), 24, 8]) });
    header.push({ at, data: meta(89, [bar.key.fifths & 255, Number(bar.key.degree === 6)]) });
  }
  const tracks = [track(header, end)];
  const melodic = melodicTracks(plan.tones);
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
    const channel = melodic.has(lane.id) && !drumKit ? channelIds.shift() : 9;
    if (channel === undefined) throw Error('标准 MIDI 最多可独立导出 15 个旋律通道。请选择较少的声部，或导出音频。');
    const events: MidiEvent[] = [{ at: 0, data: meta(3, new TextEncoder().encode(lane.name)) }];
    if (channel !== 9) events.push(
      { at: 0, data: [192 + channel, sound?.program ?? 0] },
      { at: 0, data: [176 + channel, 10, Math.round(63.5*(1+(settings.pan??0)))] },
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
      const velocity = 127 * (tone.level <= .72 ? tone.level : 1-.28*Math.exp(-2*(tone.level-.72))) * (percussion ? level : 1);
      events.push({ at: start, order: 1, data: [144 + route, pitch, Math.max(1, Math.min(127, Math.round(velocity)))] },
        { at: stop, data: [128 + route, pitch, 0] });
    }
    tracks.push(track(events, end));
  }
  return { blob: new Blob([Uint8Array.from([...key('MThd'), ...bytes(6, 4), ...bytes(1, 2), ...bytes(tracks.length, 2), ...bytes(ppq, 2)]),
    ...tracks], { type: 'audio/midi' }), warnings: [...missingEffects] };
}
