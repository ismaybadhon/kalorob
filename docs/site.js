// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
(() => {
'use strict';
const $ = (s, r = document) => r.querySelector(s), EN = document.documentElement.lang === 'en', CALM = matchMedia('(prefers-reduced-motion: reduce)');
const num = (n) => Number(n).toLocaleString(EN ? 'en-US' : 'bn-BD');

/* ---------- the line: a voice runs along the headline of the word ---------- */
// Where the headline sits in Anek Bangla (in em, from the font file), for weights from 400 on.
const TOP = (w) => (1252 + Math.max(0, w - 400) / 300 * 28) / 2000, THICK = (w) => (128 + Math.max(0, w - 400) / 300 * 96) / 2000, ASC = 1.25;
const cv = $('#line'), hero = $('#hero'), word = $('#word');
const line = {
  hist: new Float32Array(1400), hi: 0, a: 0, lv: 0, phase: 0, raf: 0, last: 0, V: 300,
  geom() {
    const hr = hero.getBoundingClientRect(), g = document.createRange(); g.selectNodeContents(word);
    const r = g.getBoundingClientRect(), cs = getComputedStyle(word), fs = parseFloat(cs.fontSize), w = +cs.fontWeight || 560;
    return { w: hr.width, y: r.top - hr.top + (ASC - TOP(w) + THICK(w) / 2) * fs, th: THICK(w) * fs, x0: r.right - hr.left - fs * 0.02, fs };
  },
  push(level, dt) {
    for (let i = Math.max(1, Math.round(dt * 100)); i > 0; i--) { this.a += (level - this.a) * (level > this.a ? 0.2 : 0.08); this.lv += (this.a - this.lv) * 0.2; this.hi = (this.hi + 1) % this.hist.length; this.hist[this.hi] = this.lv; }
    this.phase += dt;
  },
  at(sec) { const n = this.hist.length, k = Math.floor(sec * 100), f = sec * 100 - k; if (k >= n - 1) return 0; const a = this.hist[(this.hi - k + n) % n], b = this.hist[(this.hi - k - 1 + n) % n]; return a + (b - a) * f; },
  draw() {
    const g = this.geom(), d = Math.min(3, devicePixelRatio || 1), H = Math.ceil(g.y + g.fs * 0.4), c = cv.getContext('2d');
    if (cv.width !== Math.round(g.w * d) || cv.height !== Math.round(H * d)) { cv.width = Math.round(g.w * d); cv.height = Math.round(H * d); cv.style.width = g.w + 'px'; cv.style.height = H + 'px'; }
    c.setTransform(d, 0, 0, d, 0, 0); c.clearRect(0, 0, g.w, H);
    c.strokeStyle = '#1c2340'; c.lineWidth = g.th; c.lineJoin = 'round'; c.beginPath(); c.moveTo(0, g.y); c.lineTo(g.x0, g.y);
    const amp = g.fs * 0.2, k1 = 6.2832 / (g.fs * 0.86), k2 = 6.2832 / (g.fs * 0.5), s = this.phase * this.V;
    for (let x = g.x0; x <= g.w + 2; x += 2) { const a = this.at((g.w - x) / this.V) * amp * Math.min(1, (x - g.x0) / 90); c.lineTo(x, g.y + a * (0.66 * Math.sin((x + s) * k1) + 0.34 * Math.sin((x + s) * k2 + 1.1))); }
    c.stroke(); hero.style.setProperty('--drop', Math.round(g.y - $('.hero-grid').offsetTop + g.th + 34) + 'px');
  },
  span() { const g = this.geom(); return (g.w - g.x0) / this.V; },
  run() {
    this.until = 0; if (this.raf) return;
    this.last = performance.now();
    const step = (t) => { const dt = Math.min(0.1, (t - this.last) / 1000); this.last = t; this.push(demo.level(t), dt); this.draw(); this.raf = this.until && t > this.until ? 0 : requestAnimationFrame(step); };
    this.raf = requestAnimationFrame(step);
  },
  rest(sec) { this.until = performance.now() + sec * 1000; },   // stop there: the last words stay in the line, as in the app
  still() { this.hist.fill(0); this.a = this.lv = 0; const n = this.span() * 0.45; for (let t = 0; t < 1.6 + n; t += 0.01) this.push(t < 1.6 ? demo.voice(t) : 0, 0.01); this.draw(); },
};

/* ---------- the example: lines appear, one name is written, every line of that person changes ---------- */
const lis = [...document.querySelectorAll('#demo li')], note = $('#demo .note');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const demo = {
  talk: false, from: 0, run: 0,
  voice(s) { return 0.12 + 0.88 * Math.max(0, Math.sin(s * 17.3)) * (0.55 + 0.45 * Math.sin(s * 5.1 + 1)); },
  level(t) { return this.talk ? this.voice((t - this.from) / 1000) : 0; },
  end() { for (const li of lis) { li.classList.add('on'); const w = $('.who', li), t = $('.txt', li); t.textContent = t.dataset.full; w.textContent = w.dataset.new || w.dataset.first; } note.classList.add('on'); },
  async play() {
    const me = ++this.run; this.talk = false; note.classList.remove('on');
    for (const li of lis) { li.classList.remove('on'); $('.txt', li).textContent = ''; $('.who', li).textContent = $('.who', li).dataset.first; }
    line.run(); await sleep(500);
    for (const li of lis) {
      if (me !== this.run) return;
      li.classList.add('on'); const t = $('.txt', li), words = t.dataset.full.split(' '); this.from = performance.now(); this.talk = true;
      for (let i = 1; i <= words.length; i++) { await sleep(150 + words[i - 1].length * 38); if (me !== this.run) return; t.textContent = words.slice(0, i).join(' '); }
      this.talk = false; if (li === lis[lis.length - 1]) line.rest(line.span() * 0.4);
      await sleep(520);
    }
    await sleep(600); const w1 = $('.who', lis[0]), name = w1.dataset.new; if (me !== this.run) return;
    w1.classList.add('pick'); await sleep(700); const chars = [...new Intl.Segmenter(EN ? 'en' : 'bn').segment(name)].map((x) => x.segment);
    for (let i = 1; i <= chars.length; i++) { if (me !== this.run) return; w1.textContent = chars.slice(0, i).join(''); await sleep(95); }
    await sleep(450); if (me !== this.run) return; w1.classList.remove('pick');
    for (const li of lis) { const w = $('.who', li); if (w.dataset.new) { w.textContent = name; w.style.background = '#e2e6fb'; setTimeout(() => { w.style.background = ''; }, 900); } }
    note.classList.add('on');
  },
};
for (const li of lis) { const t = $('.txt', li), w = $('.who', li); t.dataset.full = t.textContent; w.dataset.first = w.textContent; }
{ // keep the height, so that nothing below moves while the lines are written
  const ol = $('#demo ol'), fix = () => { const on = lis.map((li) => li.classList.contains('on')), tx = lis.map((li) => $('.txt', li).textContent); ol.style.minHeight = ''; lis.forEach((li) => { $('.txt', li).textContent = $('.txt', li).dataset.full; }); const h = ol.offsetHeight; lis.forEach((li, i) => { $('.txt', li).textContent = tx[i]; li.classList.toggle('on', on[i]); }); ol.style.minHeight = h + 'px'; line.draw(); };
  const start = () => { fix(); if (CALM.matches) { demo.end(); line.still(); } else demo.play(); };
  (document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve()).then(start);
  let w = innerWidth; addEventListener('resize', () => { if (innerWidth !== w) { w = innerWidth; fix(); } else line.draw(); });
  $('#again').addEventListener('click', () => { if (CALM.matches) demo.end(); else demo.play(); });
}

/* ---------- the counters: GitHub counts every download of a release file ---------- */
const REPO = 'ismaybadhon/kalorob';
const T = EN ? {
  down: (n) => (n === 1 ? 'Downloaded once so far' : `Downloaded ${num(n)} times so far`), pc: (n) => `, in use on ${num(n)} ${n === 1 ? 'computer' : 'computers'} that let us count`, end: '.',
  head: ['Version', 'Date', 'Windows', 'Phone app', 'Computers', 'Daily looks'], all: 'All', date: (d) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }),
  days: (n, d) => `Computers per day, last ${num(n)} days. Yesterday: ${num(d)}.`, mb: (n) => `${n} MB`,
} : {
  down: (n) => `এ পর্যন্ত ${num(n)} বার নামানো হয়েছে`, pc: (n) => `, গোনার অনুমতি দেওয়া ${num(n)}টি কম্পিউটারে চলছে`, end: '।',
  head: ['সংস্করণ', 'তারিখ', 'Windows', 'ফোনের অ্যাপ', 'কম্পিউটার', 'দৈনিক খোঁজ'], all: 'মোট', date: (d) => new Date(d).toLocaleDateString('bn-BD', { day: 'numeric', month: 'short', year: 'numeric' }),
  days: (n, d) => `প্রতিদিন কতটি কম্পিউটারে চলেছে, গত ${num(n)} দিন। গতকাল: ${num(d)}।`, mb: (n) => `${num(n)} MB`,
};
const el = (tag, text) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; return e; };
async function getJSON(url, key) { // GitHub answers 60 questions an hour per address, so keep the answer for 10 minutes
  try { const c = JSON.parse(sessionStorage.getItem(key)); if (c && Date.now() - c.at < 6e5) return c.v; } catch { /* no storage */ }
  const r = await fetch(url); if (!r.ok) throw new Error(r.status); const v = await r.json();
  try { sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), v })); } catch { /* no storage */ }
  return v;
}
(async () => {
  let rel; try { rel = (await getJSON(`https://api.github.com/repos/${REPO}/releases?per_page=100`, 'kalorob.rel')).filter((r) => !r.draft); } catch { return; }
  if (!Array.isArray(rel) || !rel.length) return;
  const count = (r, re) => r.assets.filter((a) => re.test(a.name)).reduce((s, a) => s + a.download_count, 0), sum = (re) => rel.reduce((s, r) => s + count(r, re), 0);
  const win = /\.zip$/i, apk = /\.apk$/i, first = /^first-run\.json$/, daily = /^version\.json$/, down = sum(win), pcs = sum(first);
  const text = T.down(down) + (pcs ? T.pc(pcs) : '') + T.end;
  if (down) { const c = $('[data-count]'); c.textContent = text; c.hidden = false; $('[data-big]').textContent = text; $('[data-numbers]').hidden = false; }
  const z = rel[0].assets.find((a) => win.test(a.name)); if (z) for (const s of document.querySelectorAll('[data-size]')) s.textContent = T.mb(Math.round(z.size / 1048576));
  const tb = $('[data-table]'), hr = tb.appendChild(el('thead')).appendChild(el('tr')), body = tb.appendChild(el('tbody')); for (const x of T.head) hr.append(el('th', x));
  const row = (a) => { const tr = el('tr'); a.forEach((x, i) => tr.append(el(i ? 'td' : 'th', x))); body.append(tr); };
  row([T.all, '', num(down), num(sum(apk)), num(pcs), num(sum(daily))]);
  for (const r of rel) row([r.tag_name, T.date(r.published_at), num(count(r, win)), num(count(r, apk)), num(count(r, first)), num(count(r, daily))]);
  // one entry a day, written by .github/workflows/stats.yml
  try {
    const days = (await getJSON(`https://raw.githubusercontent.com/${REPO}/stats/stats.json`, 'kalorob.days')).slice(-61), per = days.slice(1).map((d, i) => Math.max(0, d.checks - days[i].checks));
    if (per.length < 3) return;
    const max = Math.max(1, ...per), bars = $('.bars'); for (const v of per) { const i = el('i'); i.style.height = v / max * 100 + '%'; i.title = num(v); bars.append(i); }
    const t = T.days(per.length, per[per.length - 1]); bars.setAttribute('aria-label', t); $('[data-days-text]').textContent = t; $('[data-days]').hidden = false;
  } catch { /* no history yet */ }
})();
})();
