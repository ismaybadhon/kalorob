# SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
# SPDX-License-Identifier: GPL-3.0-or-later
# Which recordings of earlier versions are offered when several old folders exist? A recording that is in more than one
# comes once, from the copy saved last. Usage: old_folders.py PORT DATA_DIR OLD_ROOT (program started with KL_OLD_ROOT)
import sys, os, re, json, shutil, urllib.request, time
PORT, DATA, R = sys.argv[1:4]; K = R + '/KothaLipi-v2.2/KothaLipi/KothaLipi-Files'; M = R + '/Mukhor-v3.0/Mukhor/Mukhor-Files'; C = R + '/Colorob-v3.1 (1)/Colorob/Colorob-Files'
shutil.rmtree(R, ignore_errors=True); T0 = time.time() - 9000
def rec(folder, id, age, text):
    d = os.path.join(folder, id); os.makedirs(d); f = d + '/transcript.json'
    json.dump({'v': 3, 'title': text, 'segs': []}, open(f, 'w')); json.dump({'title': text}, open(d + '/meta.json', 'w')); os.utime(f, (T0 + age, T0 + age))
rec(K, 'A', 0, 'A from KothaLipi'); rec(K, 'B', 500, 'B edited later in KothaLipi'); rec(K, 'C', 0, 'C deleted in Mukhor'); rec(K, 'D', 0, 'D already here'); rec(K, 'F', 0, 'F only in KothaLipi')
rec(M, 'A', 100, 'A copied to Mukhor and edited'); rec(M, 'B', 100, 'B copied to Mukhor'); rec(M, 'E', 0, 'E made in Mukhor'); rec(M + '/.trash', 'C', 100, 'C deleted in Mukhor')
rec(C, 'E', 900, 'E went on in Colorob'); rec(C, 'G', 0, 'G made in Colorob'); rec(K + '/.trash', 'E', 0, 'deleted in the oldest folder, but alive in Mukhor'); shutil.rmtree(DATA + '/D', ignore_errors=True); rec(DATA, 'D', 0, 'D already here')
bad = []
def say(ok, *more): print('PASS' if ok else 'FAIL', *more); bad.append(1) if not ok else None
B = 'http://127.0.0.1:' + PORT; tok = re.search(r'name="kl-token" content="([^"]+)"', urllib.request.urlopen(B + '/').read().decode()).group(1)
def call(p, body=None): return json.load(urllib.request.urlopen(urllib.request.Request(B + p, data=json.dumps(body).encode() if body is not None else None, headers={'X-KL-Token': tok}, method='POST' if body is not None else 'GET')))
pl = call('/api/old/find')['places']; got = {('Colorob' if 'Colorob' in p['path'] else 'Mukhor' if 'Mukhor' in p['path'] else 'KothaLipi'): p['ids'] for p in pl}; ok = got == {'KothaLipi': ['B', 'F'], 'Mukhor': ['A'], 'Colorob': ['E', 'G']}
say(ok, 'offered:', got)
r = call('/api/old/import', {'paths': [p['path'] for p in pl]}); t = {i: json.load(open(f'{DATA}/{i}/transcript.json'))['title'] for i in 'ABEFG'}
say(r == {'done': 5, 'failed': 0} and t == {'A': 'A copied to Mukhor and edited', 'B': 'B edited later in KothaLipi', 'E': 'E went on in Colorob', 'G': 'G made in Colorob', 'F': 'F only in KothaLipi'}, r, t)
say(call('/api/old/find')['places'] == [] and os.path.isdir(K + '/A') and os.path.isdir(M + '/A'), 'nothing left to offer; old folders untouched')
sys.exit(1 if bad else 0)
