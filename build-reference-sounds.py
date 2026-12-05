"""Build the compact factory SoundFont from the documented upstream samples."""
import argparse
import gzip
import json
import struct
import subprocess
from array import array
from pathlib import Path

RATE = 22050


def chunk(tag, content):
    return struct.pack('<4sI', tag.encode(), len(content)) + content + bytes(len(content) % 2)


def section(kind, entries):
    return chunk('LIST', kind.encode() + b''.join(entries))


def records(data):
    result = {}

    def read(start, end):
        while start + 8 <= end:
            tag, length = struct.unpack_from('<4sI', data, start)
            at = start + 8
            if tag == b'LIST':
                read(at + 4, at + length)
            else:
                result[tag] = memoryview(data)[at:at + length]
            start = at + length + length % 2

    read(12, len(data))
    return result


def resample(data, flags):
    process = subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', *flags, '-i', 'pipe:0',
                              '-ac', '1', '-ar', str(RATE), '-f', 's16le', 'pipe:1'],
                             input=data, stdout=subprocess.PIPE, check=True)
    return array('h', process.stdout)


def piano_zones(path):
    blocks = records(path.read_bytes())
    headers = list(struct.iter_unpack('<20sIIIIIBbHH', blocks[b'shdr']))[:-1]
    frames = blocks[b'smpl']
    selected = sorted(set(range(0, len(headers), 2)) | {len(headers) - 1})
    tones = []
    for index in selected:
        _, start, end, _, _, rate, root, correction, _, _ = headers[index]
        end = min(end, start + int((3.4 if root < 57 else 2.7) * rate))
        pcm = resample(frames[start * 2:end * 2], ['-f', 's16le', '-ar', str(rate), '-ac', '1'])
        fade = min(RATE // 3, len(pcm))
        for frame in range(fade):
            tail = len(pcm) - fade + frame
            pcm[tail] = round(pcm[tail] * (fade - 1 - frame) / fade)
        tones.append((root, correction, pcm, 0, 0))
    return [(0 if index == 0 else (tones[index - 1][0] + root) // 2 + 1,
             127 if index + 1 == len(tones) else (root + tones[index + 1][0]) // 2,
             root, correction, pcm, start, end)
            for index, (root, correction, pcm, start, end) in enumerate(tones)]


def choir_zones(folder):
    definition = json.loads((folder / 'Ahh Choir.json').read_text(encoding='utf-8'))
    for entry in definition['zones']:
        generator = entry['generators']
        name = generator.get('sample', '')
        if not name.endswith('-L'):
            continue
        low, high = map(int, generator['keyRange'].split('-'))
        meta = json.loads((folder / f'{name}.json').read_text(encoding='utf-8'))
        source = (folder / f'{name}.flac').read_bytes()
        # STREAMINFO stores the original sample rate on 20 bits.
        rate = int.from_bytes(source[18:21], 'big') >> 4
        pcm = resample(source, [])
        start = round(meta['start_loop'] * RATE / rate)
        end = round(meta['end_loop'] * RATE / rate)
        peak = max(map(abs, pcm))
        crossing = next((index for index, value in enumerate(pcm) if abs(value) > peak * .09), 0)
        trim = max(0, min(crossing - RATE // 70, start - RATE // 12))
        yield low, high, meta['original_key'], meta['correction'], pcm[trim:end + 12], start - trim, end - trim


def make_bank(programs):
    phdr, pbag, pgen, inst, ibag, igen, shdr = [], [], [], [], [], [], []
    data = bytearray()
    for program, name, zones in programs:
        phdr.append(struct.pack('<20sHHHIII', name, program, 0, len(pbag), 0, 0, 0))
        pbag.append(struct.pack('<HH', len(pgen), 0))
        pgen.append(struct.pack('<HH', 41, len(inst)))
        inst.append(struct.pack('<20sH', name, len(ibag)))
        for low, high, root, correction, pcm, loop_start, loop_end in zones:
            ibag.append(struct.pack('<HH', len(igen), 0))
            igen.extend(struct.pack('<HH', *item) for item in [(43, low | high << 8), (54, int(loop_end > loop_start)), (53, len(shdr))])
            start = len(data) // 2
            end = start + len(pcm)
            shdr.append(struct.pack('<20sIIIIIBbHH', f'{name.decode()} {root}'.encode(), start, end,
                                    start + loop_start, start + loop_end, RATE, root, correction, 0, 1))
            data.extend(pcm.tobytes())
            data.extend(bytes(92))
    phdr.append(struct.pack('<20sHHHIII', b'EOP', 0, 0, len(pbag), 0, 0, 0))
    pbag.append(struct.pack('<HH', len(pgen), 0))
    pgen.append(bytes(4))
    inst.append(struct.pack('<20sH', b'EOI', len(ibag)))
    ibag.append(struct.pack('<HH', len(igen), 0))
    igen.append(bytes(4))
    shdr.append(struct.pack('<20sIIIIIBbHH', b'EOS', 0, 0, 0, 0, 0, 0, 0, 0, 0))
    tables = [('phdr', phdr), ('pbag', pbag), ('pmod', [bytes(10)]), ('pgen', pgen), ('inst', inst),
              ('ibag', ibag), ('imod', [bytes(10)]), ('igen', igen), ('shdr', shdr)]
    return chunk('RIFF', b'sfbk' + section('INFO', [chunk('ifil', b'\x02\0\x01\0'), chunk('INAM', b'Shupu Factory\0')]) +
                 section('sdta', [chunk('smpl', data)]) + section('pdta', [chunk(name, b''.join(rows)) for name, rows in tables]))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('piano', type=Path)
    parser.add_argument('choir_directory', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    bank = make_bank([(0, b'Piano', piano_zones(args.piano)), (52, b'Choir', choir_zones(args.choir_directory))])
    args.output.write_bytes(gzip.compress(bank, compresslevel=9, mtime=0))
    print(f'{len(bank):,} bytes SF2; {args.output.stat().st_size:,} bytes compressed')


if __name__ == '__main__':
    main()
