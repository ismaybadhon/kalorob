// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
// Local stand-in for Google's live transcription WebSocket (same message shapes as the docs).
const { WebSocketServer } = require('ws');
const port = +process.argv[2] || 9799;
const wss = new WebSocketServer({ port });
const log = [];
let n = 0;
wss.on('connection', (ws, req) => {
  const key = new URL(req.url, 'http://x').searchParams.get('key');
  const conn = ++n;
  log.push({ conn, event: 'open', key, path: req.url.split('?')[0] });
  if (key === 'BADKEY') { setTimeout(() => ws.close(1008, 'API key not valid. Please pass a valid API key.'), 50); return; }
  let setup = null, audioMs = 0, sinceText = 0, line = 0;
  ws.on('message', (data) => {
    const m = JSON.parse(data.toString());
    if (m.setup) { setup = m.setup; log.push({ conn, event: 'setup', setup }); ws.send(JSON.stringify({ setupComplete: {} })); return; }
    if (m.realtimeInput && m.realtimeInput.audio) {
      const bytes = Buffer.from(m.realtimeInput.audio.data, 'base64').length;
      audioMs += bytes / 32; sinceText += bytes / 32;
      if (m.realtimeInput.audio.mimeType !== 'audio/pcm;rate=16000') log.push({ conn, event: 'bad-mime', mime: m.realtimeInput.audio.mimeType });
      if (sinceText > 700 && sinceText < 800) ws.send(JSON.stringify({ serverContent: { interimInputTranscription: { text: 'আমরা গতকাল' } } }));
      if (sinceText >= 1500) {
        sinceText = 0; line++;
        ws.send(JSON.stringify({ serverContent: { inputTranscription: { text: `আমরা গতকাল ইউনিয়ন পরিষদে গিয়েছিলাম, সেখানে ${line} নম্বর বিষয় নিয়ে কথা হয়েছে।` }, turnComplete: true } }));
      }
      return;
    }
    if (m.realtimeInput && m.realtimeInput.audioStreamEnd) { log.push({ conn, event: 'streamEnd', audioMs: Math.round(audioMs) }); return; }
    log.push({ conn, event: 'other', m });
  });
  ws.on('close', () => log.push({ conn, event: 'close', audioMs: Math.round(audioMs) }));
});
require('http').createServer((q, r) => { r.setHeader('Content-Type', 'application/json'); r.end(JSON.stringify(log)); }).listen(port + 1);
console.log('gemini mock on', port);
