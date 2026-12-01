# Trims a sound pack with no fresh compression: radio packs lose the lines nothing in src/ says any more, effects packs
# the takes nothing in clips.ts points at (a sound swapped by splicing leaves its old take behind). It drops whole Opus
# packets and whole MP3 frames in the silence round each, the same length from both (a multiple of 0.18 s: 9 Opus
# packets, 5 MP3 frames), and shifts clips.ts to match; everything kept is the original bytes. A cut ends at least
# 0.2 s before the next sound: an MP3 frame borrows bytes from the few before it, so the first frames after a cut
# decode wrong (in silence, unheard). From the repo:   python3 tools/voices/trim.py src/voice   (or src/west/sfx ...)
import glob, json, re, struct, sys, os, math, subprocess
pack = out = sys.argv[1].rstrip('/')
SFXP = os.path.exists(f'{pack}/sfx.ogg'); NAME = 'sfx' if SFXP else 'radio'
KB = {e: os.path.getsize(f'{pack}/{NAME}.{e}') // 1024 for e in ('ogg', 'mp3')}
t = open(f'{pack}/clips.ts').read(); head = t.split('export const')[0]
rows = [(json.loads('"' + k + '"'), float(s), l) for k, s, l in re.findall(r'^  "((?:[^"\\]|\\.)+)": \[([\d.]+), ([\d.]+)\]', t, re.M)]
if SFXP: spans = sorted((float(a), float(a) + float(b)) for a, b in re.findall(r'\[([\d.]+), ([\d.]+)\]', t))
else:
    said = ''.join(open(f).read() for f in glob.glob('src/**/*.ts', recursive=True) if not f.endswith('clips.ts'))
    dead = {k for k, *_ in rows if not any(x in said for x in (k.split('|', 1)[1], k.split('|', 1)[1].replace("'", "\\'")))}
    order = sorted(rows, key=lambda r: r[1])

def probe(f):
    return subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'a', '-show_packets', '-show_streams', '-read_intervals', '%+#1', '-show_entries', 'packet=pts_time:packet_side_data:stream=sample_rate', '-of', 'json', f], capture_output=True, text=True).stdout
PO = float(re.search(r'"pts_time": "([-\d.]+)"', probe(f'{pack}/{NAME}.ogg')).group(1))  # opus packet i starts at PO + 0.02 i (decoded time)
pm_ = probe(f'{pack}/{NAME}.mp3'); m = re.search(r'"skip_samples": (\d+)', pm_); SR = int(re.search(r'"sample_rate": "(\d+)"', pm_).group(1))
DM = int(m.group(1)) / SR if m else 0.0  # mp3 frame j starts at 0.036 j - DM (576 samples at 16 kHz, 1152 at 32 kHz: 36 ms either way)
assert SR in (16000, 32000)

def window(prev_end, nxt, first, last, label):  # the cut: whole 0.18 s blocks inside the silence between two kept sounds
    po = math.ceil((prev_end + 0.03 - PO) / 0.02 - 1e-9); ao = PO + po * 0.02
    pm = math.ceil((prev_end + 0.03 + DM) / 0.036 - 1e-9); am = pm * 0.036 - DM
    room = (nxt - 0.2 if nxt is not None else last + 0.3) - max(ao, am)
    n = math.floor(room / 0.18 + 1e-9); D = n * 0.18
    print(f'  cut {label}: {D:.2f}s (left: head {max(0, max(ao, am) - first):.3f}s, tail {max(0, last - (min(ao, am) + D)):.3f}s)')
    if n > 0: cuts.append((po, pm, n, D, min(ao, am)))
cuts = []  # (first opus packet, first mp3 frame, 0.18 s blocks, seconds, start in old time)
if SFXP:
    dur = float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f'{pack}/sfx.ogg'], capture_output=True, text=True).stdout)
    end = 0.0
    for s0, s1 in spans + [(None, None)]:
        nxt = s0 if s0 is not None else None
        if (nxt if nxt is not None else dur) - end > 0.5: window(end, nxt, end, nxt if nxt is not None else dur, f'{end:.2f}-{(nxt if nxt is not None else dur):.2f}')
        if s1 is not None: end = max(end, s1)
else:
    i = 0
    while i < len(order):
        if order[i][0] not in dead: i += 1; continue
        j = i
        while j + 1 < len(order) and order[j + 1][0] in dead: j += 1
        prev_end = order[i - 1][1] + float(order[i - 1][2]) if i > 0 else 0.0
        nxt = order[j + 1][1] - 0.02 if j + 1 < len(order) else None
        window(prev_end, nxt, order[i][1] - 0.02, order[j][1] + float(order[j][2]), ", ".join(r[0] for r in order[i:j+1])); i = j + 1

if not cuts: sys.exit(print('  nothing to cut'))

# ---- Opus in Ogg: read the packets, drop the cut ones, write fresh pages ----
T = []
for b in range(256):
    r = b << 24
    for _ in range(8): r = ((r << 1) ^ 0x04C11DB7) & 0xFFFFFFFF if r & 0x80000000 else (r << 1) & 0xFFFFFFFF
    T.append(r)
def crc32(d):
    c = 0
    for x in d: c = ((c << 8) & 0xFFFFFFFF) ^ T[((c >> 24) ^ x) & 0xFF]
    return c
raw = open(f'{pack}/{NAME}.ogg', 'rb').read(); p = 0; pkts = []; buf = b''; serial = None
while p < len(raw):
    assert raw[p:p + 4] == b'OggS'
    serial = struct.unpack_from('<I', raw, p + 14)[0]; ns = raw[p + 26]; segs = raw[p + 27:p + 27 + ns]; p += 27 + ns
    for s in segs:
        buf += raw[p:p + s]; p += s
        if s < 255: pkts.append(buf); buf = b''
heads, audio = pkts[:2], pkts[2:]
def dur(pk):  # samples at 48 kHz in an Opus packet (RFC 6716, 3.1)
    toc = pk[0]; cfg = toc >> 3
    fs = [480, 960, 1920, 2880][cfg & 3] if cfg < 12 else [480, 960][cfg & 1] if cfg < 16 else [120, 240, 480, 960][cfg & 3]
    c = toc & 3; n = 1 if c == 0 else 2 if c in (1, 2) else pk[1] & 0x3F
    return fs * n
assert all(dur(a) == 960 for a in audio), 'every packet 20 ms'
drop = set()
for po, pm, n, D, _ in cuts: drop.update(range(po, po + 9 * n))
kept = [a for k, a in enumerate(audio) if k not in drop]
def page(pk_list, gran, seq, flag):
    lace = b''.join(bytes([255] * (len(x) // 255) + [len(x) % 255]) for x in pk_list)
    h = b'OggS' + bytes([0, flag]) + struct.pack('<qII', gran, serial, seq) + b'\0\0\0\0' + bytes([len(lace)]) + lace
    body = h + b''.join(pk_list); return body[:22] + struct.pack('<I', crc32(body)) + body[26:]
o = [page([heads[0]], 0, 0, 2), page([heads[1]], 0, 1, 0)]; seq = 2; g = 0
for k in range(0, len(kept), 50):
    chunk = kept[k:k + 50]; g += 960 * len(chunk)
    o.append(page(chunk, g, seq, 4 if k + 50 >= len(kept) else 0)); seq += 1
open(f'{out}/{NAME}.ogg', 'wb').write(b''.join(o))

# ---- MP3: slice frames by bytes, fix the Xing/Info frame count ----
raw = open(f'{pack}/{NAME}.mp3', 'rb').read(); p = 0
if raw[:3] == b'ID3': p = 10 + ((raw[6] << 21) | (raw[7] << 14) | (raw[8] << 7) | raw[9])
pre_bytes = raw[:p]; frames = []
BR = {1: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160], 3: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]}
while p + 4 <= len(raw):
    h = struct.unpack_from('>I', raw, p)[0]
    if h >> 21 != 0x7FF: break  # (an ID3v1 tag or the like at the end)
    ver = (h >> 19) & 3; br = BR[3 if ver == 3 else 1][(h >> 12) & 15]; sr = {3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000]}[ver][(h >> 10) & 3]
    size = (144 if ver == 3 else 72) * br * 1000 // sr + ((h >> 9) & 1); frames.append(raw[p:p + size]); p += size
tail = raw[p:]
info = frames[0] if (b'Xing' in frames[0][:64] or b'Info' in frames[0][:64]) else None
body = frames[1:] if info else frames
mdrop = set()
for po, pm, n, D, _ in cuts: mdrop.update(range(pm, pm + 5 * n))
mk = [f for k, f in enumerate(body) if k not in mdrop]
if info:
    info = bytearray(info); x = info.find(b'Xing') if b'Xing' in info[:64] else info.find(b'Info'); flags = struct.unpack_from('>I', info, x + 4)[0]; q = x + 8
    if flags & 1: struct.pack_into('>I', info, q, len(mk)); q += 4
    if flags & 2: struct.pack_into('>I', info, q, len(info) + sum(map(len, mk))); q += 4
    if flags & 4: info[q:q + 100] = bytes(int(i * 2.56) for i in range(100))  # seek table: an even spread (only seeking uses it)
    mk = [bytes(info)] + mk
open(f'{out}/{NAME}.mp3', 'wb').write(pre_bytes + b''.join(mk) + tail)

def shift(s): return sum(D for *_, D, at in cuts if at < s)
with open(f'{out}/clips.ts', 'w') as fh:
    if SFXP: fh.write(re.sub(r'\[([\d.]+), ([\d.]+)\]', lambda m: f'[{round(float(m.group(1)) - shift(float(m.group(1))), 4)}, {m.group(2)}]', t))
    else:
        keep = [(k, round(s - shift(s), 3), l) for k, s, l in rows if k not in dead]
        fh.write(head + 'export const CLIPS: Record<string, [number, number]> = {\n' + ''.join(f'  {json.dumps(k)}: [{s}, {l}],\n' for k, s, l in keep) + '};\n')
print(f'  {round(sum(c[3] for c in cuts), 2)} s cut; ogg {KB["ogg"]} -> {os.path.getsize(f"{out}/{NAME}.ogg") // 1024} KB, mp3 {KB["mp3"]} -> {os.path.getsize(f"{out}/{NAME}.mp3") // 1024} KB')
