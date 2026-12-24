// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
/* =====================================================================
   Any recording → 16 kHz mono, piece by piece (so that a three-hour file does not fill the memory)
   ===================================================================== */
async function decode16(buf) { // short pieces: Chrome decodes and resamples
  const ab = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(buf);
  const n = ab.numberOfChannels, out = new Float32Array(ab.getChannelData(0));
  if (n > 1) { for (let c = 1; c < n; c++) { const d = ab.getChannelData(c); for (let i = 0; i < out.length; i++) out[i] += d[i]; } for (let i = 0; i < out.length; i++) out[i] /= n; }
  return out;
}
// Streaming resampler (windowed sinc) for decoders that hand out raw samples.
class Resampler {
  constructor(rate) {
    const g = (a, b) => (b ? g(b, a % b) : a), d = g(rate, 16000);
    this.up = 16000 / d; this.down = rate / d; this.same = rate === 16000;
    const r = Math.max(1, rate / 16000), half = Math.ceil(12 * r), fc = 0.94 / r;
    this.half = half; this.tab = [];
    for (let p = 0; p < this.up; p++) {
      const t = new Float32Array(half * 2), fr = p / this.up; let sum = 0;
      for (let k = 0; k < half * 2; k++) { const x = k - half + 1 - fr, w = Math.abs(x) >= half ? 0 : 0.5 + 0.5 * Math.cos(Math.PI * x / half); const y = x === 0 ? 1 : Math.sin(Math.PI * x * fc) / (Math.PI * x * fc); t[k] = y * w; sum += t[k]; }
      for (let k = 0; k < t.length; k++) t[k] /= sum;
      this.tab.push(t);
    }
    this.buf = new Float32Array(half); this.i = 0; this.ph = 0;   // half a window of silence before the start
  }
  push(x) {
    if (this.same) return x;
    const b = new Float32Array(this.buf.length + x.length); b.set(this.buf); b.set(x, this.buf.length);
    const out = new Float32Array(Math.ceil((b.length - this.i) * this.up / this.down) + 2), L = this.half * 2; let n = 0, i = this.i, ph = this.ph;
    while (i + L <= b.length) {
      const t = this.tab[ph]; let s = 0; for (let k = 0; k < L; k++) s += b[i + k] * t[k];
      out[n++] = s; ph += this.down; i += Math.floor(ph / this.up); ph %= this.up;
    }
    const keep = Math.min(i, b.length); this.buf = b.slice(keep); this.i = i - keep; this.ph = ph;
    return out.subarray(0, n);
  }
}
const fourcc = (dv, o) => String.fromCharCode(dv.getUint8(o), dv.getUint8(o + 1), dv.getUint8(o + 2), dv.getUint8(o + 3));

/* ---------- WAV ---------- */
async function* wavPieces(blob, head) {
  let o = 12, fmt = null, data = 0, size = 0;
  while (o + 8 < head.byteLength) {
    const id = fourcc(head, o), n = head.getUint32(o + 4, true);
    if (id === 'fmt ') fmt = new Uint8Array(head.buffer.slice(head.byteOffset + o + 8, head.byteOffset + o + 8 + n));
    if (id === 'data') { data = o + 8; size = n; break; }
    o += 8 + n + (n & 1);
  }
  if (!fmt || !data) { yield await decode16(await blob.arrayBuffer()); return; }
  const f = new DataView(fmt.buffer), rate = f.getUint32(4, true), align = f.getUint16(12, true) || 2;
  const end = !size || size === 0xffffffff || data + size > blob.size ? blob.size : data + size;
  const step = rate * 30 * align;
  for (let a = data; a < end; a += step) {
    const b = Math.min(end, a + step), h1 = new Uint8Array(28 + fmt.length), v = new DataView(h1.buffer);
    const put = (at, s) => { for (let i = 0; i < 4; i++) h1[at + i] = s.charCodeAt(i); };
    put(0, 'RIFF'); v.setUint32(4, 20 + fmt.length + (b - a), true); put(8, 'WAVE'); put(12, 'fmt '); v.setUint32(16, fmt.length, true); h1.set(fmt, 20); put(20 + fmt.length, 'data'); v.setUint32(24 + fmt.length, b - a, true);
    yield await decode16(await new Blob([h1, blob.slice(a, b)]).arrayBuffer());
  }
}

/* ---------- MP3 ---------- */
const MP3_BR = [[0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]];
function mp3Frame(b, i) { // { size, spf, rate } or null
  if (b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) return null;
  const ver = (b[i + 1] >> 3) & 3, layer = (b[i + 1] >> 1) & 3, br = b[i + 2] >> 4, sr = (b[i + 2] >> 2) & 3, pad = (b[i + 2] >> 1) & 1;
  if (ver === 1 || layer !== 1 || br === 0 || br === 15 || sr === 3) return null;
  const v1 = ver === 3, rate = [44100, 48000, 32000][sr] / (v1 ? 1 : ver === 2 ? 2 : 4), spf = v1 ? 1152 : 576;
  return { size: Math.floor(spf / 8 * MP3_BR[v1 ? 0 : 1][br] * 1000 / rate) + pad, spf, rate };
}
async function* mp3Pieces(blob) {
  const at = []; let info = null, pos = 0, B = 4 << 20;
  const h0 = new Uint8Array(await blob.slice(0, 10).arrayBuffer());
  if (h0[0] === 0x49 && h0[1] === 0x44 && h0[2] === 0x33) pos = 10 + ((h0[6] & 127) << 21 | (h0[7] & 127) << 14 | (h0[8] & 127) << 7 | (h0[9] & 127));
  while (pos < blob.size - 4) { // where every frame begins
    const b = new Uint8Array(await blob.slice(pos, pos + B).arrayBuffer()); let i = 0;
    while (i + 4 <= b.length) {
      const f = mp3Frame(b, i);
      if (f && (!info || f.rate === info.rate)) {
        if (!info) { const g = i + f.size + 4 <= b.length ? mp3Frame(b, i + f.size) : f; if (!g || g.rate !== f.rate) { i++; continue; } info = f; }
        at.push(pos + i); i += f.size;
      } else i++;
    }
    pos += i;
  }
  if (!info || at.length < 4) { yield await decode16(await blob.arrayBuffer()); return; }
  at.push(blob.size);
  const per = Math.round(30 * info.rate / info.spf), PRE = 12;
  for (let a = 0; a < at.length - 1; a += per) {
    const e = Math.min(at.length - 1, a + per), s = Math.max(0, a - PRE);
    const x = await decode16(await blob.slice(at[s], at[e]).arrayBuffer());
    const want = Math.round((e - a) * info.spf * 16000 / info.rate);   // the frames before `a` only warm up the decoder
    if (x.length >= want) yield x.subarray(x.length - want);
    else { const y = new Float32Array(want); y.set(x, want - x.length); yield y; }
  }
}

/* ---------- M4A / MP4 with AAC (phone recorders) ---------- */
async function mp4Audio(blob) {
  let off = 0, moov = null;
  while (off + 8 <= blob.size) {
    const v = new DataView(await blob.slice(off, off + 16).arrayBuffer());
    let n = v.getUint32(0), hd = 8; const t = fourcc(v, 4);
    if (n === 1) { n = Number(v.getBigUint64(8)); hd = 16; } else if (n === 0) n = blob.size - off;
    if (t === 'moov') { moov = new DataView(await blob.slice(off + hd, off + n).arrayBuffer()); break; }
    if (n < 8) return null;
    off += n;
  }
  if (!moov) return null;
  const kids = (a, b) => { const r = []; while (a + 8 <= b) { let n = moov.getUint32(a), hd = 8; if (n === 1) { n = Number(moov.getBigUint64(a + 8)); hd = 16; } if (n < 8) break; r.push({ t: fourcc(moov, a + 4), a: a + hd, b: Math.min(b, a + n) }); a += n; } return r; };
  const find = (list, t) => list.find((x) => x.t === t);
  for (const trak of kids(0, moov.byteLength).filter((x) => x.t === 'trak')) {
    const mdia = find(kids(trak.a, trak.b), 'mdia'); if (!mdia) continue;
    const m = kids(mdia.a, mdia.b), hdlr = find(m, 'hdlr'), minf = find(m, 'minf');
    if (!hdlr || !minf || fourcc(moov, hdlr.a + 8) !== 'soun') continue;
    const stbl = find(kids(minf.a, minf.b), 'stbl'); if (!stbl) continue;
    const s = kids(stbl.a, stbl.b), stsd = find(s, 'stsd'), stsz = find(s, 'stsz'), stsc = find(s, 'stsc'), stco = find(s, 'stco'), co64 = find(s, 'co64');
    if (!stsd || !stsz || !stsc || !(stco || co64) || fourcc(moov, stsd.a + 12) !== 'mp4a') return null;
    let e = -1; for (let i = stsd.a + 16; i + 4 < stsd.b; i++) if (fourcc(moov, i) === 'esds') { e = i + 8; break; }
    if (e < 0) return null;
    const len = () => { let n = 0, c; do { c = moov.getUint8(e++); n = n << 7 | (c & 127); } while (c & 128); return n; };
    if (moov.getUint8(e++) !== 3) return null; len(); e += 2; const fl = moov.getUint8(e++); if (fl & 128) e += 2; if (fl & 64) e += moov.getUint8(e) + 1; if (fl & 32) e += 2;
    if (moov.getUint8(e++) !== 4) return null; len(); e += 13; if (moov.getUint8(e++) !== 5) return null;
    const n5 = len(), asc = new Uint8Array(moov.buffer.slice(e, e + n5));
    const one = moov.getUint32(stsz.a + 4), cnt = moov.getUint32(stsz.a + 8), sizes = new Uint32Array(cnt), pos = new Float64Array(cnt);
    for (let i = 0; i < cnt; i++) sizes[i] = one || moov.getUint32(stsz.a + 12 + 4 * i);
    const nc = moov.getUint32((stco || co64).a + 4), chunk = (k) => (stco ? moov.getUint32(stco.a + 8 + 4 * k) : Number(moov.getBigUint64(co64.a + 8 + 8 * k)));
    const ne = moov.getUint32(stsc.a + 4); let i = 0;
    for (let q = 0; q < ne; q++) {
      const first = moov.getUint32(stsc.a + 8 + 12 * q) - 1, per = moov.getUint32(stsc.a + 12 + 12 * q), last = q + 1 < ne ? moov.getUint32(stsc.a + 8 + 12 * (q + 1)) - 1 : nc;
      for (let k = first; k < last && i < cnt; k++) { let p = chunk(k); for (let j = 0; j < per && i < cnt; j++, i++) { pos[i] = p; p += sizes[i]; } }
    }
    const aot = asc[0] >> 3, fi = (asc[0] & 7) << 1 | asc[1] >> 7, rate = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350][fi];
    if (!rate) return null;
    return { config: { codec: 'mp4a.40.' + aot, sampleRate: rate, numberOfChannels: Math.max(1, asc[1] >> 3 & 15), description: asc }, n: i, pos, sizes };
  }
  return null;
}
async function* mp4Pieces(blob, m) {
  let rs = null, out = [], n = 0, err = null;
  const dec = new AudioDecoder({
    error: (e) => { err = e; },
    output: (d) => {
      const c = d.numberOfChannels, len = d.numberOfFrames, x = new Float32Array(len), y = new Float32Array(len);
      for (let k = 0; k < c; k++) { d.copyTo(y, { planeIndex: k, format: 'f32-planar' }); for (let i = 0; i < len; i++) x[i] += y[i] / c; }
      if (!rs) rs = new Resampler(d.sampleRate);
      const z = rs.push(x); if (z.length) { out.push(z); n += z.length; }
      d.close();
    },
  });
  dec.configure(m.config);
  const flush = () => { const r = new Float32Array(n); let k = 0; for (const z of out) { r.set(z, k); k += z.length; } out = []; n = 0; return r; };
  for (let i = 0; i < m.n;) {
    let j = i, end = m.pos[i];   // one read from the disk for a run of neighbouring samples
    while (j < m.n && m.pos[j] === end && end - m.pos[i] < 1 << 20) { end += m.sizes[j]; j++; }
    const b = new Uint8Array(await blob.slice(m.pos[i], end).arrayBuffer());
    for (let k = i; k < j; k++) { const o = m.pos[k] - m.pos[i]; dec.decode(new EncodedAudioChunk({ type: 'key', timestamp: Math.round(k * 1024 / m.config.sampleRate * 1e6), data: b.subarray(o, o + m.sizes[k]) })); }
    i = j;
    while (dec.decodeQueueSize > 0 && !err) await sleep(4);
    if (err) throw err;
    if (n >= 16000 * 20) yield flush();
  }
  await dec.flush(); if (err) throw err;
  if (n) yield flush();
  dec.close();
}

async function* pcm16k(blob) {
  const head = new DataView(await blob.slice(0, 65536).arrayBuffer());
  if (head.byteLength < 16) throw new Error('empty');
  const t0 = fourcc(head, 0), t4 = fourcc(head, 4);
  if (t0 === 'RIFF' && fourcc(head, 8) === 'WAVE') { yield* wavPieces(blob, head); return; }
  const b = new Uint8Array(head.buffer);
  if (t0.startsWith('ID3') || mp3Frame(b, 0)) { yield* mp3Pieces(blob); return; }
  if (t4 === 'ftyp' && window.AudioDecoder) {
    let m = null;
    try { m = await mp4Audio(blob); if (m && !(await AudioDecoder.isConfigSupported(m.config)).supported) m = null; } catch { m = null; }
    if (m) { yield* mp4Pieces(blob, m); return; }
  }
  if (blob.size > 700 * 1024 * 1024) throw new Error('too-big');
  yield await decode16(await blob.arrayBuffer());
}
