// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
// npm run build        -> dist/Kalorob.exe (works on Windows, macOS and Linux; needs Go 1.24+)
// npm run build:dev    -> dist/kalorob-dev, the same program for this computer, used by the tests
const { execFileSync } = require('child_process'); const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), DIST = path.join(ROOT, 'dist'), DESK = path.join(ROOT, 'desktop');
const VERSION = process.env.VERSION || require('../package.json').version;
const go = (args, env) => execFileSync('go', args, { cwd: DESK, stdio: 'inherit', env: { ...process.env, CGO_ENABLED: '0', ...env } });

require('./page.cjs')();
fs.mkdirSync(DIST, { recursive: true });
if (process.argv.includes('--dev')) {
  // The Linux build loads the engine through cgo, so this one needs a C compiler there.
  execFileSync('go', ['build', '-trimpath', '-ldflags', `-X main.appVersion=${VERSION}`, '-o', path.join(DIST, 'kalorob-dev' + (process.platform === 'win32' ? '.exe' : '')), '.'], { cwd: DESK, stdio: 'inherit' });
} else {
  const win = { GOOS: 'windows', GOARCH: 'amd64' }, raw = path.join(DIST, 'raw.exe'), exe = path.join(DIST, 'Kalorob.exe');
  go(['vet', './...'], win);
  go(['build', '-trimpath', '-ldflags', `-s -w -H windowsgui -X main.appVersion=${VERSION}`, '-o', raw, '.'], win);
  execFileSync(process.execPath, [path.join(DESK, 'add_resources.cjs'), raw, exe, VERSION], { stdio: 'inherit' });
  fs.rmSync(raw);
}
for (const f of fs.readdirSync(DIST)) if (fs.statSync(path.join(DIST, f)).isFile()) console.log('dist/' + f, Math.round(fs.statSync(path.join(DIST, f)).size / 1024) + ' KB');
