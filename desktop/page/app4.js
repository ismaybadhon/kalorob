// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
/* =====================================================================
   Translation (Bangla <-> English)
   ===================================================================== */
// Google Translate does the translating. With the offline engine chosen nothing leaves the computer, so then only after a separate yes.
const TR = { q: [], active: 0, total: 0, done: 0, yes: false };
const trAllowed = () => TR.yes || !(CFG.transcribe && CFG.engine === 'offline');
function queueTr(seg, force) {
  if (seg.src === 'mark' || !trAllowed()) return;
  if (!force && seg.tr && seg.trSrc === seg.text) return;
  if (TR.q.includes(seg.id)) return;
  seg.trState = 'wait'; TR.q.push(seg.id); TR.total++;
  paintTr(seg); pumpTr();
}
function pumpTr() {
  while (TR.active < 3 && TR.q.length) {
    const seg = segById(TR.q.shift());
    if (!seg) { TR.done++; continue; }
    const src = seg.text; TR.active++;
    translateText(src, seg.lang || S.lang)
      .then((out) => { seg.tr = out; seg.trSrc = src; seg.trEdited = false; seg.trState = 'ok'; touch(); })
      .catch(() => { seg.trState = 'err'; note('tr', 'warn', 'অনুবাদ হচ্ছে না, ইন্টারনেট দেখুন'); setTimeout(() => note('tr', null), 8000); })
      .finally(() => { TR.active--; TR.done++; paintTr(seg); pumpTr(); trProgress(); });
  }
  trProgress();
}
function trProgress() {
  if (TR.q.length || TR.active) { if (TR.total > 4) note('trp', 'info', `অনুবাদ ${toBn(TR.done)}/${toBn(TR.total)}`); }
  else { if (NOTES.has('trp')) note('trp', null); TR.total = 0; TR.done = 0; }
}
async function translateText(text, lang) {
  const sl = isBnLang(lang) ? 'bn' : 'en', tl = sl === 'bn' ? 'en' : 'bn';
  if (SERVER) { const r = await api(`/api/translate?sl=${sl}&tl=${tl}`, { method: 'POST', body: text, timeout: 30000 }); return r.text; }
  const r = await fetch(`https://translate.googleapis.com/translate_a/single?client=gtx&dt=t&sl=${sl}&tl=${tl}&q=${enc(text)}`);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json();
  return (j[0] || []).map((x) => x[0]).join('');
}
function paintTr(seg) {
  if (!CFG.translate) return;
  const row = $(`#segs .seg[data-id="${seg.id}"]`); if (!row) return;
  const body = row.querySelector('.seg-body');
  const old = body.querySelector('.seg-tr');
  if (old && document.activeElement === old) return;
  const el = trEl(seg);
  if (old) old.replaceWith(el); else body.append(el);
}
// Show the translation under every line, or hide it again.
async function setTranslate(on) {
  if (on && !trAllowed()) {
    const r = await ask({ title: 'লেখা কম্পিউটারের বাইরে যাবে', text: 'আপনি “অফলাইন” বেছেছেন, কিন্তু অনুবাদ করে Google Translate। অনুবাদ চালু করলে লেখাগুলো Google-এ যাবে (অডিও নয়)।', ok: 'অনুবাদ চালু করুন' });
    if (!r.ok) return;
    TR.yes = true;
  }
  CFG.translate = on; saveCfg(); renderAll(true);
  if (on) for (const g of S.segs) if (g.src !== 'mark' && (!g.tr || g.trSrc !== g.text)) queueTr(g, true);
  if (on && !S.segs.length) toast('লেখা উঠলে নিচে অনুবাদও দেখাবে');
}

/* =====================================================================
   Plain text, copy, download
   ===================================================================== */
function labels(bn) {
  return bn
    ? { untitled: 'রেকর্ডিংয়ের লেখা', date: 'তারিখ', dur: 'সময়কাল', lang: 'ভাষা', spk: 'বক্তা', audio: 'অডিও ফাইল', source: 'মূল ফাইল', time: 'সময়', who: 'বক্তা', text: 'কথা', tr: 'অনুবাদ (English)', made: 'কলরব দিয়ে তৈরি', stats: 'অংশগ্রহণের হিসাব', talk: 'কথা বলার সময়', share: 'শতাংশ', turns: 'কতবার', words: 'শব্দ', marks: 'চিহ্নিত মুহূর্ত', engine: 'লেখার ইঞ্জিন' }
    : { untitled: 'Transcript', date: 'Date', dur: 'Duration', lang: 'Language', spk: 'Speakers', audio: 'Audio file', source: 'Source file', time: 'Time', who: 'Speaker', text: 'Text', tr: 'Translation (বাংলা)', made: 'Made with Kalorob', stats: 'Participation', talk: 'Talk time', share: 'Share', turns: 'Turns', words: 'Words', marks: 'Bookmarks', engine: 'Engine' };
}
function plainText(opt = {}) {
  const bn = isBnLang(S.lang), L = labels(bn), nl = opt.crlf ? '\r\n' : '\n';
  const out = [S.title || L.untitled, `${L.date}: ${fmtDate(S.created, bn)}`];
  if (S.dur > 0) out.push(`${L.dur}: ${fmtTime(S.dur)}`);
  const used = S.speakers.filter((p) => S.segs.some((g) => g.spk === p.id));
  if (used.length) out.push(`${L.spk}: ${used.map((p) => p.name).join(', ')}`);
  if (S.source) out.push(`${L.source}: ${S.source}`);
  out.push('─'.repeat(40), '');
  for (const g of S.segs) {
    const sp = spkById(g.spk);
    out.push(`${CFG.showTime ? '[' + fmtTime(g.t) + '] ' : ''}${g.src === 'mark' ? '' : (sp ? sp.name + ': ' : '')}${g.text}`);
    if (g.tr && (opt.tr || CFG.translate)) out.push(`    → ${g.tr}`);
  }
  return out.join(nl);
}
async function copyAll() {
  if (!S.segs.length) { toast('এখনো কোনো লেখা নেই'); return; }
  const text = plainText({});
  try { await navigator.clipboard.writeText(text); }
  catch {
    const ta = h('textarea', { style: 'position:fixed;left:-9999px' }); ta.value = text; document.body.append(ta); ta.select();
    document.execCommand('copy'); ta.remove();
  }
  toast('সব লেখা কপি হয়েছে', 'ok');
}
function downloadBlob(blob, name) {
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
function fileBase() {
  const d = new Date(S.created || Date.now()), day = [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  const t = (S.title || 'Kalorob ' + day).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '');
  return t.slice(0, 80) || 'Kalorob';
}

/* =====================================================================
   Word (.docx) export
   ===================================================================== */
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(u8) { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function makeZip(files) {
  const te = new TextEncoder(), parts = [], central = [];
  const d = new Date();
  const dosTime = ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xffff;
  const dosDate = (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff;
  let offset = 0;
  for (const f of files) {
    const name = te.encode(f.name), data = typeof f.data === 'string' ? te.encode(f.data) : f.data, crc = crc32(data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
    lh.setUint16(10, dosTime, true); lh.setUint16(12, dosDate, true); lh.setUint32(14, crc, true);
    lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
    parts.push(new Uint8Array(lh.buffer), name, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true);
    ch.setUint16(12, dosTime, true); ch.setUint16(14, dosDate, true); ch.setUint32(16, crc, true);
    ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, name.length, true);
    ch.setUint32(42, offset, true);
    central.push(new Uint8Array(ch.buffer), name);
    offset += 30 + name.length + data.length;
  }
  let cdSize = 0; for (const c of central) cdSize += c.length;
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  return concatU8([...parts, ...central, new Uint8Array(end.buffer)]);
}
const xmlEsc = (s) => String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function wRun(text, o = {}) {
  let rpr = '';
  if (o.b) rpr += '<w:b/><w:bCs/>';
  if (o.i) rpr += '<w:i/><w:iCs/>';
  if (o.color) rpr += `<w:color w:val="${o.color}"/>`;
  if (o.sz) rpr += `<w:sz w:val="${o.sz}"/><w:szCs w:val="${o.sz}"/>`;
  const pr = rpr ? `<w:rPr>${rpr}</w:rPr>` : '';
  return String(text).split('\n').map((p, k) => `<w:r>${pr}${k ? '<w:br/>' : ''}<w:t xml:space="preserve">${xmlEsc(p)}</w:t></w:r>`).join('');
}
function wPara(runs, o = {}) {
  let ppr = '';
  if (o.style) ppr += `<w:pStyle w:val="${o.style}"/>`;
  if (o.keepNext) ppr += '<w:keepNext/>';
  if (o.border) ppr += '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="6" w:color="CDD3E6"/></w:pBdr>';
  if (o.shade) ppr += `<w:shd w:val="clear" w:color="auto" w:fill="${o.shade}"/>`;
  if (o.after != null || o.before != null) ppr += `<w:spacing${o.before != null ? ` w:before="${o.before}"` : ''}${o.after != null ? ` w:after="${o.after}"` : ''}/>`;
  if (o.ind) ppr += `<w:ind w:left="${o.ind}"/>`;
  if (o.jc) ppr += `<w:jc w:val="${o.jc}"/>`;
  return `<w:p>${ppr ? `<w:pPr>${ppr}</w:pPr>` : ''}${runs}</w:p>`;
}
function turnsOf(segs, merge) {
  const out = [];
  for (const g of segs) {
    const last = out[out.length - 1];
    if (merge && last && g.spk && last.spk === g.spk && g.src !== 'mark' && last.src !== 'mark') {
      last.text += (/\n$/.test(last.text) ? '' : ' ') + g.text;
      if (g.tr) last.tr = (last.tr ? last.tr + ' ' : '') + g.tr;
    } else out.push({ t: g.t, spk: g.spk, text: g.text, tr: g.tr || '', src: g.src });
  }
  return out;
}
const BORDERS = '<w:top w:val="single" w:sz="4" w:space="0" w:color="CDD3E6"/><w:left w:val="single" w:sz="4" w:space="0" w:color="CDD3E6"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="CDD3E6"/><w:right w:val="single" w:sz="4" w:space="0" w:color="CDD3E6"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="CDD3E6"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="CDD3E6"/>';
function wTable(cols, rows) {
  const total = cols.reduce((a, c) => a + c.w, 0);
  const cell = (w, inner, fill) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>` : ''}</w:tcPr>${inner}</w:tc>`;
  let x = `<w:tbl><w:tblPr><w:tblW w:w="${total}" w:type="dxa"/><w:tblBorders>${BORDERS}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${cols.map((c) => `<w:gridCol w:w="${c.w}"/>`).join('')}</w:tblGrid>`;
  x += `<w:tr><w:trPr><w:tblHeader/></w:trPr>${cols.map((c) => cell(c.w, wPara(wRun(c.label, { b: true, color: '2B3A9E' }), { after: 0 }), 'EAEDFA')).join('')}</w:tr>`;
  for (const r of rows) x += `<w:tr><w:trPr><w:cantSplit/></w:trPr>${cols.map((c, i) => cell(c.w, r.cells[i], r.fill)).join('')}</w:tr>`;
  return x + '</w:tbl>';
}
function buildDocx(opt) {
  const bn = isBnLang(S.lang), L = labels(bn);
  const title = S.title || L.untitled;
  const withTr = opt.tr && S.segs.some((g) => g.tr);
  const hasSpk = S.segs.some((g) => g.spk);
  const turns = turnsOf(S.segs, opt.merge);
  const hex = (c) => (c || '#333333').replace('#', '').toUpperCase();
  let body = wPara(wRun(title), { style: 'Title' });
  const meta = [[L.date, fmtDate(S.created, bn)]];
  if (S.dur > 0) meta.push([L.dur, fmtTime(S.dur)]);
  meta.push([L.lang, LANG_NAMES[S.lang] || S.lang]);
  const used = S.speakers.filter((p) => S.segs.some((g) => g.spk === p.id));
  if (used.length) meta.push([L.spk, used.map((p) => p.name).join(', ')]);
  if (S.source) meta.push([L.source, S.source]);
  const audios = (S.audio || []).filter((a) => !a.startsWith('source.'));
  if (audios.length) meta.push([L.audio, audios.join(', ')]);
  meta.forEach(([k, v], i) => { body += wPara(wRun(k + ': ', { b: true }) + wRun(v), { style: 'Meta', border: i === meta.length - 1 }); });
  body += wPara('', { after: 60 });
  if (opt.stats && used.length) {
    const { map, total } = speakerStats();
    const rows = used.filter((p) => map.has(p.id)).sort((a, b) => map.get(b.id).dur - map.get(a.id).dur).map((p) => {
      const st = map.get(p.id), pct = total ? Math.round(st.dur / total * 100) : 0;
      const num = (s) => wPara(wRun(bn ? toBn(s) : String(s)), { after: 0 });
      return { cells: [wPara(wRun(p.name, { b: true, color: hex(p.color) }), { after: 0 }), num(fmtShort(st.dur)), num(pct + '%'), num(st.turns), num(st.words)] };
    });
    body += wPara(wRun(L.stats, { b: true, color: '2B3A9E' }), { keepNext: true, after: 80 });
    body += wTable([{ w: 3400, label: L.who }, { w: 1700, label: L.talk }, { w: 1400, label: L.share }, { w: 1400, label: L.turns }, { w: 1738, label: L.words }], rows);
    body += wPara('', { after: 120 });
  }
  if (opt.layout === 'table') {
    const total = 9638, cols = [];
    if (opt.time) cols.push({ k: 'time', w: 1150, label: L.time });
    if (hasSpk) cols.push({ k: 'spk', w: 1750, label: L.who });
    const rest = total - cols.reduce((a, c) => a + c.w, 0);
    if (withTr) { cols.push({ k: 'text', w: Math.round(rest * 0.52), label: L.text }); cols.push({ k: 'tr', w: rest - Math.round(rest * 0.52), label: L.tr }); }
    else cols.push({ k: 'text', w: rest, label: L.text });
    const rows = turns.map((t) => {
      const sp = spkById(t.spk), mark = t.src === 'mark';
      return {
        fill: mark ? 'FFF4C2' : null,
        cells: cols.map((c) => {
          if (c.k === 'time') return wPara(wRun(fmtTime(t.t), { color: '646B88', sz: 20 }), { after: 0 });
          if (c.k === 'spk') return wPara(mark ? '' : (sp ? wRun(sp.name, { b: true, color: hex(sp.color) }) : ''), { after: 0 });
          if (c.k === 'tr') return wPara(t.tr ? wRun(t.tr, { i: true, color: '4B5270' }) : '', { after: 0 });
          return wPara(wRun(t.text, mark ? { b: true, color: '6B4E00' } : {}), { after: 0 });
        }),
      };
    });
    body += wTable(cols, rows);
  } else {
    for (const t of turns) {
      const sp = spkById(t.spk);
      if (t.src === 'mark') {
        body += wPara((opt.time ? wRun('[' + fmtTime(t.t) + ']  ', { color: '7A6200', sz: 19 }) : '') + wRun(t.text, { b: true, color: '6B4E00' }), { shade: 'FFF4C2', after: 140 });
        continue;
      }
      let runs = '';
      if (opt.time) runs += wRun('[' + fmtTime(t.t) + ']  ', { color: '7A819C', sz: 19 });
      if (sp) runs += wRun(sp.name + ': ', { b: true, color: hex(sp.color) });
      runs += wRun(t.text);
      body += wPara(runs, { after: withTr && t.tr ? 30 : 140, keepNext: !!(withTr && t.tr) });
      if (withTr && t.tr) body += wPara(wRun(t.tr, { i: true, color: '4B5270' }), { style: 'Translation' });
    }
  }
  if (opt.credit !== false) body += wPara(wRun(L.made + ', ' + fmtDate(new Date().toISOString(), bn), { color: '8A90A8', sz: 17 }), { before: 360 });

  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const documentXml = `${head}<w:document ${W} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const stylesXml = `${head}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Nirmala UI" w:cs="Nirmala UI"/><w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:val="en-US" w:eastAsia="en-US" w:bidi="bn-BD"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="300" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>`
    + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>'
    + '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="120"/></w:pPr><w:rPr><w:b/><w:bCs/><w:color w:val="2B3A9E"/><w:sz w:val="40"/><w:szCs w:val="40"/></w:rPr></w:style>'
    + '<w:style w:type="paragraph" w:customStyle="1" w:styleId="Meta"><w:name w:val="Kalorob Meta"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="20"/></w:pPr><w:rPr><w:color w:val="4B5270"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:style>'
    + '<w:style w:type="paragraph" w:customStyle="1" w:styleId="Translation"><w:name w:val="Kalorob Translation"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="160"/><w:ind w:left="284"/></w:pPr><w:rPr><w:i/><w:iCs/><w:color w:val="4B5270"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:style>'
    + '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>'
    + '</w:styles>';
  const settingsXml = `${head}<w:settings ${W}><w:defaultTabStop w:val="720"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`;
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const coreXml = `${head}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlEsc(title)}</dc:title><dc:creator>Kalorob</dc:creator><cp:lastModifiedBy>Kalorob</cp:lastModifiedBy><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`;
  const appXml = `${head}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>Kalorob</Application><AppVersion>3.0200</AppVersion></Properties>`;
  const types = `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`;
  const rels = `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`;
  const docRels = `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/></Relationships>`;
  return makeZip([
    { name: '[Content_Types].xml', data: types }, { name: '_rels/.rels', data: rels },
    { name: 'word/document.xml', data: documentXml }, { name: 'word/_rels/document.xml.rels', data: docRels },
    { name: 'word/styles.xml', data: stylesXml }, { name: 'word/settings.xml', data: settingsXml },
    { name: 'docProps/core.xml', data: coreXml }, { name: 'docProps/app.xml', data: appXml },
  ]);
}
let savingWord = false;
async function saveWord() {
  if (!S.segs.length) { toast('এখনো কোনো লেখা নেই'); return; }
  if (savingWord) return;
  savingWord = true;
  try {
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    if (CFG.docTr && CFG.translate && S.segs.some((g) => !g.tr && g.src !== 'mark')) {
      for (const g of S.segs) if (!g.tr && g.src !== 'mark') queueTr(g, true);
      const t0 = Date.now();
      while ((TR.q.length || TR.active) && Date.now() - t0 < 45000) await sleep(300);
    }
    const bytes = buildDocx({ layout: CFG.docLayout, time: CFG.docTime, tr: CFG.docTr, merge: CFG.docMerge, stats: CFG.docStats, credit: CFG.docCredit !== false });
    const name = fileBase() + '.docx';
    if (SERVER) {
      await ensureSession();
      const r = await api(`/api/session/save?id=${enc(S.id)}&name=${enc(name)}`, { method: 'POST', body: bytes });
      S.lastDoc = r.name; touch(400);
      toast(`Word ফাইল সেভ হয়েছে: ${r.name}`, 'ok', [
        { label: 'খুলুন', fn: () => api(`/api/open?id=${enc(S.id)}&name=${enc(r.name)}&mode=file`, { method: 'POST' }).catch((e) => toast('খোলা যায়নি: ' + e.message, 'err')) },
        { label: 'ফোল্ডার', fn: () => api(`/api/open?id=${enc(S.id)}&name=${enc(r.name)}&mode=reveal`, { method: 'POST' }).catch(() => {}) },
      ], 12000);
    } else {
      downloadBlob(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }), name);
      toast('Word ফাইল ডাউনলোড হয়েছে (Downloads ফোল্ডারে)', 'ok');
    }
  } catch (e) {
    toast('Word ফাইল সেভ করা যায়নি: ' + e.message, 'err', [], 8000);
  } finally { savingWord = false; }
}
