/*
 * Optional DJ Console backend — zero npm dependencies.
 *
 *   GET /api/health                -> { ok: true, ytdlp: bool, ffmpeg: bool }
 *   GET /api/yt/search?q=...       -> { results: [{ id, title, uploader, duration, thumbnail }] }   (yt-dlp)
 *   GET /api/yt/audio?id=VIDEOID   -> audio stream (mp3 via ffmpeg if available, else best audio)  (yt-dlp)
 *   GET /api/proxy?url=https://... -> CORS relay for any direct audio URL
 *
 * Run:  node server/index.js   (PORT env, default 8787)
 * Needs yt-dlp on PATH for the YouTube routes (pip install yt-dlp / brew install yt-dlp / winget install yt-dlp).
 * Only use it for content you have the rights to play.
 */
import http from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { URL } from 'node:url';

const PORT = process.env.PORT || 8787;
const has = (bin) => { try { execFileSync(bin, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const YTDLP = has('yt-dlp'); const FFMPEG = has('ffmpeg');
const cors = (res) => { res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Headers', '*'); res.setHeader('Access-Control-Expose-Headers', '*'); };
const json = (res, code, obj) => { cors(res); res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
const safeId = (s) => /^[A-Za-z0-9_-]{11}$/.test(s || '');

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  if (req.method === 'OPTIONS') { cors(res); res.writeHead(204); return res.end(); }
  try {
    if (u.pathname === '/api/health') return json(res, 200, { ok: true, ytdlp: YTDLP, ffmpeg: FFMPEG });

    if (u.pathname === '/api/yt/search') {
      if (!YTDLP) return json(res, 501, { error: 'yt-dlp not installed on the server' });
      const q = (u.searchParams.get('q') || '').slice(0, 200); if (!q) return json(res, 400, { error: 'q required' });
      const out = await run('yt-dlp', ['--flat-playlist', '--dump-single-json', '--no-warnings', `ytsearch12:${q}`]);
      const data = JSON.parse(out);
      const results = (data.entries || []).map(e => ({ id: e.id, title: e.title, uploader: e.uploader || e.channel, duration: e.duration, thumbnail: e.thumbnails?.[0]?.url || `https://i.ytimg.com/vi/${e.id}/mqdefault.jpg` }));
      return json(res, 200, { results });
    }

    if (u.pathname === '/api/yt/audio') {
      if (!YTDLP) return json(res, 501, { error: 'yt-dlp not installed on the server' });
      const id = u.searchParams.get('id'); if (!safeId(id)) return json(res, 400, { error: 'bad id' });
      cors(res);
      const yt = spawn('yt-dlp', ['-f', 'bestaudio/best', '--no-playlist', '--no-warnings', '-o', '-', `https://www.youtube.com/watch?v=${id}`], { stdio: ['ignore', 'pipe', 'pipe'] });
      yt.stderr.on('data', () => { });
      if (FFMPEG) {
        res.writeHead(200, { 'Content-Type': 'audio/mpeg' });
        const ff = spawn('ffmpeg', ['-loglevel', 'error', '-i', 'pipe:0', '-vn', '-c:a', 'libmp3lame', '-b:a', '192k', '-f', 'mp3', 'pipe:1'], { stdio: ['pipe', 'pipe', 'ignore'] });
        yt.stdout.pipe(ff.stdin); ff.stdout.pipe(res);
        req.on('close', () => { yt.kill(); ff.kill(); });
      } else {
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
        yt.stdout.pipe(res); req.on('close', () => yt.kill());
      }
      return;
    }

    if (u.pathname === '/api/proxy') {
      const target = u.searchParams.get('url'); if (!/^https?:\/\//.test(target || '')) return json(res, 400, { error: 'url required' });
      const r = await fetch(target, { headers: { 'User-Agent': 'DJConsole/1.0', Range: req.headers.range || '' } });
      cors(res);
      res.writeHead(r.status, { 'Content-Type': r.headers.get('content-type') || 'application/octet-stream', ...(r.headers.get('content-length') ? { 'Content-Length': r.headers.get('content-length') } : {}) });
      if (!r.body) return res.end();
      for await (const chunk of r.body) res.write(chunk);
      return res.end();
    }

    json(res, 404, { error: 'not found' });
  } catch (e) { json(res, 500, { error: e.message }); }
}).listen(PORT, () => console.log(`DJ Console backend on http://localhost:${PORT}  (yt-dlp: ${YTDLP}, ffmpeg: ${FFMPEG})`));

function run(bin, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args); let out = '', err = '';
    p.stdout.on('data', d => out += d); p.stderr.on('data', d => err += d);
    p.on('close', c => c === 0 ? resolve(out) : reject(new Error(err || `${bin} exited ${c}`)));
  });
}
