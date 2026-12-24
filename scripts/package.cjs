// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
// npm run package -> release/Kalorob-Windows.zip and release/{version,first-run}.json (the names stay the same, so links to the latest release keep working)
// Needs dist/Kalorob.exe (npm run build), the engine/ folder (see engine/README.md) and, if you have built it, the phone app.
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const ROOT = path.join(__dirname, '..'), at = (...p) => path.join(ROOT, ...p), VERSION = process.env.VERSION || require('../package.json').version;
const NAME = 'Kalorob-Windows', OUT = at('release');

const crlf = (f, bom) => Buffer.from((bom ? '\uFEFF' : '') + fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\n/g, '\r\n'));
const files = [];
const add = (name, body) => files.push(['Kalorob/' + name, Buffer.isBuffer(body) ? body : fs.readFileSync(body)]);

add('Kalorob.exe', at('dist/Kalorob.exe'));
const apk = at('android/build/Kalorob-Mic.apk');
if (fs.existsSync(apk)) add('Kalorob-Mic.apk', apk); else console.warn('! android/build/Kalorob-Mic.apk is missing: the zip is made without the phone app');
add('Kalorob-Browser.html', Buffer.from(require('./page.cjs')().replace('__KL_TOKEN__', '').replace('__KL_SERVER__', '0')));
add('README.txt', crlf(at('desktop/README.txt'), true));
add('LICENSE.txt', crlf(at('LICENSE')));
for (const f of ['sherpa-onnx-c-api.dll', 'onnxruntime.dll', 'onnxruntime_providers_shared.dll', 'ThirdPartyNotices-onnxruntime.txt', 'wespeaker_en_voxceleb_resnet34_LM.onnx',
  'bangla/encoder.int8.onnx', 'bangla/decoder.onnx', 'bangla/joiner.onnx', 'bangla/tokens.txt', 'bangla/bpe.vocab']) {
  if (!fs.existsSync(at('engine', f))) { console.error(`engine/${f} is missing. See engine/README.md`); process.exit(1); }
  add('engine/' + f, at('engine', f));
}
add('engine/LICENSES.txt', crlf(at('engine/LICENSES.txt'), true));

/* ---------- a small zip writer (deflate, no extra packages) ---------- */
const TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function zip(list) {
  const d = new Date(), time = d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1, date = d.getFullYear() - 1980 << 9 | d.getMonth() + 1 << 5 | d.getDate();
  const body = [], dir = []; let pos = 0;
  for (const [name, data] of list) {
    const n = Buffer.from(name), packed = zlib.deflateRawSync(data, { level: 9 }), small = packed.length < data.length, b = small ? packed : data;
    const h = Buffer.alloc(26); h.writeUInt16LE(20, 0); h.writeUInt16LE(0, 2); h.writeUInt16LE(small ? 8 : 0, 4); h.writeUInt16LE(time, 6); h.writeUInt16LE(date, 8);
    h.writeUInt32LE(crc(data), 10); h.writeUInt32LE(b.length, 14); h.writeUInt32LE(data.length, 18); h.writeUInt16LE(n.length, 22);
    const c = Buffer.alloc(14); c.writeUInt32LE(pos, 10); // comment 2, disk 2, attributes 2 + 4: all 0; then where the file starts
    body.push(Buffer.from('PK\x03\x04', 'latin1'), h, n, b); dir.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), h, c, n); pos += 30 + n.length + b.length;
  }
  const cd = Buffer.concat(dir), end = Buffer.alloc(22); end.write('PK\x05\x06', 'latin1'); end.writeUInt16LE(list.length, 8); end.writeUInt16LE(list.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(pos, 16);
  return Buffer.concat([...body, cd, end]);
}
fs.mkdirSync(OUT, { recursive: true });
const z = zip(files); fs.writeFileSync(path.join(OUT, NAME + '.zip'), z);
if (fs.existsSync(apk)) fs.copyFileSync(apk, path.join(OUT, 'Kalorob-Mic.apk'));
// Fetched by copies whose user agreed to it (desktop/update.go). GitHub counts how often; the website shows the numbers.
fs.writeFileSync(path.join(OUT, 'version.json'), JSON.stringify({ version: VERSION, bn: require('../package.json').kalorob.news }) + '\n');
fs.writeFileSync(path.join(OUT, 'first-run.json'), JSON.stringify({ hello: 'Kalorob' }) + '\n');
console.log(NAME + '.zip', (z.length / 1048576).toFixed(1) + ' MB,', files.length, 'files');
