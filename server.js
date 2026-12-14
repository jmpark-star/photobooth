// 포토부스 로컬 서버 (의존성 없음)
//  - public/ 정적 파일 제공 (태블릿이 이 주소로 웹앱 접속)
//  - 촬영 결과 업로드 받기 → sessions/<id>/
//  - QR이 가리키는 다운로드 페이지 /s/<id>
//
// 실행: node server.js            (기본 포트 8080)
//       PORT=9000 node server.js
//       PUBLIC_BASE=https://내도메인 node server.js   (QR 주소를 직접 지정할 때)

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const PORT = Number(process.env.PORT || 8080);
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const SESSIONS_DIR = path.join(ROOT, 'sessions');
const MAX_UPLOAD = 300 * 1024 * 1024;
const ALLOWED_FILES = new Set(['photo.jpg', 'video.mp4', 'video.webm']);

fs.mkdirSync(SESSIONS_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.woff2': 'font/woff2',
};

function lanAddress() {
  const nets = os.networkInterfaces();
  const candidates = [];
  for (const [name, list] of Object.entries(nets)) {
    for (const n of list || []) {
      if (n.family === 'IPv4' && !n.internal) candidates.push({ name, address: n.address });
    }
  }
  // 사설망 주소 우선 (192.168 > 10. > 172.)
  const score = (a) => (a.startsWith('192.168.') ? 0 : a.startsWith('10.') ? 1 : a.startsWith('172.') ? 2 : 3);
  candidates.sort((a, b) => score(a.address) - score(b.address));
  return candidates[0]?.address || 'localhost';
}

function publicBase() {
  return (process.env.PUBLIC_BASE || `http://${lanAddress()}:${PORT}`).replace(/\/$/, '');
}

function send(res, status, body, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
}

function sendJson(res, status, obj) {
  send(res, status, JSON.stringify(obj), MIME['.json']);
}

function serveFile(req, res, filePath) {
  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'Not found');
    const type = MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
    const range = req.headers.range;
    // 영상 재생(특히 iOS)은 Range 요청이 필요
    if (range) {
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      let start = m && m[1] ? Number(m[1]) : 0;
      let end = m && m[2] ? Number(m[2]) : st.size - 1;
      if (start >= st.size || end >= st.size || start > end) {
        res.writeHead(416, { 'Content-Range': `bytes */${st.size}` });
        return res.end();
      }
      res.writeHead(206, {
        'Content-Type': type,
        'Content-Length': end - start + 1,
        'Content-Range': `bytes ${start}-${end}/${st.size}`,
        'Accept-Ranges': 'bytes',
      });
      return fs.createReadStream(filePath, { start, end }).pipe(res);
    }
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Accept-Ranges': 'bytes' });
    fs.createReadStream(filePath).pipe(res);
  });
}

function validId(id) {
  return /^[a-z0-9]{8,32}$/.test(id);
}

function sharePage(id, files) {
  const photo = files.includes('photo.jpg') ? 'photo.jpg' : null;
  const video = files.find((f) => f.startsWith('video.'));
  const base = `/s/${id}/`;
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>내 네컷 사진</title>
<style>
  body{margin:0;font-family:system-ui,-apple-system,'Apple SD Gothic Neo','Malgun Gothic',sans-serif;background:#f6f3ef;color:#222}
  main{max-width:520px;margin:0 auto;padding:24px 16px 48px}
  h1{font-size:20px;margin:0 0 16px;text-align:center}
  .card{background:#fff;border-radius:16px;padding:12px;margin-bottom:20px;box-shadow:0 4px 18px rgba(0,0,0,.08)}
  img,video{width:100%;display:block;border-radius:8px}
  a.btn{display:block;text-align:center;margin-top:12px;padding:14px;border-radius:12px;background:#222;color:#fff;text-decoration:none;font-weight:600}
  p.tip{font-size:13px;color:#777;text-align:center}
</style></head>
<body><main>
  <h1>📸 오늘의 네컷</h1>
  ${photo ? `<div class="card"><img src="${base}${photo}" alt="사진"><a class="btn" href="${base}${photo}" download="photobooth-${id}.jpg">사진 저장</a></div>` : ''}
  ${video ? `<div class="card"><video src="${base}${video}" autoplay muted loop playsinline controls></video><a class="btn" href="${base}${video}" download="photobooth-${id}.${video.split('.').pop()}">영상 저장</a></div>` : ''}
  <p class="tip">저장 버튼이 안 되면 사진/영상을 길게 눌러 저장하세요.</p>
</main></body></html>`;
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    const parts = url.pathname.split('/').filter(Boolean);

    // POST /api/sessions → 새 세션
    if (req.method === 'POST' && url.pathname === '/api/sessions') {
      const id = crypto.randomBytes(8).toString('hex');
      fs.mkdirSync(path.join(SESSIONS_DIR, id));
      return sendJson(res, 200, { id, shareUrl: `${publicBase()}/s/${id}` });
    }

    // PUT /api/sessions/<id>/files/<name>
    if (req.method === 'PUT' && parts[0] === 'api' && parts[1] === 'sessions' && parts[3] === 'files') {
      const id = parts[2];
      const name = parts[4];
      if (!validId(id) || !ALLOWED_FILES.has(name)) return send(res, 400, 'bad request');
      const dir = path.join(SESSIONS_DIR, id);
      if (!fs.existsSync(dir)) return send(res, 404, 'no session');
      const body = await readBody(req, MAX_UPLOAD);
      fs.writeFileSync(path.join(dir, name), body);
      return sendJson(res, 200, { ok: true, size: body.length });
    }

    // GET /api/info
    if (req.method === 'GET' && url.pathname === '/api/info') {
      return sendJson(res, 200, { base: publicBase() });
    }

    // GET /s/<id>  또는 /s/<id>/<file>
    if (req.method === 'GET' && parts[0] === 's' && parts[1]) {
      const id = parts[1];
      if (!validId(id)) return send(res, 404, 'Not found');
      const dir = path.join(SESSIONS_DIR, id);
      if (!fs.existsSync(dir)) return send(res, 404, '사진을 찾을 수 없어요.');
      if (parts[2]) {
        if (!ALLOWED_FILES.has(parts[2])) return send(res, 404, 'Not found');
        return serveFile(req, res, path.join(dir, parts[2]));
      }
      const files = fs.readdirSync(dir).filter((f) => ALLOWED_FILES.has(f));
      return send(res, 200, sharePage(id, files), MIME['.html']);
    }

    // 정적 파일
    if (req.method === 'GET') {
      let rel = decodeURIComponent(url.pathname);
      if (rel === '/') rel = '/index.html';
      const filePath = path.normalize(path.join(PUBLIC_DIR, rel));
      if (!filePath.startsWith(PUBLIC_DIR)) return send(res, 403, 'Forbidden');
      return serveFile(req, res, filePath);
    }

    send(res, 405, 'Method not allowed');
  } catch (e) {
    console.error(e);
    send(res, 500, 'Server error');
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('');
  console.log('  포토부스 서버 실행 중');
  console.log(`  - 이 PC에서:   http://localhost:${PORT}`);
  console.log(`  - 태블릿에서:  http://${lanAddress()}:${PORT}`);
  console.log(`  - QR 기본주소: ${publicBase()}`);
  console.log('');
});
