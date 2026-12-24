// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
// Puts the page together: desktop/page/* + font + MP3 encoder -> desktop/web/index.html (one file, embedded in the exe).
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..'), PAGE = path.join(ROOT, 'desktop/page');
const pkg = (name, file) => path.join(ROOT, 'node_modules', name, file);
const PARTS = ['app1', 'spectral', 'line', 'engines', 'chrome', 'app2', 'audiofile', 'app3', 'fast', 'phone', 'app4', 'app5']; // the order matters

module.exports = function page() {
  const text = (f) => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
  const data = (f, type) => `data:${type};base64,` + fs.readFileSync(f).toString('base64');
  let head = text(path.join(PAGE, 'head.html'));
  for (const [mark, value] of [
    ['__FONT_BN__', data(pkg('@fontsource-variable/anek-bangla', 'files/anek-bangla-bengali-wght-normal.woff2'), 'font/woff2')],
    ['__FONT_LA__', data(pkg('@fontsource-variable/anek-bangla', 'files/anek-bangla-latin-wght-normal.woff2'), 'font/woff2')],
    ['__ICON_PNG__', data(path.join(ROOT, 'desktop/icon-96.png'), 'image/png')]]) {
    if (!head.includes(mark)) throw new Error('head.html: ' + mark + ' is missing');
    head = head.split(mark).join(value);
  }
  const app = "(() => {\n'use strict';\n" + PARTS.map((n) => text(path.join(PAGE, n + '.js'))).join('\n') + '\n})();\n';
  const lame = text(pkg('lamejs', 'lame.min.js'));
  for (const js of [app, lame]) if (/<\/script/i.test(js)) throw new Error('a script contains </script');
  new vm.Script(app, { filename: 'kalorob-page.js' }); // syntax check
  const out = path.join(ROOT, 'desktop/web/index.html'), html = head + '<script>' + lame + '</script>\n<script>\n' + app + '</script>\n</body>\n</html>\n';
  fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, html);
  console.log('desktop/web/index.html', Math.round(Buffer.byteLength(html) / 1024) + ' KB');
  return html;
};
if (require.main === module) module.exports();
