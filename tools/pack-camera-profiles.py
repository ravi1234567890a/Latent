#!/usr/bin/env python3
"""Packs camera profiles from RawTherapee's rtdata/dcpprofiles into data/cameras.json.
Only profiles whose own copyright tag says public domain or CC0 are taken.
Usage: python3 -I tools/pack-camera-profiles.py <dcpprofiles folder> <data/cameras.json>"""
import array, base64, glob, json, os, re, struct, sys, zlib

SIZE = {1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8, 11: 4, 12: 8}
FMT = {1: 'B', 3: 'H', 4: 'I', 7: 'B', 9: 'i', 11: 'f', 12: 'd'}


def tags(path):
    b = open(path, 'rb').read()
    e = '<' if b[:2] == b'II' else '>'
    o = struct.unpack(e + 'I', b[4:8])[0]
    out = {}
    for i in range(struct.unpack(e + 'H', b[o:o + 2])[0]):
        tag, ty, n, v = struct.unpack(e + 'HHI4s', b[o + 2 + i * 12:o + 14 + i * 12])
        sz = SIZE[ty] * n
        d = v[:sz] if sz <= 4 else b[struct.unpack(e + 'I', v)[0]:][:sz]
        if ty == 2:
            out[tag] = d.rstrip(b'\0').decode('utf8', 'replace')
        elif ty in (5, 10):
            q = struct.unpack(e + str(2 * n) + ('I' if ty == 5 else 'i'), d)
            out[tag] = [q[j * 2] / q[j * 2 + 1] for j in range(n)]
        else:
            out[tag] = list(struct.unpack(e + str(n) + FMT[ty], d))
    return out


key = lambda s: re.sub(r'[^a-z0-9]+', ' ', s.lower().replace('corporation', '')).strip()
src, dst = sys.argv[1:3]
alias = {key(k): [key(x) for x in v] for k, v in json.loads(re.sub(r',(\s*})', r'\1', re.sub(r'//.*', '', open(os.path.join(src, 'camera_model_aliases.json')).read()))).items()}
index, profiles = {}, {}
for f in sorted(glob.glob(os.path.join(src, '*.dcp'))):
    t = tags(f)
    if t.get(50942) not in ('public domain', 'RawTherapee CC0'):
        continue
    k = key(os.path.basename(f)[:-4])
    r = {'i': [t.get(50778, [21])[0], t.get(50779, [0])[0]]}
    for n, tag in (('cm1', 50721), ('cm2', 50722), ('fm1', 50964), ('fm2', 50965)):
        if tag in t:
            r[n] = [round(x, 5) for x in t[tag]]
    if 50938 in t:
        r['d'] = t[50937]
        # Both tables as 16-bit differences between neighbors, low bytes first and then high bytes, deflated.
        v = []
        for tag in (50938, 50939):
            v += [max(-32768, min(32767, round(x * (100 if i % 3 == 0 else 10000)))) for i, x in enumerate(t.get(tag, []))]
        d = [(x - (v[i - 3] if i > 2 else 0)) & 65535 for i, x in enumerate(v)]
        r['z'] = base64.b64encode(zlib.compress(bytes(x & 255 for x in d) + bytes(x >> 8 for x in d), 9)).decode()
    name = k.replace(' ', '-')
    profiles[name] = r
    for x in [k] + alias.get(k, []):
        index[x] = name
json.dump({'names': index, 'profiles': profiles}, open(dst, 'w'), separators=(',', ':'), sort_keys=True)
print(len(set(index.values())), 'profiles,', len(index), 'names')
